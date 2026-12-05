import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type InstalledPlugin,
  type PluginCatalogEntry,
  type PluginManifest,
  PluginManifestSchema,
  type PluginReview,
} from "@agy-desktop/shared";
import type { RustHostClient } from "../hostClient.ts";
import { listPluginCatalog, materializeCatalogPlugin } from "../pluginCatalog.ts";
import { extractZipSafely } from "../zipInstall.ts";
import { resolveInsideDir, slugifyName } from "./pathSecurity.ts";

const MAX_PLUGIN_HTML_BYTES = 2 * 1024 * 1024;

export class PluginsManager {
  private readonly host: RustHostClient;
  private readonly managedPluginsDir: string;

  constructor(options: { host: RustHostClient; managedPluginsDir: string }) {
    this.host = options.host;
    this.managedPluginsDir = options.managedPluginsDir;
  }

  private resolvePluginManifestPath(dirPath: string): string | null {
    const manifestJson = path.join(dirPath, "manifest.json");
    if (fs.existsSync(manifestJson)) return manifestJson;
    const legacyPluginJson = path.join(dirPath, "plugin.json");
    if (fs.existsSync(legacyPluginJson)) return legacyPluginJson;
    return null;
  }

  private hasPluginPermission(manifest: PluginManifest, perm: string): boolean {
    // High-privilege MCP server registration ALWAYS requires explicit opt-in permission
    if (perm === "mcp.register") {
      return manifest.permissions.includes("mcp.register");
    }
    // Enforce declared manifest permissions when the plugin declares any permissions list;
    // legacy UI-only plugins with an empty permissions array keep backward-compatible UI defaults.
    if (manifest.permissions.length === 0) return true;
    return manifest.permissions.includes(perm);
  }

  private loadPluginFromDir(
    dirPath: string,
    enabled: boolean,
    isManaged: boolean,
  ): InstalledPlugin | null {
    const manifestPath = this.resolvePluginManifestPath(dirPath);
    if (!manifestPath) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const parsed = PluginManifestSchema.parse(raw);

      const allowWorkPanel = this.hasPluginPermission(parsed, "ui.workPanel");
      const allowFloating = this.hasPluginPermission(parsed, "ui.floatingWidget");
      const allowTheme = this.hasPluginPermission(parsed, "ui.theme");
      const allowCommand = this.hasPluginPermission(parsed, "ui.command");
      const allowMcp = this.hasPluginPermission(parsed, "mcp.register");

      const manifest: PluginManifest = {
        ...parsed,
        contributes: {
          commands: allowCommand ? parsed.contributes.commands : [],
          workPanelViews: allowWorkPanel ? parsed.contributes.workPanelViews : [],
          themes: allowTheme ? parsed.contributes.themes : [],
          mcpServers: allowMcp ? parsed.contributes.mcpServers : [],
          floatingWidgets: allowFloating ? parsed.contributes.floatingWidgets : [],
        },
      };

      const readSafePluginHtml = (relFile: string): string => {
        const full = resolveInsideDir(dirPath, relFile);
        if (!full || !fs.existsSync(full)) return "";
        const stat = fs.statSync(full);
        if (!stat.isFile() || stat.size > MAX_PLUGIN_HTML_BYTES) {
          throw new Error(
            `Plugin HTML file "${relFile}" exceeds maximum size limit (${MAX_PLUGIN_HTML_BYTES} bytes).`,
          );
        }
        return fs.readFileSync(full, "utf8");
      };

      const resolvedViews = manifest.contributes.workPanelViews.map((v) => {
        let html = v.html ?? "";
        if (!html && v.htmlFile) {
          html = readSafePluginHtml(v.htmlFile);
        }
        return { id: `${manifest.id}:${v.id}`, title: v.title, html };
      });

      const resolvedWidgets = manifest.contributes.floatingWidgets.map((w) => {
        let html = w.html ?? "";
        if (!html && w.htmlFile) {
          html = readSafePluginHtml(w.htmlFile);
        }
        return {
          id: `${manifest.id}:${w.id}`,
          title: w.title,
          width: w.width,
          height: w.height,
          html,
        };
      });

      return {
        manifest,
        rootPath: path.resolve(dirPath),
        enabled,
        isManaged,
        resolvedViews,
        resolvedWidgets,
      };
    } catch {
      return null;
    }
  }

  async listPlugins(): Promise<InstalledPlugin[]> {
    const states = await this.host.call("plugin.listStates", {});
    const stateById = new Map(states.map((s) => [s.pluginId, s]));
    const pluginsById = new Map<string, InstalledPlugin>();

    // 1. Scan managed <userData>/plugins/*
    if (fs.existsSync(this.managedPluginsDir)) {
      for (const entry of fs.readdirSync(this.managedPluginsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const dir = path.join(this.managedPluginsDir, entry.name);
        if (!this.resolvePluginManifestPath(dir)) continue;
        const raw = this.loadPluginFromDir(dir, true, true);
        if (!raw) continue;
        const saved = stateById.get(raw.manifest.id);
        raw.enabled = saved ? saved.enabled : true;
        pluginsById.set(raw.manifest.id, raw);
      }
    }

    // 2. Load externally imported plugins persisted in plugin_states
    for (const st of states) {
      if (pluginsById.has(st.pluginId)) continue;
      if (!fs.existsSync(st.path)) continue;
      const loaded = this.loadPluginFromDir(st.path, st.enabled, false);
      if (loaded) {
        pluginsById.set(loaded.manifest.id, loaded);
      }
    }

    return [...pluginsById.values()].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  }

  async togglePlugin(pluginId: string, enabled: boolean): Promise<InstalledPlugin[]> {
    const all = await this.listPlugins();
    const target = all.find((p) => p.manifest.id === pluginId);
    if (!target) throw new Error(`Plugin not found: ${pluginId}`);
    await this.host.call("plugin.upsertState", {
      pluginId,
      path: target.rootPath,
      enabled,
    });
    return await this.listPlugins();
  }

  async importPluginFolder(folderPath: string): Promise<InstalledPlugin> {
    const loaded = this.loadPluginFromDir(folderPath, false, false);
    if (!loaded) {
      throw new Error("Selected folder does not contain a valid manifest.json or plugin.json");
    }
    await this.host.call("plugin.upsertState", {
      pluginId: loaded.manifest.id,
      path: loaded.rootPath,
      enabled: false,
    });
    return loaded;
  }

  async uninstallPlugin(pluginId: string): Promise<InstalledPlugin[]> {
    const all = await this.listPlugins();
    const target = all.find((p) => p.manifest.id === pluginId);
    await this.host.call("plugin.deleteState", { pluginId });
    if (target?.isManaged) {
      const safe = resolveInsideDir(this.managedPluginsDir, path.basename(target.rootPath));
      if (safe && fs.existsSync(safe)) {
        fs.rmSync(safe, { recursive: true, force: true });
      }
    }
    return await this.listPlugins();
  }

  async createSamplePlugin(): Promise<InstalledPlugin> {
    const pluginDir = path.join(this.managedPluginsDir, "agy-sample-toolkit");
    fs.mkdirSync(pluginDir, { recursive: true });

    const manifest = {
      id: "agy-sample-toolkit",
      name: "AGY Sample Toolkit",
      version: "1.0.0",
      description:
        "Demonstrates all 5 plugin contribution points: Commands, Work Panel View, Theme, MCP Server, and Floating Widget.",
      permissions: ["ui.command", "ui.workPanel", "ui.floatingWidget", "ui.theme", "mcp.register"],
      contributes: {
        commands: [
          {
            id: "open-toolkit-view",
            title: "Sample Toolkit: Open Scratchpad View",
            description: "Opens the plugin's custom Work Panel view",
            action: "openWorkPanelView",
            payload: "agy-sample-toolkit:scratchpad",
          },
          {
            id: "toggle-pomodoro",
            title: "Sample Toolkit: Toggle Focus Timer Widget",
            description: "Shows or hides the floating Pomodoro timer widget",
            action: "toggleWidget",
            payload: "agy-sample-toolkit:focus-timer",
          },
          {
            id: "insert-standup",
            title: "Sample Toolkit: Insert Daily Summary Prompt",
            description: "Inserts a structured workspace status prompt into Composer",
            action: "insertPrompt",
            payload:
              "Summarize recent repository changes, active TODOs, and suggested next priorities.",
          },
        ],
        workPanelViews: [
          {
            id: "scratchpad",
            title: "Toolkit",
            htmlFile: "panel.html",
          },
        ],
        themes: [
          {
            id: "midnight-cobalt",
            name: "Midnight Cobalt (Plugin)",
            appearance: "dark",
            tokens: {
              "--bg-canvas": "#121620",
              "--bg-sidebar": "#0e121b",
              "--bg-surface": "#19202e",
              "--bg-elevated": "#212b3d",
              "--ds-bg-canvas": "#121620",
              "--ds-bg-sidebar": "#0e121b",
              "--ds-bg-surface": "#19202e",
              "--ds-bg-composer": "#19202e",
              "--ds-tile": "#1c2434",
              "--ds-tile-hover": "#253045",
              "--ds-tile-deep": "#111622",
              "--accent-neutral": "#7cc4ff",
              "--accent-contrast": "#0b1220",
            },
          },
        ],
        mcpServers: [],
        floatingWidgets: [
          {
            id: "focus-timer",
            title: "Focus Timer",
            width: 260,
            height: 175,
            htmlFile: "widget.html",
          },
        ],
      },
    };

    const panelHtml = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 14px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #16181d; color: #ececec; font-size: 12.5px; }
  h3 { margin: 0 0 8px; font-size: 13px; }
  p { margin: 0 0 10px; color: #9b9b9b; line-height: 1.5; }
  textarea { width: 100%; box-sizing: border-box; height: 180px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.12); background: #212121; color: #ececec; padding: 10px; font-family: ui-monospace, monospace; font-size: 12px; resize: vertical; }
  .row { display: flex; justify-content: space-between; align-items: center; margin-top: 8px; color: #9b9b9b; font-size: 11px; }
  button { background: #ececec; color: #141414; border: none; border-radius: 6px; padding: 5px 10px; font-size: 11px; font-weight: 600; cursor: pointer; }
</style>
</head>
<body>
  <h3>AGY Sample Toolkit Scratchpad</h3>
  <p>Sandboxed Work Panel view contributed by local plugin <code>agy-sample-toolkit</code> (persisted locally).</p>
  <textarea id="note" placeholder="Jot down architecture notes, checklist items, or curl snippets..."></textarea>
  <div class="row">
    <span id="count">0 chars</span>
    <button id="clear">Clear</button>
  </div>
  <script>
    const ta = document.getElementById('note');
    const count = document.getElementById('count');
    const sync = (save) => {
      count.textContent = ta.value.length + ' chars';
      if (save) window.parent.postMessage({ type: 'agy:plugin:save', data: { text: ta.value } }, '*');
    };
    window.addEventListener('message', (ev) => {
      if (ev.data && ev.data.type === 'agy:plugin:init' && ev.data.storage && typeof ev.data.storage.text === 'string') {
        ta.value = ev.data.storage.text;
        sync(false);
      }
    });
    ta.addEventListener('input', () => sync(true));
    document.getElementById('clear').addEventListener('click', () => { ta.value = ''; sync(true); });
    window.parent.postMessage({ type: 'agy:plugin:ready' }, '*');
  </script>
</body>
</html>`;

    const widgetHtml = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 12px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #1b1d22; color: #ececec; display: flex; flex-direction: column; align-items: center; justify-content: center; height: calc(100vh - 24px); }
  .time { font-size: 32px; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: 1px; margin-bottom: 10px; }
  .btns { display: flex; gap: 8px; }
  button { border: 1px solid rgba(255,255,255,0.16); background: #282b33; color: #ececec; border-radius: 7px; padding: 5px 12px; font-size: 11.5px; cursor: pointer; }
  button.primary { background: #ececec; color: #141414; border-color: transparent; font-weight: 600; }
</style>
</head>
<body>
  <div class="time" id="display">25:00</div>
  <div class="btns">
    <button class="primary" id="toggle">Start</button>
    <button id="reset">Reset</button>
  </div>
  <script>
    let secs = 25 * 60;
    let timer = null;
    const el = document.getElementById('display');
    const btn = document.getElementById('toggle');
    const render = () => {
      const m = String(Math.floor(secs / 60)).padStart(2, '0');
      const s = String(secs % 60).padStart(2, '0');
      el.textContent = m + ':' + s;
    };
    btn.addEventListener('click', () => {
      if (timer) { clearInterval(timer); timer = null; btn.textContent = 'Start'; return; }
      btn.textContent = 'Pause';
      timer = setInterval(() => { if (secs > 0) { secs -= 1; render(); } else { clearInterval(timer); timer = null; btn.textContent = 'Done'; } }, 1000);
    });
    document.getElementById('reset').addEventListener('click', () => {
      if (timer) { clearInterval(timer); timer = null; }
      secs = 25 * 60; btn.textContent = 'Start'; render();
    });
  </script>
</body>
</html>`;

    fs.writeFileSync(
      path.join(pluginDir, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );
    const legacyPath = path.join(pluginDir, "plugin.json");
    if (fs.existsSync(legacyPath)) {
      fs.rmSync(legacyPath, { force: true });
    }
    fs.writeFileSync(path.join(pluginDir, "panel.html"), panelHtml, "utf8");
    fs.writeFileSync(path.join(pluginDir, "widget.html"), widgetHtml, "utf8");

    await this.host.call("plugin.upsertState", {
      pluginId: manifest.id,
      path: pluginDir,
      enabled: true,
    });

    const loaded = this.loadPluginFromDir(pluginDir, true, true);
    if (!loaded) throw new Error("Failed to load generated sample plugin");
    return loaded;
  }

  listCatalog(): PluginCatalogEntry[] {
    return listPluginCatalog();
  }

  async installCatalogPlugin(templateId: string): Promise<InstalledPlugin> {
    const { pluginDir, manifest } = materializeCatalogPlugin(templateId, this.managedPluginsDir);
    await this.host.call("plugin.upsertState", {
      pluginId: manifest.id,
      path: pluginDir,
      enabled: true,
    });
    const loaded = this.loadPluginFromDir(pluginDir, true, true);
    if (!loaded) throw new Error(`Failed to load installed catalog plugin: ${templateId}`);
    return loaded;
  }

  async importPluginArchive(archivePath: string): Promise<InstalledPlugin> {
    const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-plug-stage-"));
    try {
      extractZipSafely(archivePath, stagingDir);
      const manifestPath = this.resolvePluginManifestPath(stagingDir);
      if (!manifestPath) {
        throw new Error("Archive does not contain a manifest.json or plugin.json file.");
      }
      const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const manifest = PluginManifestSchema.parse(raw);
      const safeFolder = slugifyName(manifest.id);
      const finalDir = resolveInsideDir(this.managedPluginsDir, safeFolder);
      if (!finalDir) {
        throw new Error(`Invalid plugin directory target for "${manifest.id}".`);
      }
      if (fs.existsSync(finalDir)) {
        const existingManifestPath = this.resolvePluginManifestPath(finalDir);
        if (existingManifestPath) {
          try {
            const existingRaw = JSON.parse(fs.readFileSync(existingManifestPath, "utf8")) as {
              id?: unknown;
            };
            if (typeof existingRaw?.id === "string" && existingRaw.id !== manifest.id) {
              throw new Error(
                `Plugin directory collision: "${safeFolder}" is already owned by plugin "${existingRaw.id}" (cannot overwrite with "${manifest.id}").`,
              );
            }
          } catch (err) {
            if (err instanceof Error && err.message.includes("Plugin directory collision")) {
              throw err;
            }
          }
        }
        fs.rmSync(finalDir, { recursive: true, force: true });
      }
      fs.cpSync(stagingDir, finalDir, {
        recursive: true,
        force: true,
        filter: (src) => {
          try {
            return !fs.lstatSync(src).isSymbolicLink();
          } catch {
            return false;
          }
        },
      });
      await this.host.call("plugin.upsertState", {
        pluginId: manifest.id,
        path: finalDir,
        enabled: false,
      });
      const loaded = this.loadPluginFromDir(finalDir, false, true);
      if (!loaded) {
        throw new Error("Failed to load extracted plugin archive.");
      }
      return loaded;
    } finally {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    }
  }

  async listPluginReviews(): Promise<PluginReview[]> {
    return await this.host.call("plugin.listReviews", {});
  }

  async upsertPluginReview(pluginId: string, rating: number, notes: string): Promise<PluginReview> {
    return await this.host.call("plugin.upsertReview", { pluginId, rating, notes });
  }
}
