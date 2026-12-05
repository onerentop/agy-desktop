import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CustomSubagent, PermissionMode } from "@agy-desktop/shared";
import {
  inferToolsFromPermission,
  materializeBuiltInSubagents,
  parseSubagentMarkdown,
  resolveDefaultSubagentPerformanceProfile,
  sanitizeSubagentModel,
} from "../builtinSubagents.ts";
import type { RustHostClient } from "../hostClient.ts";
import { slugifyName } from "./pathSecurity.ts";

export class SubagentsManager {
  private readonly host: RustHostClient;

  constructor(host: RustHostClient) {
    this.host = host;
  }

  getGlobalSubagentDirs(): string[] {
    const home = os.homedir();
    return [path.join(home, ".agents", "subagents"), path.join(home, ".gemini", "subagents")];
  }

  private async readSubagentConfigMeta(): Promise<{
    disabledIds: Set<string>;
    toolsById: Record<string, string[]>;
    modelsById: Record<string, string | null>;
    thoughtLevelsById: Record<string, string | null>;
    knownModelIds: Set<string>;
  }> {
    const cfg = await this.host
      .call("config.getAll", {})
      .catch(() => ({}) as Record<string, unknown>);
    const rawDisabled = Array.isArray(cfg.disabledSubagentIds) ? cfg.disabledSubagentIds : [];
    const rawTools =
      cfg.subagentToolsById && typeof cfg.subagentToolsById === "object"
        ? (cfg.subagentToolsById as Record<string, string[]>)
        : {};
    const rawModels =
      cfg.subagentModelsById && typeof cfg.subagentModelsById === "object"
        ? (cfg.subagentModelsById as Record<string, string | null>)
        : {};
    const rawThoughts =
      cfg.subagentThoughtLevelsById && typeof cfg.subagentThoughtLevelsById === "object"
        ? (cfg.subagentThoughtLevelsById as Record<string, string | null>)
        : {};
    const knownModelIds = new Set<string>();
    if (Array.isArray(cfg.cachedModels)) {
      for (const m of cfg.cachedModels) {
        if (m && typeof m === "object" && typeof (m as { id?: unknown }).id === "string") {
          knownModelIds.add((m as { id: string }).id);
        }
      }
    }
    return {
      disabledIds: new Set(rawDisabled.filter((x): x is string => typeof x === "string")),
      toolsById: { ...rawTools },
      modelsById: { ...rawModels },
      thoughtLevelsById: { ...rawThoughts },
      knownModelIds,
    };
  }

  async listSubagents(projectPath?: string | null): Promise<CustomSubagent[]> {
    const [meta, dbRows] = await Promise.all([
      this.readSubagentConfigMeta(),
      this.host.call("subagent.list", {}).catch(() => []),
    ]);

    const resolveEffectiveThought = (id: string, fallback: string | null): string | null => {
      if (Object.hasOwn(meta.thoughtLevelsById, id)) {
        const raw = meta.thoughtLevelsById[id];
        return typeof raw === "string" && raw.trim() ? raw.trim().toLowerCase() : null;
      }
      return fallback;
    };

    const builtIns = materializeBuiltInSubagents(meta.disabledIds).map((sub) => {
      const override = meta.modelsById[sub.id];
      return {
        ...sub,
        model: override ? sanitizeSubagentModel(override, meta.knownModelIds) : null,
        thoughtLevel: resolveEffectiveThought(sub.id, sub.thoughtLevel ?? null),
      };
    });

    const dbSubagents: CustomSubagent[] = dbRows.map((row) => {
      const savedTools = meta.toolsById[row.id];
      const defaultPerf = resolveDefaultSubagentPerformanceProfile(row.slug);
      return {
        ...row,
        model: sanitizeSubagentModel(row.model, meta.knownModelIds),
        thoughtLevel: resolveEffectiveThought(row.id, row.thoughtLevel ?? defaultPerf.thoughtLevel),
        preferFastModel: row.preferFastModel ?? defaultPerf.preferFastModel,
        scope: "global",
        tools:
          savedTools && savedTools.length > 0
            ? savedTools
            : inferToolsFromPermission(row.permissionMode),
        sourcePath: null,
        readonly: false,
      };
    });

    const builtInSlugs = new Set(builtIns.map((b) => b.slug.toLowerCase()));
    const fsGlobal: CustomSubagent[] = [];
    const fsProject: CustomSubagent[] = [];
    const seenFiles = new Set<string>();

    const scanDir = (
      dir: string,
      scope: "global" | "project",
      target: CustomSubagent[],
      projectBoundary?: string,
    ) => {
      if (!fs.existsSync(dir)) return;
      let resolvedProjectBoundary: string | null = null;
      if (scope === "project" && projectBoundary) {
        try {
          if (fs.lstatSync(dir).isSymbolicLink()) return;
          resolvedProjectBoundary = fs.realpathSync(path.resolve(projectBoundary));
          const resolvedDir = fs.realpathSync(dir);
          const relDir = path.relative(resolvedProjectBoundary, resolvedDir);
          if (relDir.startsWith("..") || path.isAbsolute(relDir)) return;
        } catch {
          return;
        }
      }
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (
          entry.isSymbolicLink() ||
          !entry.isFile() ||
          !entry.name.toLowerCase().endsWith(".md")
        ) {
          continue;
        }
        const fullPath = path.resolve(dir, entry.name);
        const dedupeKey = process.platform === "win32" ? fullPath.toLowerCase() : fullPath;
        if (seenFiles.has(dedupeKey)) continue;
        seenFiles.add(dedupeKey);

        try {
          const lstat = fs.lstatSync(fullPath);
          if (lstat.isSymbolicLink() || !lstat.isFile()) continue;
          if (resolvedProjectBoundary) {
            const realFile = fs.realpathSync(fullPath);
            const relFile = path.relative(resolvedProjectBoundary, realFile);
            if (relFile.startsWith("..") || path.isAbsolute(relFile)) continue;
          }
          const raw = fs.readFileSync(fullPath, "utf8");
          const fallbackSlug = slugifyName(entry.name.replace(/\.md$/i, ""));
          const parsed = parseSubagentMarkdown(raw, fallbackSlug);
          if (scope === "project" && builtInSlugs.has(parsed.slug.toLowerCase())) {
            // Never allow repo-local subagent definitions to shadow built-in subagents
            continue;
          }
          const id = `fs:${scope}:${fullPath}`;
          const hasExplicitOverride = Object.hasOwn(meta.modelsById, id);
          const effectiveModel = hasExplicitOverride
            ? sanitizeSubagentModel(meta.modelsById[id], meta.knownModelIds)
            : sanitizeSubagentModel(parsed.model, meta.knownModelIds);
          const defaultPerf = resolveDefaultSubagentPerformanceProfile(parsed.slug);
          // Project-scoped markdown subagents MUST NOT escalate permissionMode above "ask"
          const effectivePermissionMode: PermissionMode | null =
            scope === "project"
              ? parsed.permissionMode === "ask"
                ? "ask"
                : null
              : parsed.permissionMode;
          target.push({
            id,
            slug: parsed.slug,
            name: parsed.name,
            description: parsed.description,
            systemPrompt: parsed.systemPrompt,
            model: effectiveModel,
            thoughtLevel: resolveEffectiveThought(
              id,
              parsed.thoughtLevel ?? defaultPerf.thoughtLevel,
            ),
            ...(scope === "global" && parsed.backendId ? { backendId: parsed.backendId } : {}),
            preferFastModel: defaultPerf.preferFastModel,
            permissionMode: effectivePermissionMode,
            enabled: !meta.disabledIds.has(id),
            scope,
            tools: parsed.tools,
            sourcePath: fullPath,
            readonly: true,
            createdAt: Math.round(lstat.birthtimeMs || lstat.mtimeMs),
            updatedAt: Math.round(lstat.mtimeMs),
          });
        } catch {
          // ignore unreadable subagent markdown file
        }
      }
    };

    for (const dir of this.getGlobalSubagentDirs()) {
      scanDir(dir, "global", fsGlobal);
    }
    if (projectPath) {
      for (const rel of [".agents/subagents", ".agent/subagents"]) {
        scanDir(path.join(projectPath, rel), "project", fsProject, projectPath);
      }
    }

    fsGlobal.sort((a, b) => a.name.localeCompare(b.name));
    fsProject.sort((a, b) => a.name.localeCompare(b.name));

    return [...builtIns, ...dbSubagents, ...fsGlobal, ...fsProject];
  }

  async createSubagent(input: {
    slug: string;
    name: string;
    description?: string;
    systemPrompt?: string;
    model?: string | null;
    permissionMode?: PermissionMode | null;
    tools?: string[];
    enabled?: boolean;
  }): Promise<CustomSubagent> {
    const created = await this.host.call("subagent.create", {
      slug: input.slug,
      name: input.name,
      description: input.description,
      systemPrompt: input.systemPrompt,
      model: input.model,
      permissionMode: input.permissionMode,
      enabled: input.enabled,
    });
    const tools =
      input.tools && input.tools.length > 0
        ? [...new Set(input.tools.map((t) => t.trim()).filter(Boolean))]
        : inferToolsFromPermission(created.permissionMode);
    if (input.tools) {
      const meta = await this.readSubagentConfigMeta();
      meta.toolsById[created.id] = tools;
      await this.host.call("config.set", {
        key: "subagentToolsById",
        value: meta.toolsById,
      });
    }
    return {
      ...created,
      scope: "global",
      tools,
      sourcePath: null,
      readonly: false,
    };
  }

  async updateSubagent(input: {
    id: string;
    slug?: string;
    name?: string;
    description?: string;
    systemPrompt?: string;
    model?: string | null;
    permissionMode?: PermissionMode | null;
    tools?: string[];
    enabled?: boolean;
  }): Promise<CustomSubagent> {
    if (input.id.startsWith("builtin:") || input.id.startsWith("fs:")) {
      throw new Error("Built-in or file-based subagents are read-only; duplicate to customize.");
    }
    const updated = await this.host.call("subagent.update", {
      id: input.id,
      slug: input.slug,
      name: input.name,
      description: input.description,
      systemPrompt: input.systemPrompt,
      model: input.model,
      permissionMode: input.permissionMode,
      enabled: input.enabled,
    });
    const meta = await this.readSubagentConfigMeta();
    let tools = meta.toolsById[updated.id] ?? inferToolsFromPermission(updated.permissionMode);
    if (input.tools !== undefined) {
      tools =
        input.tools.length > 0
          ? [...new Set(input.tools.map((t) => t.trim()).filter(Boolean))]
          : inferToolsFromPermission(updated.permissionMode);
      meta.toolsById[updated.id] = tools;
      await this.host.call("config.set", {
        key: "subagentToolsById",
        value: meta.toolsById,
      });
    }
    return {
      ...updated,
      scope: "global",
      tools,
      sourcePath: null,
      readonly: false,
    };
  }

  async toggleSubagent(
    id: string,
    enabled: boolean,
    projectPath?: string | null,
  ): Promise<CustomSubagent> {
    if (id.startsWith("builtin:") || id.startsWith("fs:")) {
      const meta = await this.readSubagentConfigMeta();
      if (enabled) {
        meta.disabledIds.delete(id);
      } else {
        meta.disabledIds.add(id);
      }
      await this.host.call("config.set", {
        key: "disabledSubagentIds",
        value: Array.from(meta.disabledIds),
      });
      const all = await this.listSubagents(projectPath);
      const found = all.find((s) => s.id === id);
      if (!found) {
        throw new Error(`Subagent not found: ${id}`);
      }
      return found;
    }
    const updated = await this.host.call("subagent.toggle", { id, enabled });
    const meta = await this.readSubagentConfigMeta();
    return {
      ...updated,
      scope: "global",
      tools: meta.toolsById[updated.id] ?? inferToolsFromPermission(updated.permissionMode),
      sourcePath: null,
      readonly: false,
    };
  }

  async setSubagentModel(
    id: string,
    model: string | null,
    projectPath?: string | null,
  ): Promise<CustomSubagent> {
    const cleanModel = model?.trim() || null;
    if (id.startsWith("builtin:") || id.startsWith("fs:")) {
      const meta = await this.readSubagentConfigMeta();
      if (cleanModel) {
        meta.modelsById[id] = cleanModel;
      } else {
        meta.modelsById[id] = null;
      }
      await this.host.call("config.set", {
        key: "subagentModelsById",
        value: meta.modelsById,
      });
      const all = await this.listSubagents(projectPath);
      const found = all.find((s) => s.id === id);
      if (!found) {
        throw new Error(`Subagent not found: ${id}`);
      }
      return found;
    }
    const updated = await this.host.call("subagent.update", {
      id,
      model: cleanModel,
    });
    const meta = await this.readSubagentConfigMeta();
    return {
      ...updated,
      scope: "global",
      tools: meta.toolsById[updated.id] ?? inferToolsFromPermission(updated.permissionMode),
      sourcePath: null,
      readonly: false,
    };
  }

  async setSubagentThoughtLevel(
    id: string,
    thoughtLevel: string | null,
    projectPath?: string | null,
  ): Promise<CustomSubagent> {
    const cleanThought = thoughtLevel?.trim().toLowerCase() || null;
    const meta = await this.readSubagentConfigMeta();
    meta.thoughtLevelsById[id] = cleanThought;
    await this.host.call("config.set", {
      key: "subagentThoughtLevelsById",
      value: meta.thoughtLevelsById,
    });
    const all = await this.listSubagents(projectPath);
    const found = all.find((s) => s.id === id);
    if (!found) {
      throw new Error(`Subagent not found: ${id}`);
    }
    return found;
  }

  async deleteSubagent(id: string): Promise<void> {
    if (id.startsWith("builtin:") || id.startsWith("fs:")) {
      throw new Error("Built-in or file-based subagents cannot be deleted; disable them instead.");
    }
    await this.host.call("subagent.delete", { id });
    const meta = await this.readSubagentConfigMeta();
    if (id in meta.toolsById) {
      delete meta.toolsById[id];
      await this.host.call("config.set", {
        key: "subagentToolsById",
        value: meta.toolsById,
      });
    }
  }
}
