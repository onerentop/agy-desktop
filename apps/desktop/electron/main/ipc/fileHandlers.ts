import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  parseDelimitedText,
  parseDocxBuffer,
  parsePptxBuffer,
  parseXlsxBuffer,
} from "@agy-desktop/antigravity-acp";
import type { PreviewBounds, PreviewViewportPreset } from "@agy-desktop/shared";
import { ClipboardItem, clipboard, dialog, nativeImage, shell } from "electron";
import { buildRichClipboardHtml } from "../../../src/lib/richClipboard.ts";
import {
  renderPresentationPreviewHtml,
  renderSpreadsheetPreviewHtml,
  renderWordPreviewHtml,
} from "../officePreviewHtml.ts";
import {
  isPathWithinAllowedRoot,
  normalizeLocalPreviewFilePath,
  UNC_PATH_RE,
} from "../previewArtifactProtocol.ts";
import { searchWorkspaceContent } from "../workspaceContentSearch.ts";
import type { IpcHandlerContext } from "./context.ts";
import { assertTrustedIpcSender } from "./context.ts";
import { resolveLocalImageToDataUrl, sanitizeGenUiExternalHtml } from "./helpers.ts";

export function registerFileHandlers(ctx: IpcHandlerContext): void {
  const {
    getWindow,
    host,
    agent,
    preview,
    localApps,
    visualRenderStore,
    activeDataDir,
    approvedImageAttachmentPaths,
    approvedFileAttachmentPaths,
    handleTrusted,
    resolveVerifiedDeliveryWorkspace,
  } = ctx;

  // Local Installed Applications (Whitelist appId only)
  handleTrusted("localApps:list", (_ev, forceRefresh?: boolean) =>
    localApps.listApps(Boolean(forceRefresh)),
  );
  handleTrusted("localApps:openWorkspace", (ev, appId: string, workspacePath: string) => {
    assertTrustedIpcSender(ev);
    return localApps.openWorkspace(appId, workspacePath);
  });
  handleTrusted("localApps:launch", (_ev, appId: string) => localApps.launchApp(appId));

  // Workspace Files
  handleTrusted(
    "files:listTree",
    async (_ev, projectPath: string, relDir?: string, maxDepth?: number) => {
      const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
      return host.call("files.listTree", { projectPath: verifiedPath, relDir, maxDepth });
    },
  );
  handleTrusted("files:readText", async (_ev, projectPath: string, relPath: string) => {
    const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
    return host.call("files.readText", { projectPath: verifiedPath, relPath });
  });
  handleTrusted(
    "files:writeText",
    async (ev, projectPath: string, relPath: string, content: string) => {
      assertTrustedIpcSender(ev);
      try {
        const verifiedPath = await resolveVerifiedDeliveryWorkspace(projectPath);
        const res = await host.call("files.writeText", {
          projectPath: verifiedPath,
          relPath,
          content,
        });
        return { ok: true, byteLength: res.byteLength };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  );
  handleTrusted(
    "files:searchContent",
    async (
      ev,
      input: {
        projectPath: string;
        query: string;
        isRegex?: boolean;
        caseSensitive?: boolean;
        maxMatches?: number;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const verifiedPath = await resolveVerifiedDeliveryWorkspace(input.projectPath);
      return searchWorkspaceContent({ ...input, projectPath: verifiedPath });
    },
  );
  handleTrusted(
    "files:readImageDataUrl",
    async (ev, src: string, workspacePath?: string | null) => {
      assertTrustedIpcSender(ev);
      const projects = await host.call("project.list", { includeArchived: true }).catch(() => []);
      const projectRoots = projects.flatMap((p) => [p.rootPath, ...p.roots.map((r) => r.path)]);
      const combinedApproved = new Set([
        ...approvedImageAttachmentPaths,
        ...agent.getApprovedToolImagePaths(),
      ]);
      return resolveLocalImageToDataUrl(src, {
        workspacePath: workspacePath ?? null,
        allowedRoots: [
          path.join(activeDataDir, "browser-screenshots"),
          path.join(activeDataDir, "pasted-images"),
          path.join(activeDataDir, "profiles"),
          path.join(activeDataDir, "remote-attachments"),
          ...projectRoots,
        ],
        approvedFiles: combinedApproved,
      });
    },
  );
  handleTrusted(
    "files:copyRichMessage",
    async (
      ev,
      input: {
        text: string;
        imagePaths?: string[];
        workspacePath?: string | null;
      },
    ) => {
      assertTrustedIpcSender(ev);
      const cleanText = typeof input.text === "string" ? input.text : "";
      const rawPaths = Array.isArray(input.imagePaths)
        ? input.imagePaths
            .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
            .slice(0, 10)
        : [];
      const dataUrls: string[] = [];
      if (rawPaths.length > 0) {
        const projects = await host.call("project.list", { includeArchived: true }).catch(() => []);
        const projectRoots = projects.flatMap((p) => [p.rootPath, ...p.roots.map((r) => r.path)]);
        const allowedRoots = [
          path.join(activeDataDir, "browser-screenshots"),
          path.join(activeDataDir, "pasted-images"),
          path.join(activeDataDir, "profiles"),
          path.join(activeDataDir, "remote-attachments"),
          ...projectRoots,
        ];
        const combinedApproved = new Set([
          ...approvedImageAttachmentPaths,
          ...agent.getApprovedToolImagePaths(),
        ]);
        for (const src of rawPaths) {
          const resolved = resolveLocalImageToDataUrl(src, {
            workspacePath: input.workspacePath ?? null,
            allowedRoots,
            approvedFiles: combinedApproved,
          });
          if (resolved.ok && resolved.dataUrl) {
            dataUrls.push(resolved.dataUrl);
          }
        }
      }
      if (dataUrls.length === 0) {
        await clipboard.writeText(cleanText);
        return { ok: true, copiedImages: 0 };
      }
      const html = buildRichClipboardHtml(cleanText, dataUrls);
      const firstImage = nativeImage.createFromDataURL(dataUrls[0] ?? "");
      const itemData: Record<string, string | Blob> = {
        "text/plain": cleanText,
      };
      if (html) {
        itemData["text/html"] = html;
      }
      if (!firstImage.isEmpty()) {
        itemData["image/png"] = new Blob([new Uint8Array(firstImage.toPNG())], {
          type: "image/png",
        });
      }
      await clipboard.write([new ClipboardItem(itemData)]);
      return { ok: true, copiedImages: dataUrls.length };
    },
  );
  handleTrusted("files:copyImageDataUrl", async (ev, dataUrl: string) => {
    assertTrustedIpcSender(ev);
    const cleaned = typeof dataUrl === "string" ? dataUrl.trim() : "";
    if (!/^data:image\/(png|jpeg|jpg|webp|gif|bmp|avif);base64,/i.test(cleaned)) {
      return { ok: false, error: "Invalid image data URL." };
    }
    const img = nativeImage.createFromDataURL(cleaned);
    if (img.isEmpty()) {
      return { ok: false, error: "Failed to decode image data." };
    }
    await clipboard.write([
      new ClipboardItem({
        "image/png": new Blob([new Uint8Array(img.toPNG())], { type: "image/png" }),
      }),
    ]);
    return { ok: true };
  });
  handleTrusted(
    "files:saveImageAs",
    async (ev, input: { dataUrl: string; defaultName?: string }) => {
      assertTrustedIpcSender(ev);
      const cleaned = typeof input?.dataUrl === "string" ? input.dataUrl.trim() : "";
      const match =
        /^data:image\/(png|jpeg|jpg|webp|gif|bmp|avif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(cleaned);
      if (!match) {
        return { ok: false, error: "Invalid image data URL." };
      }
      const rawExt =
        (match[1] ?? "png").toLowerCase() === "jpeg" ? "jpg" : (match[1] ?? "png").toLowerCase();
      const baseName = (input.defaultName?.trim() || `agy-image-${Date.now()}`)
        .replace(/[<>:"/\\|?*]+/g, "-")
        .replace(/\.(png|jpe?g|webp|gif|bmp|avif)$/i, "");
      const win = getWindow();
      const saveOpts: Electron.SaveDialogOptions = {
        defaultPath: `${baseName}.${rawExt}`,
        filters: [
          { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] },
          { name: "All Files", extensions: ["*"] },
        ],
      };
      const result = win
        ? await dialog.showSaveDialog(win, saveOpts)
        : await dialog.showSaveDialog(saveOpts);
      if (result.canceled || !result.filePath) {
        return { ok: false, canceled: true };
      }
      const buf = Buffer.from((match[2] ?? "").replace(/\s+/g, ""), "base64");
      await fs.promises.writeFile(result.filePath, buf);
      return { ok: true, savedPath: result.filePath };
    },
  );

  const SAFE_PREVIEW_DOC_EXTS = new Set([
    ".xlsx",
    ".csv",
    ".tsv",
    ".docx",
    ".pptx",
    ".pdf",
    ".html",
    ".htm",
  ]);
  const SAFE_SYSTEM_OPEN_DOC_EXTS = new Set([
    ".xlsx",
    ".xls",
    ".csv",
    ".tsv",
    ".docx",
    ".doc",
    ".pptx",
    ".ppt",
    ".pdf",
    ".txt",
    ".md",
    ".rtf",
  ]);

  const resolveAllowedDocumentPath = async (
    rawFilePath: string,
    workspacePath: string | null | undefined,
    allowedExts: Set<string>,
  ): Promise<{ ok: true; filePath: string; ext: string } | { ok: false; error: string }> => {
    const trimmed = typeof rawFilePath === "string" ? rawFilePath.trim() : "";
    if (!trimmed) return { ok: false, error: "File path is required." };
    if (UNC_PATH_RE.test(trimmed)) {
      return { ok: false, error: "UNC network paths are not allowed." };
    }

    let candidate: string;
    if (/^file:\/\//i.test(trimmed) || path.isAbsolute(trimmed)) {
      candidate = normalizeLocalPreviewFilePath(trimmed);
      if (!candidate || UNC_PATH_RE.test(candidate)) {
        return { ok: false, error: "UNC network paths are not allowed." };
      }
    } else if (workspacePath) {
      if (trimmed.split(/[/\\]/).includes("..")) {
        return { ok: false, error: "Invalid relative document path." };
      }
      candidate = path.resolve(workspacePath, trimmed);
      if (UNC_PATH_RE.test(candidate)) {
        return { ok: false, error: "UNC network paths are not allowed." };
      }
    } else {
      return { ok: false, error: "Relative path requires an active workspace." };
    }

    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
      return { ok: false, error: `Document not found: ${path.basename(candidate)}` };
    }
    const ext = path.extname(candidate).toLowerCase();
    if (!allowedExts.has(ext)) {
      return { ok: false, error: `Unsupported document format: ${ext || "unknown"}` };
    }

    const resolved = path.resolve(candidate);
    const [projects, sessions] = await Promise.all([
      host.call("project.list", { includeArchived: true }).catch(() => []),
      host.call("session.list", { includeArchived: true }).catch(() => []),
    ]);
    const projectRoots = projects.flatMap((p) => [p.rootPath, ...p.roots.map((r) => r.path)]);
    const worktreeRoots = sessions
      .map((s) => s.worktreePath)
      .filter((p): p is string => typeof p === "string" && p.trim().length > 0);
    const allowedRoots = [
      ...projectRoots,
      ...worktreeRoots,
      path.join(activeDataDir, "profiles"),
      path.join(activeDataDir, "pasted-images"),
      path.join(activeDataDir, "preview-artifacts"),
      path.join(activeDataDir, "attachments"),
    ].filter((r) => typeof r === "string" && r.trim().length > 0);

    const isApproved =
      approvedFileAttachmentPaths.has(resolved) ||
      allowedRoots.some((root) => isPathWithinAllowedRoot(root, resolved));
    if (!isApproved) {
      return { ok: false, error: "Access denied: file is outside allowed directories." };
    }

    return { ok: true, filePath: fs.realpathSync(resolved), ext };
  };

  handleTrusted(
    "files:previewDocument",
    async (
      ev,
      input: { filePath: string; workspacePath?: string | null; title?: string; isDark?: boolean },
    ) => {
      assertTrustedIpcSender(ev);
      const checked = await resolveAllowedDocumentPath(
        input?.filePath ?? "",
        input?.workspacePath,
        SAFE_PREVIEW_DOC_EXTS,
      );
      if (!checked.ok) return { ok: false, error: checked.error };

      const { filePath, ext } = checked;
      const title = input?.title?.trim() || path.basename(filePath);
      const isDark = input?.isDark ?? true;

      try {
        if (ext === ".html" || ext === ".htm") {
          const state = await preview.openPreviewHtml({
            filePath,
            title,
            workspacePath: path.dirname(filePath),
          });
          const active = state.tabs.find((t) => t.tabId === state.activeTabId);
          return { ok: true, url: active?.url, title, kind: "html" };
        }

        if (ext === ".pdf") {
          const state = await preview.openLocalPdf({
            filePath,
            title,
            extraRoots: [path.dirname(filePath)],
          });
          const active = state.tabs.find((t) => t.tabId === state.activeTabId);
          return { ok: true, url: active?.url, title, kind: "pdf" };
        }

        const stat = fs.statSync(filePath);
        if (stat.size > 25 * 1024 * 1024) {
          return {
            ok: false,
            error: "Document exceeds 25MB preview limit. Use system app to open.",
          };
        }

        let html = "";
        let kind = "document";
        if (ext === ".xlsx") {
          const parsed = parseXlsxBuffer(await fs.promises.readFile(filePath), {
            maxRowsPerSheet: 500,
            maxCols: 60,
          });
          html = renderSpreadsheetPreviewHtml(parsed, title, filePath, isDark);
          kind = "excel";
        } else if (ext === ".csv" || ext === ".tsv") {
          const rawText = await fs.promises.readFile(filePath, "utf8");
          const parsed = parseDelimitedText(rawText, ext === ".tsv" ? "\t" : ",", {
            maxRows: 500,
            maxCols: 60,
            sheetName: path.basename(filePath),
          });
          html = renderSpreadsheetPreviewHtml(parsed, title, filePath, isDark);
          kind = "excel";
        } else if (ext === ".docx") {
          const parsed = parseDocxBuffer(await fs.promises.readFile(filePath));
          html = renderWordPreviewHtml(parsed, title, filePath, isDark);
          kind = "word";
        } else if (ext === ".pptx") {
          const parsed = parsePptxBuffer(await fs.promises.readFile(filePath));
          html = renderPresentationPreviewHtml(parsed, title, filePath, isDark);
          kind = "ppt";
        }

        if (!html) {
          return { ok: false, error: `Preview not available for ${ext}` };
        }

        const state = await preview.openPreviewHtml({ html, title });
        const active = state.tabs.find((t) => t.tabId === state.activeTabId);
        return { ok: true, url: active?.url, title, kind };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  );

  handleTrusted(
    "files:openWithSystemApp",
    async (ev, filePath: string, workspacePath?: string | null) => {
      assertTrustedIpcSender(ev);
      const checked = await resolveAllowedDocumentPath(
        filePath,
        workspacePath,
        SAFE_SYSTEM_OPEN_DOC_EXTS,
      );
      if (!checked.ok) return { ok: false, error: checked.error };
      const errMsg = await shell.openPath(checked.filePath);
      if (errMsg) return { ok: false, error: errMsg };
      return { ok: true };
    },
  );

  handleTrusted(
    "files:saveDocumentAs",
    async (
      ev,
      input: { filePath: string; workspacePath?: string | null; defaultName?: string },
    ) => {
      assertTrustedIpcSender(ev);
      const checked = await resolveAllowedDocumentPath(
        input?.filePath ?? "",
        input?.workspacePath,
        SAFE_SYSTEM_OPEN_DOC_EXTS,
      );
      if (!checked.ok) return { ok: false, error: checked.error };
      const extNoDot = checked.ext.replace(/^\./, "");
      const suggestedName = (input?.defaultName?.trim() || path.basename(checked.filePath)).replace(
        /[<>:"/\\|?*]+/g,
        "-",
      );
      const win = getWindow();
      const saveOpts: Electron.SaveDialogOptions = {
        defaultPath: suggestedName,
        filters: [
          ...(extNoDot ? [{ name: extNoDot.toUpperCase(), extensions: [extNoDot] }] : []),
          { name: "All Files", extensions: ["*"] },
        ],
      };
      const result = win
        ? await dialog.showSaveDialog(win, saveOpts)
        : await dialog.showSaveDialog(saveOpts);
      if (result.canceled || !result.filePath) {
        return { ok: false, canceled: true };
      }
      await fs.promises.copyFile(checked.filePath, result.filePath);
      return { ok: true, savedPath: result.filePath };
    },
  );
  handleTrusted("files:searchNames", (_ev, projectPath: string, query: string, limit?: number) =>
    host.call("files.searchNames", { projectPath, query, limit }),
  );
  handleTrusted("files:searchDirs", (_ev, projectPath: string, query: string, limit?: number) =>
    host.call("files.searchDirs", { projectPath, query, limit }),
  );

  const MAX_GENUI_HTML_BYTES = 2 * 1024 * 1024;
  const MAX_GENUI_TEMP_FILES = 20;

  handleTrusted("genUi:openExternal", async (ev, html: string, title?: string) => {
    assertTrustedIpcSender(ev);
    if (typeof html !== "string" || html.length === 0) {
      throw new Error("GenUI HTML payload is empty");
    }
    if (Buffer.byteLength(html, "utf8") > MAX_GENUI_HTML_BYTES) {
      throw new Error("GenUI HTML payload exceeds 2 MiB safety limit");
    }
    const sanitizedHtml = sanitizeGenUiExternalHtml(html);

    const dir = path.join(os.tmpdir(), "agy-d-genui");
    fs.mkdirSync(dir, { recursive: true });
    const safeTitle = (title ?? "viz").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32) || "viz";
    const outPath = path.join(dir, `${safeTitle}-${Date.now()}.html`);
    fs.writeFileSync(outPath, sanitizedHtml, "utf8");

    try {
      const files = fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".html"))
        .map((f) => {
          const full = path.join(dir, f);
          return { full, mtimeMs: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const stale of files.slice(MAX_GENUI_TEMP_FILES)) {
        fs.rmSync(stale.full, { force: true });
      }
    } catch {
      // Non-fatal temp cleanup
    }

    await shell.openPath(outPath);
  });

  // Preview Multi-Tab WebContentsView & Workspace Local HTML Hot Reload
  handleTrusted("preview:getState", () => preview.getState());
  handleTrusted("preview:mount", (_ev, bounds: PreviewBounds, initialUrl?: string) =>
    preview.mount(bounds, initialUrl),
  );
  handleTrusted("preview:unmount", () => preview.unmount());
  handleTrusted("preview:setBounds", (_ev, bounds: PreviewBounds) => preview.setBounds(bounds));
  handleTrusted("preview:createTab", (_ev, initialUrl?: string) => preview.createTab(initialUrl));
  handleTrusted("preview:activateTab", (_ev, tabId: string) => preview.activateTab(tabId));
  handleTrusted("preview:closeTab", (_ev, tabId: string) => preview.closeTab(tabId));
  handleTrusted("preview:navigate", (_ev, url: string, tabId?: string) =>
    preview.navigate(url, tabId),
  );
  handleTrusted(
    "preview:openLocalHtml",
    (_ev, workspacePath: string, relPath: string, tabId?: string) =>
      preview.openLocalHtml(workspacePath, relPath, tabId),
  );
  handleTrusted(
    "preview:openPreviewHtml",
    (
      _ev,
      input: {
        html?: string;
        filePath?: string;
        title?: string;
        newTab?: boolean;
        tabId?: string;
        workspacePath?: string | null;
      },
    ) => preview.openPreviewHtml(input),
  );
  handleTrusted("preview:goBack", (_ev, tabId?: string) => preview.goBack(tabId));
  handleTrusted("preview:goForward", (_ev, tabId?: string) => preview.goForward(tabId));
  handleTrusted("preview:reload", (_ev, tabId?: string) => preview.reload(tabId));
  handleTrusted("preview:openExternal", (_ev, url: string) => {
    if (/^(https?:\/\/|mailto:)/i.test(url)) {
      return shell.openExternal(url);
    }
    return undefined;
  });
  handleTrusted("preview:setElementPicker", (_ev, enabled: boolean, tabId?: string) =>
    preview.setElementPicker(Boolean(enabled), tabId),
  );
  handleTrusted("preview:setViewportPreset", (_ev, preset: PreviewViewportPreset, tabId?: string) =>
    preview.setViewportPreset(preset, tabId),
  );
  handleTrusted("preview:getConsoleEntries", (_ev, tabId?: string) =>
    preview.getConsoleEntries(tabId),
  );
  handleTrusted("preview:clearConsoleEntries", (_ev, tabId?: string) => {
    preview.clearConsoleEntries(tabId);
  });

  handleTrusted("visuals:read", (ev, visualId: string) => {
    assertTrustedIpcSender(ev);
    if (!visualRenderStore) {
      return { ok: false, error: "Visual render store is not initialized", status: 503 };
    }
    return visualRenderStore.readVisualRender(String(visualId ?? ""));
  });
}
