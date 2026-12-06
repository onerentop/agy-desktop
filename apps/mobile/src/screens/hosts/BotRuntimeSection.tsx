import type { BotSandboxPolicy, PermissionMode } from "@agy-desktop/shared";
import { BookOpen, Cpu, Pin, Shield, Wrench } from "lucide-react";
import { type KeyboardEvent, useMemo } from "react";
import { useMobileStore } from "../../stores/mobileStore.ts";

export function parseCsvAllowlist(raw: string): string[] | null {
  const parts = raw
    .split(/[,，\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const item of parts) {
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
    if (deduped.length >= 64) break;
  }
  return deduped.length > 0 ? deduped : null;
}

export interface BotRuntimeSectionProps {
  backendId: string;
  modelId: string;
  skillsDraft: string;
  mcpDraft: string;
  maxPermissionMode?: PermissionMode | null;
  sandboxPolicy?: BotSandboxPolicy;
  allowBuiltinMcp?: boolean;
  pinnedNotesDraft?: string;
  knowledgePathsDraft?: string;
  onChangeBackendId: (next: string) => void;
  onChangeModelId: (next: string) => void;
  onChangeSkillsDraft: (next: string) => void;
  onChangeMcpDraft: (next: string) => void;
  onChangeMaxPermissionMode?: (next: PermissionMode | null) => void;
  onChangeSandboxPolicy?: (next: BotSandboxPolicy) => void;
  onChangeAllowBuiltinMcp?: (next: boolean) => void;
  onChangePinnedNotesDraft?: (next: string) => void;
  onChangeKnowledgePathsDraft?: (next: string) => void;
  onInputKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
}

export function BotRuntimeSection({
  backendId,
  modelId,
  skillsDraft,
  mcpDraft,
  maxPermissionMode = null,
  sandboxPolicy = "inherit",
  allowBuiltinMcp = true,
  pinnedNotesDraft = "",
  knowledgePathsDraft = "",
  onChangeBackendId,
  onChangeModelId,
  onChangeSkillsDraft,
  onChangeMcpDraft,
  onChangeMaxPermissionMode,
  onChangeSandboxPolicy,
  onChangeAllowBuiltinMcp,
  onChangePinnedNotesDraft,
  onChangeKnowledgePathsDraft,
  onInputKeyDown,
}: BotRuntimeSectionProps) {
  const backends = useMobileStore((s) => s.backends);
  const models = useMobileStore((s) => s.models);
  const backendModels = useMobileStore((s) => s.backendModels);

  const availableModels = useMemo(() => {
    const trimmed = backendId.trim();
    if (trimmed && trimmed !== "antigravity") {
      const scoped = backendModels[trimmed];
      if (scoped && scoped.length > 0) return scoped;
    }
    return models;
  }, [backendId, backendModels, models]);

  const hasCustomBackend = Boolean(
    backendId.trim() && !backends.some((b) => b.id === backendId.trim()),
  );
  const hasCustomModel = Boolean(
    modelId.trim() && !availableModels.some((m) => m.id === modelId.trim()),
  );

  const handleBackendChange = (nextBackendId: string) => {
    onChangeBackendId(nextBackendId);
    if (!modelId.trim()) return;
    const nextModels =
      nextBackendId && nextBackendId !== "antigravity"
        ? (backendModels[nextBackendId] ?? models)
        : models;
    if (nextModels.length > 0 && !nextModels.some((m) => m.id === modelId.trim())) {
      onChangeModelId("");
    }
  };

  return (
    <section className="space-y-3 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--text-primary)]">
          <Cpu className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
          <span>专属引擎、模型与工具范围</span>
        </span>
        <span className="text-[10.5px] text-[var(--text-muted)]">留空跟随默认</span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor="mobile-bot-backend"
            className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]"
          >
            专属引擎（Backend）
          </label>
          <select
            id="mobile-bot-backend"
            value={backendId}
            onChange={(e) => handleBackendChange(e.target.value)}
            className="min-h-[44px] w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)]"
          >
            <option value="">跟随全局默认引擎</option>
            {backends.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
                {b.enabled ? "" : "（未启用）"}
              </option>
            ))}
            {hasCustomBackend ? <option value={backendId}>{backendId}</option> : null}
          </select>
        </div>

        <div>
          <label
            htmlFor="mobile-bot-model"
            className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]"
          >
            专属模型（Model）
          </label>
          <select
            id="mobile-bot-model"
            value={modelId}
            onChange={(e) => onChangeModelId(e.target.value)}
            className="min-h-[44px] w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)]"
          >
            <option value="">跟随全局默认模型</option>
            {availableModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
            {hasCustomModel ? <option value={modelId}>{modelId}</option> : null}
          </select>
        </div>
      </div>

      <div className="space-y-2.5 pt-0.5">
        <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
          <Wrench className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <span>技能 / MCP 白名单（可选，逗号分隔，留空不限制）</span>
        </div>

        <div>
          <label
            htmlFor="mobile-bot-skills"
            className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
          >
            允许的 Skills
          </label>
          <input
            id="mobile-bot-skills"
            type="text"
            value={skillsDraft}
            onChange={(e) => onChangeSkillsDraft(e.target.value)}
            onKeyDown={onInputKeyDown}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="例如：web-search, code-review（留空表示不限制）"
            className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 font-mono text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)]"
          />
        </div>

        <div>
          <label
            htmlFor="mobile-bot-mcp"
            className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
          >
            允许的 MCP Servers
          </label>
          <input
            id="mobile-bot-mcp"
            type="text"
            value={mcpDraft}
            onChange={(e) => onChangeMcpDraft(e.target.value)}
            onKeyDown={onInputKeyDown}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="例如：github, postgres（留空表示不限制）"
            className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 font-mono text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)]"
          />
        </div>
      </div>

      {onChangeMaxPermissionMode && onChangeSandboxPolicy && onChangeAllowBuiltinMcp ? (
        <div className="space-y-2.5 border-t border-[var(--border-hairline)] pt-2.5">
          <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
            <Shield className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
            <span>安全边界与离线 L1 置顶便签</span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="mobile-bot-max-perm"
                className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
              >
                权限上限
              </label>
              <select
                id="mobile-bot-max-perm"
                value={maxPermissionMode ?? ""}
                disabled={sandboxPolicy === "read-only"}
                onChange={(e) =>
                  onChangeMaxPermissionMode((e.target.value || null) as PermissionMode | null)
                }
                className="min-h-[44px] w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] disabled:opacity-55"
              >
                <option value="">跟随会话（不限制）</option>
                <option value="ask">仅询问 (ask)</option>
                <option value="accept-edits">最高自动改文件 (accept-edits)</option>
                <option value="auto">最高自动执行 (auto)</option>
                <option value="full-access">允许完全控制 (full-access)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="mobile-bot-sandbox"
                className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
              >
                工作区隔离策略
              </label>
              <select
                id="mobile-bot-sandbox"
                value={sandboxPolicy}
                onChange={(e) => onChangeSandboxPolicy(e.target.value as BotSandboxPolicy)}
                className="min-h-[44px] w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)]"
              >
                <option value="inherit">跟随项目默认</option>
                <option value="read-only">只读顾问（强制权限上限 ask）</option>
                <option value="worktree">偏好隔离 Worktree 分支</option>
              </select>
            </div>
          </div>

          <button
            type="button"
            aria-pressed={allowBuiltinMcp}
            onClick={() => onChangeAllowBuiltinMcp(!allowBuiltinMcp)}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-left text-[12px] text-[var(--text-primary)] transition-colors enabled:active:scale-[0.99]"
          >
            <span>允许内置 agy-browser（浏览器 / SSH / Computer Use）</span>
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                allowBuiltinMcp
                  ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                  : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
              }`}
            >
              {allowBuiltinMcp ? "已放行" : "已隔离"}
            </span>
          </button>

          {onChangePinnedNotesDraft ? (
            <div>
              <label
                htmlFor="mobile-bot-pinned-notes"
                className="mb-1 flex items-center gap-1 text-[11.5px] font-medium text-[var(--text-secondary)]"
              >
                <Pin className="h-3 w-3 text-[var(--text-muted)]" />
                <span>离线 L1 置顶便签（每行 1 条，断网依然注入）</span>
              </label>
              <textarea
                id="mobile-bot-pinned-notes"
                rows={3}
                value={pinnedNotesDraft}
                onChange={(e) => onChangePinnedNotesDraft(e.target.value)}
                placeholder="例如：始终结论先行；禁止未确认执行破坏性命令"
                className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)]"
              />
            </div>
          ) : null}

          {onChangeKnowledgePathsDraft ? (
            <div>
              <label
                htmlFor="mobile-bot-knowledge-paths"
                className="mb-1 flex items-center gap-1 text-[11.5px] font-medium text-[var(--text-secondary)]"
              >
                <BookOpen className="h-3 w-3 text-[var(--text-muted)]" />
                <span>宿主机本地知识库挂载路径（每行 1 个目录或文档路径）</span>
              </label>
              <textarea
                id="mobile-bot-knowledge-paths"
                rows={2}
                value={knowledgePathsDraft}
                onChange={(e) => onChangeKnowledgePathsDraft(e.target.value)}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="例如：D:\docs\product-specs 或 /Users/me/notes"
                className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)]"
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
