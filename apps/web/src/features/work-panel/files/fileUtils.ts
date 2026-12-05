import type { FileTreeNode } from "@agy-desktop/shared";

export const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|ico)$/i;
export const MARKDOWN_FILE_EXT_RE = /\.(md|mdx|markdown)$/i;
export const CODE_FILE_EXT_RE =
  /\.(tsx?|jsx?|mjs|cjs|rs|py|json|css|scss|html?|xml|ya?ml|toml|sh|bash|ps1|sql|go|java|kt|c|cpp|h|hpp)$/i;
export const WIDE_LAYOUT_BREAKPOINT_PX = 680;

export interface ContentSearchMatchItem {
  relPath: string;
  lineNo: number;
  lineText: string;
  matchStart: number;
  matchEnd: number;
}

export interface ContentSearchMeta {
  scannedFiles: number;
  truncated: boolean;
  error?: string;
}

export function inferLanguageFromPath(relPath: string): string {
  const lower = relPath.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot === -1) return "text";
  const ext = lower.slice(dot + 1);
  const map: Record<string, string> = {
    ts: "typescript",
    tsx: "tsx",
    js: "javascript",
    jsx: "jsx",
    mjs: "javascript",
    cjs: "javascript",
    rs: "rust",
    py: "python",
    json: "json",
    md: "markdown",
    css: "css",
    scss: "scss",
    html: "html",
    xml: "xml",
    yaml: "yaml",
    yml: "yaml",
    toml: "toml",
    sh: "bash",
    bash: "bash",
    ps1: "powershell",
    sql: "sql",
    go: "go",
    java: "java",
    kt: "kotlin",
    c: "c",
    cpp: "cpp",
    h: "c",
    hpp: "cpp",
  };
  return map[ext] ?? "text";
}

export function filterTreeNodes(nodes: FileTreeNode[], query: string): FileTreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const out: FileTreeNode[] = [];
  for (const node of nodes) {
    if (node.isDir) {
      const matchedChildren = node.children ? filterTreeNodes(node.children, q) : [];
      if (node.name.toLowerCase().includes(q) || matchedChildren.length > 0) {
        out.push({ ...node, children: matchedChildren });
      }
    } else if (node.name.toLowerCase().includes(q) || node.relPath.toLowerCase().includes(q)) {
      out.push(node);
    }
  }
  return out;
}

export function extractShikiLineHtmls(shikiHtml: string | null): string[] | null {
  if (!shikiHtml) return null;
  const codeMatch = shikiHtml.match(/<code[^>]*>([\s\S]*?)<\/code>/);
  if (!codeMatch) return null;
  const inner = codeMatch[1] ?? "";
  const lines: string[] = [];
  const lineRe = /<span class="line">([\s\S]*?)<\/span>(?=\n|$)/g;
  for (let m = lineRe.exec(inner); m !== null; m = lineRe.exec(inner)) {
    lines.push(m[1] ?? "");
  }
  return lines.length > 0 ? lines : null;
}

export function splitPathDirAndBase(relPath: string): { dir: string; base: string } {
  const normalized = relPath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  if (idx === -1) return { dir: "", base: normalized };
  return { dir: normalized.slice(0, idx), base: normalized.slice(idx + 1) };
}
