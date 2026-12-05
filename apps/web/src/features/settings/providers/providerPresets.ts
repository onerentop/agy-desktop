import type { AgentBackendKind, ProviderAccentKey } from "@agy-desktop/shared";

export interface FeaturedProviderPreset {
  kind: AgentBackendKind;
  baseId: string;
  name: string;
  badge: string;
  description: string;
  supportsShadow: boolean;
  defaultArgs: string[];
}

export const FEATURED_ACP_PROVIDERS: readonly FeaturedProviderPreset[] = [
  {
    kind: "claude-code",
    baseId: "claude-code",
    name: "Claude Code",
    badge: "CC",
    description: "Anthropic Claude Code ACP 适配器，支持浏览器登录、API Key 与原生会话管理。",
    supportsShadow: true,
    defaultArgs: [],
  },
  {
    kind: "codex",
    baseId: "codex",
    name: "OpenAI Codex",
    badge: "CX",
    description: "OpenAI Codex CLI ACP 适配器，支持多账号独立 CODEX_HOME 隔离。",
    supportsShadow: true,
    defaultArgs: [],
  },
  {
    kind: "opencode",
    baseId: "opencode",
    name: "OpenCode",
    badge: "OC",
    description: "OpenCode 多模型编程 Agent，原生支持 ACP session/list 与模型目录推送。",
    supportsShadow: true,
    defaultArgs: ["acp"],
  },
  {
    kind: "gemini-cli",
    baseId: "gemini-cli",
    name: "Gemini CLI",
    badge: "GM",
    description: "Google Gemini CLI (--acp)，支持多账号独立配置目录隔离。",
    supportsShadow: true,
    defaultArgs: ["--acp"],
  },
  {
    kind: "copilot",
    baseId: "copilot",
    name: "GitHub Copilot",
    badge: "CP",
    description: "GitHub Copilot CLI ACP (--acp --stdio)。",
    supportsShadow: false,
    defaultArgs: ["--acp", "--stdio"],
  },
  {
    kind: "cursor",
    baseId: "cursor",
    name: "Cursor Agent",
    badge: "CR",
    description: "Cursor Agent CLI (acp)。",
    supportsShadow: false,
    defaultArgs: ["acp"],
  },
  {
    kind: "kiro",
    baseId: "kiro",
    name: "Kiro CLI",
    badge: "KR",
    description: "Kiro CLI (acp)。",
    supportsShadow: false,
    defaultArgs: ["acp"],
  },
];

export interface ProviderAccentOption {
  key: ProviderAccentKey;
  label: string;
  cssVar: string;
}

export const PROVIDER_ACCENT_OPTIONS: readonly ProviderAccentOption[] = [
  { key: "default", label: "默认", cssVar: "var(--accent-neutral)" },
  { key: "running", label: "靛蓝", cssVar: "var(--status-running)" },
  { key: "success", label: "翠绿", cssVar: "var(--status-success)" },
  { key: "warning", label: "琥珀", cssVar: "var(--status-warning)" },
  { key: "error", label: "珊瑚", cssVar: "var(--status-error)" },
];

export function getProviderAccentCssVar(accentColor?: string | null): string {
  const hit = PROVIDER_ACCENT_OPTIONS.find((opt) => opt.key === accentColor);
  return hit ? hit.cssVar : "var(--accent-neutral)";
}

export function deriveUniqueInstanceId(
  baseSlug: string,
  existingIds: ReadonlySet<string>,
): string {
  const cleaned =
    baseSlug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "custom-acp";
  const normalized = /^[a-z]/.test(cleaned) ? cleaned : `p-${cleaned}`;
  if (!existingIds.has(normalized)) {
    return normalized;
  }
  let idx = 2;
  while (existingIds.has(`${normalized}-${idx}`)) {
    idx += 1;
  }
  return `${normalized}-${idx}`;
}

export function getProviderShortBadge(kind: AgentBackendKind, label?: string): string {
  if (kind === "antigravity") return "AG";
  const hit = FEATURED_ACP_PROVIDERS.find((p) => p.kind === kind);
  if (hit) return hit.badge;
  const trimmed = (label ?? "").trim();
  if (trimmed.length >= 2) return trimmed.slice(0, 2).toUpperCase();
  return "AC";
}

export function parseArgsInput(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const result: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i] ?? "";
    if (quote) {
      if (quote === '"' && ch === "\\" && i + 1 < trimmed.length) {
        const next = trimmed[i + 1] ?? "";
        if (next === '"' || next === "\\") {
          current += next;
          i += 1;
          continue;
        }
      }
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        result.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current) result.push(current);
  return result;
}

export function formatArgsForDraft(args?: readonly string[]): string {
  if (!args || args.length === 0) return "";
  return args
    .map((arg) => {
      if (arg === "") return '""';
      if (/[\s"'\\]/.test(arg)) {
        return `"${arg.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
      }
      return arg;
    })
    .join(" ");
}
