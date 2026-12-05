import { CheckCircle2, ChevronDown, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { parseDelegatedWakeupMessage } from "./delegationParser.ts";

export function DelegatedWakeupBar({ text }: { text: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const parsed = useMemo(() => parseDelegatedWakeupMessage(text), [text]);
  if (!parsed) return null;

  return (
    <div className="my-1 select-none">
      <div className="flex items-center gap-2">
        <div className="h-px flex-1 bg-[var(--border-subtle)]/70" />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex max-w-[85%] items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--status-success)]" />
          <span className="shrink-0 font-medium text-[var(--text-secondary)]">
            {t("subagentWakeupSummary", { count: parsed.count })}
          </span>
          {parsed.titles.length > 0 && (
            <span className="hidden max-w-[240px] truncate text-[10.5px] text-[var(--text-muted)] sm:inline">
              · {parsed.titles.join(" / ")}
            </span>
          )}
          {open ? (
            <ChevronDown className="h-3 w-3 shrink-0" />
          ) : (
            <ChevronRight className="h-3 w-3 shrink-0" />
          )}
        </button>
        <div className="h-px flex-1 bg-[var(--border-subtle)]/70" />
      </div>
      {open && (
        <pre className="selectable-content mt-1.5 max-h-60 w-full overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
          {parsed.rawText}
        </pre>
      )}
    </div>
  );
}
