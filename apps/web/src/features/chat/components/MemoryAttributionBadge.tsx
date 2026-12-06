import type { MemoryAttribution, RecalledMemorySnippet } from "@agy-desktop/shared";
import { Brain, ChevronDown, ChevronRight, Loader2, Sparkles, Trash2 } from "lucide-react";
import { memo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";

export const MemoryAttributionBadge = memo(function MemoryAttributionBadge({
  attribution,
}: {
  attribution: MemoryAttribution;
}) {
  const { t } = useTranslation();
  const showToast = useAppStore((s) => s.showToast);
  const [expanded, setExpanded] = useState(false);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [invalidatingKey, setInvalidatingKey] = useState<string | null>(null);
  const [invalidatedKeys, setInvalidatedKeys] = useState<Record<string, boolean>>({});

  const summaryParts: string[] = [];
  if (attribution.recalledCount > 0) {
    summaryParts.push(t("ltmAttrRecalledCount", { count: attribution.recalledCount }));
  }
  if (attribution.mentalModelCount > 0) {
    summaryParts.push(t("ltmAttrMentalModelCount", { count: attribution.mentalModelCount }));
  }
  if (summaryParts.length === 0) return null;

  const handleInvalidate = async (item: RecalledMemorySnippet, key: string) => {
    if (invalidatedKeys[key] || invalidatingKey === key) return;
    if (confirmKey !== key) {
      setConfirmKey(key);
      return;
    }
    setInvalidatingKey(key);
    try {
      const res = await window.agyDesktop.longTermMemory.invalidateMemory({
        bankId: item.bankId,
        memoryId: item.id,
      });
      if (res.ok) {
        setInvalidatedKeys((prev) => ({ ...prev, [key]: true }));
        setConfirmKey(null);
        showToast(t("ltmInvalidatedToast"), "info");
      } else {
        setConfirmKey(null);
        showToast(res.error || t("ltmSyncFailed"), "error");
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
          setExpanded((prev) => !prev);
          setConfirmKey(null);
        }}
        className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <Brain className="h-3 w-3 shrink-0 text-[var(--status-accent)]" />
        <span className="truncate">{summaryParts.join(" · ")}</span>
        {expanded ? (
          <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
        )}
      </button>

      {expanded && (
        <div className="mt-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-xs">
          {attribution.bankIds.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
              <span>{t("ltmAttrSourcesLabel")}</span>
              {attribution.bankIds.map((bank) => (
                <span
                  key={bank}
                  className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-px font-mono text-[10px] text-[var(--text-secondary)]"
                >
                  {bank}
                </span>
              ))}
            </div>
          )}

          {attribution.mentalModelNames.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--text-secondary)]">
                <Sparkles className="h-3 w-3 text-[var(--status-accent)]" />
                <span>{t("ltmAttrMentalModelsLabel")}</span>
              </span>
              {attribution.mentalModelNames.map((name) => (
                <span
                  key={name}
                  className="rounded-md border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--status-accent)]"
                >
                  {name}
                </span>
              ))}
            </div>
          )}

          {attribution.items.length > 0 && (
            <div className="flex flex-col gap-1.5">
              {attribution.items.map((item) => {
                const key = `${item.bankId}:${item.id}`;
                const isInvalidated = Boolean(invalidatedKeys[key]);
                const isConfirming = confirmKey === key;
                const isBusy = invalidatingKey === key;
                return (
                  <div
                    key={key}
                    className={`rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 ${
                      isInvalidated ? "opacity-60" : ""
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                        {item.source && (
                          <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-px font-sans font-medium text-[var(--text-secondary)]">
                            {item.source === "project"
                              ? t("ltmAttrSourceProject")
                              : t("ltmAttrSourceBot")}
                          </span>
                        )}
                        <span>{item.type}</span>
                        {item.occurredStart && <span>· {item.occurredStart}</span>}
                        {typeof item.score === "number" && (
                          <span className="text-[var(--status-accent)]">
                            · {Math.round(item.score * 100)}%
                          </span>
                        )}
                      </div>

                      {isInvalidated ? (
                        <span className="shrink-0 rounded-full bg-[var(--bg-elevated)] px-2 py-px text-[10px] font-medium text-[var(--text-muted)]">
                          {t("ltmAttrInvalidatedBadge")}
                        </span>
                      ) : item.id && item.bankId ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          title={t("ltmInvalidateTitle")}
                          aria-label={
                            isConfirming ? t("ltmAttrConfirmInvalidate") : t("ltmInvalidateTitle")
                          }
                          onClick={() => void handleInvalidate(item, key)}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium transition-colors disabled:opacity-45 ${
                            isConfirming
                              ? "border border-[var(--status-danger)]/40 bg-[var(--status-danger-soft)] text-[var(--status-danger)]"
                              : "text-[var(--text-muted)] hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)]"
                          }`}
                        >
                          {isBusy ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Trash2 className="h-3 w-3" />
                          )}
                          <span>
                            {isConfirming ? t("ltmAttrConfirmInvalidate") : t("ltmAttrInvalidate")}
                          </span>
                        </button>
                      ) : null}
                    </div>
                    <div
                      className={`text-[11.5px] leading-relaxed ${
                        isInvalidated
                          ? "line-through text-[var(--text-muted)]"
                          : "text-[var(--text-primary)]"
                      }`}
                    >
                      {item.text}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
