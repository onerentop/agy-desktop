import { Cpu, Wrench } from "lucide-react";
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
  onChangeBackendId: (next: string) => void;
  onChangeModelId: (next: string) => void;
  onChangeSkillsDraft: (next: string) => void;
  onChangeMcpDraft: (next: string) => void;
  onInputKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
}

export function BotRuntimeSection({
  backendId,
  modelId,
  skillsDraft,
  mcpDraft,
  onChangeBackendId,
  onChangeModelId,
  onChangeSkillsDraft,
  onChangeMcpDraft,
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
    </section>
  );
}
