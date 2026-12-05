import {
  AlignJustify,
  Columns2,
  GitBranch,
  GitCommit,
  GitPullRequest,
  History,
  MessageSquarePlus,
  RefreshCw,
  Send,
  Space,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { DiffViewMode } from "../diffReviewUtils.ts";
import type { ReviewPanelTab, ReviewSubMode } from "./reviewUtils.tsx";

export function IgnoreWhitespaceButton({
  active,
  onToggle,
  compact,
  isZh,
}: {
  active: boolean;
  onToggle: () => void;
  compact: boolean;
  isZh: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onToggle}
      title={isZh ? "忽略纯空白字符差异" : "Ignore whitespace-only changes"}
      className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-1 text-[10.5px] transition-colors ${
        active
          ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      }`}
    >
      <Space className="h-3 w-3 shrink-0" />
      {!compact && <span>{isZh ? "忽略空白" : "Ignore WS"}</span>}
    </button>
  );
}

export function DiffModeSwitch({
  viewMode,
  onChange,
  compact = false,
}: {
  viewMode: DiffViewMode;
  onChange: (mode: DiffViewMode) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const items: ReadonlyArray<{ mode: DiffViewMode; label: string; Icon: typeof AlignJustify }> = [
    { mode: "unified", label: t("diffViewUnified"), Icon: AlignJustify },
    { mode: "split", label: t("diffViewSplit"), Icon: Columns2 },
  ];
  return (
    <div className="inline-flex shrink-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
      {items.map(({ mode, label, Icon }) => (
        <button
          key={mode}
          type="button"
          title={label}
          onClick={() => onChange(mode)}
          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
            viewMode === mode
              ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Icon className="h-3 w-3" />
          {!compact && <span>{label}</span>}
        </button>
      ))}
    </div>
  );
}

export function ReviewPrimaryTabs({
  panelTab,
  onChangeTab,
}: {
  panelTab: ReviewPanelTab;
  onChangeTab: (tab: ReviewPanelTab) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5">
      <div className="inline-flex min-w-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
        {(
          [
            { id: "diff", label: t("gitTabDiff"), Icon: GitCommit },
            { id: "delivery", label: t("gitTabDelivery"), Icon: GitPullRequest },
            { id: "issues", label: "工单", Icon: GitBranch },
            { id: "history", label: t("gitTabHistory"), Icon: History },
          ] as const
        ).map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => onChangeTab(id)}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
              panelTab === id
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Icon className="h-3 w-3" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function ReviewSubToolbar({
  subMode,
  snapshotsCount,
  workingDiffsCount,
  ignoreWhitespace,
  diffViewMode,
  isWidePane,
  isZh,
  refreshing,
  onChangeSubMode,
  onToggleIgnoreWhitespace,
  onChangeDiffViewMode,
  onRefresh,
}: {
  subMode: ReviewSubMode;
  snapshotsCount: number;
  workingDiffsCount: number;
  ignoreWhitespace: boolean;
  diffViewMode: DiffViewMode;
  isWidePane: boolean;
  isZh: boolean;
  refreshing: boolean;
  onChangeSubMode: (mode: ReviewSubMode) => void;
  onToggleIgnoreWhitespace: () => void;
  onChangeDiffViewMode: (mode: DiffViewMode) => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-2">
      <div className="inline-flex min-w-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
        {(
          [
            { mode: "turns", label: t("turnHistory"), count: snapshotsCount },
            { mode: "working", label: t("workingTree"), count: workingDiffsCount },
          ] as const
        ).map(({ mode, label, count }) => (
          <button
            key={mode}
            type="button"
            onClick={() => onChangeSubMode(mode)}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
              subMode === mode
                ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <span className="truncate">{label}</span>
            <span className="font-mono text-[10px] opacity-75 tabular-nums">{count}</span>
          </button>
        ))}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <IgnoreWhitespaceButton
          active={ignoreWhitespace}
          onToggle={onToggleIgnoreWhitespace}
          compact={!isWidePane}
          isZh={isZh}
        />
        <DiffModeSwitch
          viewMode={diffViewMode}
          onChange={onChangeDiffViewMode}
          compact={!isWidePane}
        />
        <button
          type="button"
          onClick={onRefresh}
          title={t("refresh")}
          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
        </button>
      </div>
    </div>
  );
}

export function InlineCommentsBar({
  count,
  sessionId,
  onInsertToComposer,
  onSendToAgent,
  onClear,
}: {
  count: number;
  sessionId: string | null;
  onInsertToComposer: () => void;
  onSendToAgent: () => void;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  if (count === 0) return null;
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--accent-neutral)]/35 bg-[var(--ds-tile)] px-2.5 py-1.5 text-[11px]">
      <div className="flex min-w-0 items-center gap-1.5 text-[var(--text-primary)]">
        <MessageSquarePlus className="h-3.5 w-3.5 shrink-0 text-[var(--status-running)]" />
        <span className="truncate font-medium">{t("diffInlineQueueCount", { count })}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onInsertToComposer}
          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          {t("diffInsertToComposer")}
        </button>
        <button
          type="button"
          disabled={!sessionId}
          onClick={onSendToAgent}
          className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          <Send className="h-2.5 w-2.5" />
          <span>{t("diffSendReviewToAgent")}</span>
        </button>
        <button
          type="button"
          title={t("clear")}
          onClick={onClear}
          className="rounded-md p-0.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}

export function FloatingCommitDock({
  visible,
  commitMsg,
  onChangeCommitMsg,
  busy,
  subMode,
  workingDiffsCount,
  selectedWorkingCount,
  allChecked,
  onCommit,
}: {
  visible: boolean;
  commitMsg: string;
  onChangeCommitMsg: (value: string) => void;
  busy: boolean;
  subMode: ReviewSubMode;
  workingDiffsCount: number;
  selectedWorkingCount: number;
  allChecked: boolean;
  onCommit: () => void;
}) {
  const { t } = useTranslation();
  if (!visible) return null;
  return (
    <div className="shrink-0 px-2 pb-2 pt-1">
      <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)]/80 bg-[var(--bg-surface)] p-1.5 shadow-lg">
        <input
          type="text"
          value={commitMsg}
          onChange={(e) => onChangeCommitMsg(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") onCommit();
          }}
          placeholder={t("commitPlaceholder")}
          className="min-w-0 flex-1 bg-transparent px-2 py-1 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
        />
        <button
          type="button"
          disabled={
            busy ||
            !commitMsg.trim() ||
            (subMode === "working" && workingDiffsCount > 0 && selectedWorkingCount === 0)
          }
          onClick={onCommit}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          <GitCommit className="h-3.5 w-3.5" />
          <span>
            {subMode === "working" && !allChecked && selectedWorkingCount > 0
              ? t("commitSelectedBtn", { count: selectedWorkingCount })
              : t("commitBtn")}
          </span>
        </button>
      </div>
    </div>
  );
}
