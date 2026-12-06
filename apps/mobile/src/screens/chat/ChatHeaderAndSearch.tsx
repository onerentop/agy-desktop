import type { SessionTodo } from "@agy-desktop/shared";
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FolderCode,
  FolderGit2,
  GitBranch,
  Loader2,
  Network,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { ComputerUseBanner } from "../../components/ComputerUseBanner.tsx";
import { showToast } from "../../components/ToastHost.tsx";
import { TodoProgressStrip } from "../../components/TodoListSheet.tsx";
import type { buildSessionFamilyTree } from "../../utils/topologyLayout.ts";

type SessionFamilyTree = NonNullable<ReturnType<typeof buildSessionFamilyTree>>;

export function ChatHeaderAndSearch({
  activeSessionId,
  otherSessionApprovalIds,
  sessionFamily,
  transcriptTodos,
  hasBlocks,
  activeProjectName,
  worktreeBranch,
  hasWorkspaceToolsCap,
  searchOpen,
  searchQuery,
  normalizedSearch,
  matchedBlockIdsLength,
  safeSearchIndex,
  onJumpToSession,
  onOpenApprovalsTab,
  onOpenTopologySheet,
  onOpenTodoSheet,
  onOpenWorkspaceTools,
  onDistillSkill,
  distillingSkill,
  onOpenSearch,
  onCloseSearch,
  onChangeSearchQuery,
  onPrevSearchMatch,
  onNextSearchMatch,
}: {
  activeSessionId: string | null;
  otherSessionApprovalIds: string[];
  sessionFamily: SessionFamilyTree | null;
  transcriptTodos: SessionTodo[];
  hasBlocks: boolean;
  activeProjectName: string | null;
  worktreeBranch: string | null | undefined;
  hasWorkspaceToolsCap: boolean;
  searchOpen: boolean;
  searchQuery: string;
  normalizedSearch: string;
  matchedBlockIdsLength: number;
  safeSearchIndex: number;
  onJumpToSession: (sessionId: string) => void;
  onOpenApprovalsTab: () => void;
  onOpenTopologySheet: () => void;
  onOpenTodoSheet: () => void;
  onOpenWorkspaceTools?: (tab?: "files" | "bg" | "preview") => void;
  onDistillSkill?: () => void;
  distillingSkill?: boolean;
  onOpenSearch: () => void;
  onCloseSearch: () => void;
  onChangeSearchQuery: (q: string) => void;
  onPrevSearchMatch: () => void;
  onNextSearchMatch: () => void;
}) {
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  return (
    <>
      {/* Cross-session Pending Approval Banner */}
      {otherSessionApprovalIds.length > 0 ? (
        <button
          type="button"
          onClick={() => {
            const firstTarget = otherSessionApprovalIds[0];
            if (otherSessionApprovalIds.length === 1 && firstTarget) {
              onJumpToSession(firstTarget);
            } else {
              onOpenApprovalsTab();
            }
          }}
          className="hairline-b flex min-h-[38px] shrink-0 items-center justify-between gap-2 bg-[var(--status-warning-soft)] px-3.5 py-1.5 text-left text-[12px] text-[var(--status-warning-fg)] transition active:opacity-80"
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>其他会话有 {otherSessionApprovalIds.length} 项待审批</span>
          </span>
          <span className="shrink-0 font-semibold">前往处理 →</span>
        </button>
      ) : null}

      {/* Session Multi-Agent Topology Strip (appears when current session has parent/child tree) */}
      {sessionFamily ? (
        <div
          data-testid="chat-topology-banner"
          className="hairline-b flex min-h-[38px] shrink-0 items-center justify-between gap-2 bg-[var(--bg-surface)]/92 px-3 py-1.5 text-[11.5px]"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {sessionFamily.isViewingChild ? (
              <button
                type="button"
                onClick={() => onJumpToSession(sessionFamily.rootSessionId)}
                className="inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)] transition enabled:active:scale-[0.96]"
              >
                <ArrowLeft className="h-3 w-3" />
                <span>主会话</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={onOpenTopologySheet}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              <Network className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
              <span className="truncate font-semibold text-[var(--text-primary)]">
                会话拓扑 · {sessionFamily.totalNodes} 节点
              </span>
              {sessionFamily.runningNodes > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent-brand-soft)] px-1.5 py-px text-[10px] font-semibold text-[var(--accent-brand-text)]">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-brand)]" />
                  {sessionFamily.runningNodes} 运行中
                </span>
              ) : null}
              {sessionFamily.pendingApprovalNodes > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[var(--status-warning-soft)] px-1.5 py-px text-[10px] font-semibold text-[var(--status-warning-fg)]">
                  <AlertTriangle className="h-2.5 w-2.5" />
                  {sessionFamily.pendingApprovalNodes}
                </span>
              ) : null}
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenTopologySheet}
            className="inline-flex min-h-[28px] shrink-0 items-center gap-0.5 rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-brand-text)] transition enabled:active:scale-[0.96]"
          >
            <span>拓扑图</span>
            <ChevronRight className="h-3 w-3" />
          </button>
        </div>
      ) : null}

      {/* Todo Progress Strip (#4) */}
      <TodoProgressStrip todos={transcriptTodos} onOpenSheet={onOpenTodoSheet} />

      {/* Compact In-Session Search & Workspace Tools Bar (#8) */}
      {activeSessionId &&
      (searchOpen || hasBlocks || onOpenWorkspaceTools || hasWorkspaceToolsCap) ? (
        searchOpen ? (
          <div
            data-testid="chat-search-bar"
            className="hairline-b flex min-h-[44px] shrink-0 items-center gap-1.5 bg-[var(--bg-surface)] px-3 py-1.5"
          >
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              ref={searchInputRef}
              type="search"
              autoComplete="off"
              enterKeyHint="search"
              value={searchQuery}
              onChange={(e) => onChangeSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Escape") {
                  e.preventDefault();
                  onCloseSearch();
                } else if (e.key === "Enter" && matchedBlockIdsLength > 0) {
                  e.preventDefault();
                  if (e.shiftKey) {
                    onPrevSearchMatch();
                  } else {
                    onNextSearchMatch();
                  }
                }
              }}
              placeholder="搜索当前对话消息…"
              aria-label="搜索当前对话"
              className="min-w-0 flex-1 rounded-[8px] bg-transparent px-1 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]/40"
            />
            {normalizedSearch ? (
              <span className="shrink-0 font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums">
                {matchedBlockIdsLength > 0
                  ? `${safeSearchIndex + 1}/${matchedBlockIdsLength}`
                  : "0/0"}
              </span>
            ) : null}
            <button
              type="button"
              disabled={matchedBlockIdsLength === 0}
              aria-label="上一条匹配"
              onClick={onPrevSearchMatch}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] disabled:opacity-35"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={matchedBlockIdsLength === 0}
              aria-label="下一条匹配"
              onClick={onNextSearchMatch}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] disabled:opacity-35"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="关闭搜索"
              onClick={onCloseSearch}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="hairline-b flex min-h-[34px] shrink-0 items-center justify-between gap-2 bg-[var(--bg-surface)]/75 px-3 py-1">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              {activeProjectName ? (
                <span className="inline-flex min-w-0 items-center gap-1 truncate font-medium text-[var(--text-secondary)]">
                  <FolderGit2 className="h-3 w-3 shrink-0 opacity-75" />
                  <span className="truncate">{activeProjectName}</span>
                </span>
              ) : null}
              {worktreeBranch ? (
                <span className="inline-flex max-w-[110px] shrink-0 items-center gap-0.5 rounded bg-[var(--accent-brand-soft)] px-1.5 py-px font-mono text-[10px] font-medium text-[var(--accent-brand)]">
                  <GitBranch className="h-2.5 w-2.5 shrink-0" />
                  <span className="truncate">{worktreeBranch}</span>
                </span>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {hasBlocks && onDistillSkill ? (
                <button
                  type="button"
                  disabled={distillingSkill}
                  onClick={onDistillSkill}
                  aria-label="沉淀为 Skill"
                  className="inline-flex min-h-[28px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96] disabled:opacity-50"
                >
                  {distillingSkill ? (
                    <Loader2 className="h-3 w-3 animate-spin text-[var(--accent-brand)]" />
                  ) : (
                    <Sparkles className="h-3 w-3 text-[var(--accent-brand)]" />
                  )}
                  <span>{distillingSkill ? "沉淀中" : "沉淀 Skill"}</span>
                </button>
              ) : null}
              {hasBlocks ? (
                <button
                  type="button"
                  onClick={onOpenSearch}
                  aria-label="搜索当前对话"
                  className="inline-flex min-h-[28px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96]"
                >
                  <Search className="h-3 w-3 text-[var(--text-muted)]" />
                  <span>搜索对话</span>
                </button>
              ) : null}
              {onOpenWorkspaceTools || hasWorkspaceToolsCap ? (
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenWorkspaceTools) {
                      onOpenWorkspaceTools("files");
                    } else {
                      showToast("工作区工具面板即将开放", "default");
                    }
                  }}
                  aria-label="打开工作区工具"
                  className="inline-flex min-h-[28px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96]"
                >
                  <FolderCode className="h-3 w-3 text-[var(--accent-brand)]" />
                  <span>工作区工具</span>
                </button>
              ) : null}
            </div>
          </div>
        )
      ) : null}

      {/* Computer Use Active Lease / Grant Prompt Banner */}
      <ComputerUseBanner sessionId={activeSessionId} className="shrink-0 px-3 pt-2" />
    </>
  );
}
