import type { MemoryAttribution, RecalledMemorySnippet } from "@agy-desktop/shared";
import { Brain, ChevronDown, ChevronRight, Loader2, Sparkles, Trash2 } from "lucide-react";
import { memo, useState } from "react";
import { showToast } from "../../components/ToastHost.tsx";
import { useMobileStore } from "../../stores/mobileStore.ts";

export const MobileMemoryAttributionBadge = memo(function MobileMemoryAttributionBadge({
  attribution,
}: {
  attribution: MemoryAttribution;
}) {
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const invalidateLongTermMemory = useMobileStore((s) => s.invalidateLongTermMemory);
  const [expanded, setExpanded] = useState(false);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [invalidatingKey, setInvalidatingKey] = useState<string | null>(null);
  const [invalidatedKeys, setInvalidatedKeys] = useState<Record<string, boolean>>({});

  const parts: string[] = [];
  if (attribution.recalledCount > 0) {
    parts.push(`已引用 ${attribution.recalledCount} 条长期记忆`);
  }
  if (attribution.mentalModelCount > 0) {
    parts.push(`${attribution.mentalModelCount} 份心智模型`);
  }
  if (parts.length === 0) return null;

  const handleInvalidate = async (item: RecalledMemorySnippet, key: string) => {
    if (invalidatedKeys[key] || invalidatingKey === key) return;
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    if (confirmKey !== key) {
      setConfirmKey(key);
      return;
    }
    setInvalidatingKey(key);
    try {
      const res = await invalidateLongTermMemory({
        bankId: item.bankId,
        memoryId: item.id,
      });
      if (res.ok) {
        setInvalidatedKeys((prev) => ({ ...prev, [key]: true }));
        setConfirmKey(null);
        showToast("已将该条记忆标记为失效", "success");
      } else {
        setConfirmKey(null);
        showToast(res.error || "作废失败（衍生观察记录不可直接作废）", "error");
      }
    } catch (err) {
      setConfirmKey(null);
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setInvalidatingKey(null);
    }
  };

  return (
    <div className="mb-2">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => {
          setExpanded((v) => !v);
          setConfirmKey(null);
        }}
        className="inline-flex min-h-[30px] max-w-full items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.97]"
      >
        <Brain className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
        <span className="truncate">{parts.join(" · ")}</span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        )}
      </button>

      {expanded ? (
        <div className="mt-1.5 space-y-2 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5">
          {attribution.bankIds.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1 text-[10.5px] text-[var(--text-muted)]">
              <span>来源库：</span>
              {attribution.bankIds.map((bank) => (
                <span
                  key={bank}
                  className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                >
                  {bank}
                </span>
              ))}
            </div>
          ) : null}

          {attribution.mentalModelNames.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1">
              <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--text-secondary)]">
                <Sparkles className="h-3 w-3 text-[var(--accent-brand)]" />
                <span>心智模型：</span>
              </span>
              {attribution.mentalModelNames.map((name) => (
                <span
                  key={name}
                  className="rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-brand-text)]"
                >
                  {name}
                </span>
              ))}
            </div>
          ) : null}

          {attribution.items.length > 0 ? (
            <div className="space-y-1.5">
              {attribution.items.map((item) => {
                const key = `${item.bankId}:${item.id}`;
                const isInvalidated = Boolean(invalidatedKeys[key]);
                const isConfirming = confirmKey === key;
                const isBusy = invalidatingKey === key;
                return (
                  <div
                    key={key}
                    className={`rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 ${
                      isInvalidated ? "opacity-60" : ""
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                        {item.source ? (
                          <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-px font-sans font-medium text-[var(--text-secondary)]">
                            {item.source === "project" ? "项目" : "Bot"}
                          </span>
                        ) : null}
                        <span>{item.type}</span>
                        {item.occurredStart ? <span>· {item.occurredStart}</span> : null}
                        {typeof item.score === "number" ? (
                          <span className="text-[var(--accent-brand)]">
                            · {Math.round(item.score * 100)}%
                          </span>
                        ) : null}
                      </div>

                      {isInvalidated ? (
                        <span className="shrink-0 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                          已作废
                        </span>
                      ) : item.id && item.bankId ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          aria-label={isConfirming ? "确认作废该条记忆" : "作废该条记忆"}
                          onClick={() => void handleInvalidate(item, key)}
                          className={`inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded-[8px] border px-2 text-[10.5px] font-medium transition-colors enabled:active:scale-[0.96] disabled:opacity-45 ${
                            isConfirming
                              ? "border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error-fg)]"
                              : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                          }`}
                        >
                          {isBusy ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Trash2 className="h-3 w-3" />
                          )}
                          <span>{isConfirming ? "确认作废" : "作废"}</span>
                        </button>
                      ) : null}
                    </div>
                    <p
                      className={`text-[12px] leading-relaxed ${
                        isInvalidated
                          ? "line-through text-[var(--text-muted)]"
                          : "text-[var(--text-primary)]"
                      }`}
                    >
                      {item.text}
                    </p>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
