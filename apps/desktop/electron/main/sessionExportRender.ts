import fs from "node:fs";
import type { Session, TranscriptBlock } from "@agy-desktop/shared";
import { BrowserWindow } from "electron";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderSimpleMarkdownToHtml(text: string): string {
  const escaped = escapeHtml(text);
  // Render fenced code blocks cleanly first
  const segments = escaped.split(/(```[\w-]*\n[\s\S]*?```)/g);
  return segments
    .map((seg) => {
      const codeMatch = /^```([\w-]*)\n([\s\S]*?)```$/.exec(seg);
      if (codeMatch) {
        return `<pre><code>${codeMatch[2] ?? ""}</code></pre>`;
      }
      return seg
        .replace(/^### (.+)$/gm, "<h3>$1</h3>")
        .replace(/^## (.+)$/gm, "<h2>$1</h2>")
        .replace(/^# (.+)$/gm, "<h1>$1</h1>")
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/`([^`\n]+)`/g, '<code class="inline">$1</code>')
        .replace(/\n{2,}/g, "</p><p>")
        .replace(/\n/g, "<br />");
    })
    .join("");
}

/**
 * Builds a clean, print-ready self-contained HTML document for exporting a conversation as
 * vector PDF or high-DPI long PNG screenshot.
 */
export function buildSessionExportHtml(
  session: Session,
  blocks: readonly TranscriptBlock[],
): string {
  const exportedAt = new Date().toLocaleString();
  const visibleBlocks = blocks.filter(
    (b) =>
      b.kind === "text" && typeof b.payload.text === "string" && b.payload.text.trim().length > 0,
  );

  const itemsHtml = visibleBlocks
    .map((b) => {
      const text = String(b.payload.text ?? "");
      const isUser = b.role === "user";
      const timeStr = b.createdAt ? new Date(b.createdAt).toLocaleTimeString() : "";
      return `<section class="msg ${isUser ? "user" : "assistant"}">
        <div class="msg-head">
          <span class="role">${isUser ? "You" : "Assistant"}</span>
          <span class="time">${escapeHtml(timeStr)}</span>
        </div>
        <div class="msg-body"><p>${renderSimpleMarkdownToHtml(text)}</p></div>
      </section>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(session.title)}</title>
<style>
* { box-sizing: border-box; }
body { margin: 0; padding: 32px 36px 48px; background: #ffffff; color: #18181b; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif; font-size: 13.5px; line-height: 1.7; }
.doc-head { border-bottom: 1px solid #e4e4e7; padding-bottom: 14px; margin-bottom: 22px; }
.doc-title { margin: 0; font-size: 20px; font-weight: 700; color: #09090b; }
.doc-meta { margin-top: 6px; font-size: 11.5px; color: #71717a; display: flex; gap: 14px; flex-wrap: wrap; }
.msg { margin-bottom: 16px; padding: 14px 16px; border-radius: 12px; border: 1px solid #e4e4e7; page-break-inside: avoid; }
.msg.user { background: #f4f4f5; border-color: #d4d4d8; }
.msg.assistant { background: #ffffff; }
.msg-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; font-size: 11px; }
.role { font-weight: 700; color: #27272a; text-transform: uppercase; letter-spacing: 0.04em; }
.msg.assistant .role { color: #2563eb; }
.time { color: #a1a1aa; font-family: ui-monospace, monospace; }
.msg-body p { margin: 0 0 8px; }
.msg-body p:last-child { margin-bottom: 0; }
.msg-body h1, .msg-body h2, .msg-body h3 { margin: 10px 0 6px; font-size: 15px; }
pre { margin: 8px 0; padding: 10px 12px; border-radius: 8px; background: #18181b; color: #f4f4f5; overflow-x: auto; font-size: 12px; line-height: 1.5; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap; word-break: break-word; }
code.inline { padding: 1px 5px; border-radius: 4px; background: #f4f4f5; font-family: ui-monospace, monospace; font-size: 12px; }
.footer { margin-top: 28px; text-align: center; font-size: 11px; color: #a1a1aa; }
</style>
</head>
<body>
  <header class="doc-head">
    <h1 class="doc-title">${escapeHtml(session.title)}</h1>
    <div class="doc-meta">
      <span>Mode: ${escapeHtml(session.mode)}</span>
      ${session.modelId ? `<span>Model: ${escapeHtml(session.modelId)}</span>` : ""}
      <span>Exported: ${escapeHtml(exportedAt)}</span>
    </div>
  </header>
  <main>${itemsHtml || "<p>(Empty conversation)</p>"}</main>
  <footer class="footer">Exported from AGY Desktop</footer>
</body>
</html>`;
}

/**
 * Renders HTML in a hidden offscreen BrowserWindow and writes either a vector PDF
 * (`printToPDF`) or a full-height PNG long image (`capturePage`) to `outPath`.
 */
export async function exportSessionHtmlToBinary(
  html: string,
  format: "pdf" | "png",
  outPath: string,
): Promise<void> {
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    if (format === "pdf") {
      const pdfBuf = await win.webContents.printToPDF({
        printBackground: true,
        pageSize: "A4",
        margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 },
      });
      await fs.promises.writeFile(outPath, pdfBuf);
    } else {
      const measuredHeight = Number(
        await win.webContents
          .executeJavaScript(
            "Math.min(14000, Math.max(600, document.documentElement.scrollHeight))",
          )
          .catch(() => 1200),
      );
      win.setContentSize(900, Math.ceil(measuredHeight));
      await new Promise((r) => setTimeout(r, 120));
      const image = await win.webContents.capturePage();
      await fs.promises.writeFile(outPath, image.toPNG());
    }
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}
