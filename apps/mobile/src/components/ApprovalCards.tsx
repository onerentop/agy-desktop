import type {
  PendingAskRequest,
  PendingPermissionRequest,
  PermissionMode,
  PlanApproval,
} from "@agy-desktop/shared";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ClipboardList,
  MessageCircleQuestion,
  ShieldAlert,
} from "lucide-react";
import { useState } from "react";
import type {
  ResolvePlanPayload,
  RespondAskPayload,
  RespondPermissionPayload,
} from "../types/mobile.ts";
import { MarkdownView } from "./MarkdownView.tsx";
import { showToast } from "./ToastHost.tsx";

interface SessionLinkProps {
  sessionTitle?: string;
  onJumpToSession?: () => void;
}

function SessionJumpHeader({ sessionTitle, onJumpToSession }: SessionLinkProps) {
  if (!sessionTitle && !onJumpToSession) return null;
  return (
    <div className="hairline-b flex items-center justify-between gap-2 pb-2 text-[11.5px] text-[var(--text-secondary)]">
      <span className="truncate font-medium">会话：{sessionTitle || "未命名会话"}</span>
      {onJumpToSession ? (
        <button
          type="button"
          onClick={onJumpToSession}
          className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 text-[11px] font-semibold text-[var(--accent-brand)] transition active:opacity-80"
        >
          <span>进入会话</span>
          <ArrowUpRight className="h-3 w-3" />
        </button>
      ) : null}
    </div>
  );
}

interface PermissionApprovalCardProps extends SessionLinkProps {
  request: PendingPermissionRequest;
  onRespond: (requestId: string, payload: RespondPermissionPayload) => Promise<void>;
}

export function PermissionApprovalCard({
  request,
  onRespond,
  sessionTitle,
  onJumpToSession,
}: PermissionApprovalCardProps) {
  const [submitting, setSubmitting] = useState(false);

  const findOptionId = (kinds: string[]): string | undefined => {
    const match = request.options.find((o) => kinds.includes(o.kind));
    return match?.optionId;
  };

  const handleDecision = async (
    decision: RespondPermissionPayload["decision"],
    optionId?: string,
  ) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onRespond(request.requestId, { decision, optionId });
      showToast(decision === "deny" ? "已拒绝权限请求" : "已批准权限请求", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
      setSubmitting(false);
    }
  };

  const hasRawInput = Boolean(request.rawInput && Object.keys(request.rawInput).length > 0);

  return (
    <div className="porcelain-card relative overflow-hidden rounded-[16px]">
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-[3.5px] bg-[var(--status-approval)]"
      />
      <div className="flex flex-col gap-2.5 py-3.5 pl-4 pr-3.5">
        <SessionJumpHeader sessionTitle={sessionTitle} onJumpToSession={onJumpToSession} />

        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-[13.5px] font-bold tracking-[-0.01em] text-[var(--text-primary)]">
            <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--status-approval)]" />
            <span className="truncate">权限审批：{request.toolTitle}</span>
          </div>
          <span className="shrink-0 rounded-full border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--status-warning-fg)]">
            {request.toolKind}
          </span>
        </div>

        {request.reason ? (
          <p className="m-0 text-[12.5px] leading-[1.55] text-[var(--text-secondary)]">
            {request.reason}
          </p>
        ) : null}

        {hasRawInput ? (
          <details className="group overflow-hidden rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
            <summary className="flex min-h-[34px] cursor-pointer list-none items-center justify-between px-3 py-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
              <span>查看工具入参</span>
              <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)] transition-transform duration-150 group-open:rotate-180" />
            </summary>
            <pre className="selectable-content hairline-t m-0 max-h-48 overflow-auto bg-[var(--bg-code)] p-2.5 font-mono text-[11.5px] leading-[1.5] text-[var(--code-block-fg)]">
              {JSON.stringify(request.rawInput, null, 2).slice(0, 1800)}
            </pre>
          </details>
        ) : null}

        <div className="flex flex-wrap gap-2 pt-0.5">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleDecision("allow_once", findOptionId(["allow_once"]))}
            className="btn-cobalt min-h-[38px] flex-1 rounded-[11px] px-3 text-[12.5px] font-semibold transition active:scale-[0.985] disabled:opacity-40"
          >
            允许一次
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleDecision("allow_session", findOptionId(["allow_always"]))}
            className="min-h-[38px] flex-1 rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 text-[12.5px] font-semibold text-[var(--text-primary)] transition active:opacity-85 disabled:opacity-40"
          >
            本会话允许
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() =>
              void handleDecision("deny", findOptionId(["reject_once", "reject_always"]))
            }
            className="min-h-[38px] shrink-0 rounded-[11px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3.5 text-[12.5px] font-semibold text-[var(--status-error-fg)] transition active:opacity-85 disabled:opacity-40"
          >
            拒绝
          </button>
        </div>
      </div>
    </div>
  );
}

interface PlanApprovalCardProps extends SessionLinkProps {
  plan: PlanApproval;
  allowRemoteFullAccess: boolean;
  onResolve: (approvalId: string, payload: ResolvePlanPayload) => Promise<unknown>;
}

export function PlanApprovalCard({
  plan,
  allowRemoteFullAccess,
  onResolve,
  sessionTitle,
  onJumpToSession,
}: PlanApprovalCardProps) {
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("accept-edits");
  const [submitting, setSubmitting] = useState(false);

  const handleResolve = async (decision: "approved" | "rejected") => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onResolve(plan.id, {
        decision,
        permissionMode: decision === "approved" ? permissionMode : undefined,
      });
      showToast(decision === "approved" ? "计划已批准，开始执行" : "已拒绝执行计划", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
      setSubmitting(false);
    }
  };

  return (
    <div className="porcelain-card relative overflow-hidden rounded-[16px]">
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-[3.5px] bg-[var(--status-success)]"
      />
      <div className="flex flex-col gap-2.5 py-3.5 pl-4 pr-3.5">
        <SessionJumpHeader sessionTitle={sessionTitle} onJumpToSession={onJumpToSession} />

        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-[13.5px] font-bold tracking-[-0.01em] text-[var(--text-primary)]">
            <ClipboardList className="h-4 w-4 shrink-0 text-[var(--status-success)]" />
            <span className="truncate">计划审批：{plan.title}</span>
          </div>
          <span className="shrink-0 rounded-full border border-[var(--status-success-border)] bg-[var(--status-success-soft)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--status-success-fg)]">
            v{plan.version}
          </span>
        </div>

        <details
          open
          className="group overflow-hidden rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
        >
          <summary className="flex min-h-[34px] cursor-pointer list-none items-center justify-between px-3 py-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
            <span>展开 / 收起执行计划</span>
            <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)] transition-transform duration-150 group-open:rotate-180" />
          </summary>
          <div className="hairline-t max-h-60 overflow-y-auto bg-[var(--bg-surface)] px-3 py-2.5">
            <MarkdownView text={plan.planMarkdown} className="text-[13.5px]" />
          </div>
        </details>

        <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--text-muted)]">
          <span>批准后执行权限</span>
          <select
            value={permissionMode}
            disabled={submitting}
            onChange={(e) => setPermissionMode(e.target.value as PermissionMode)}
            className="min-h-[38px] w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 text-[12.5px] text-[var(--text-primary)] outline-none transition focus:border-[var(--accent-brand)] disabled:opacity-40"
          >
            <option value="ask">Ask（逐次确认）</option>
            <option value="accept-edits">Accept Edits（推荐）</option>
            <option value="auto">Auto</option>
            <option value="full-access" disabled={!allowRemoteFullAccess}>
              Full Access{allowRemoteFullAccess ? "" : "（桌面策略保护）"}
            </option>
          </select>
        </label>

        <div className="flex gap-2 pt-0.5">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleResolve("approved")}
            className="btn-cobalt min-h-[38px] flex-1 rounded-[11px] px-3 text-[12.5px] font-semibold transition active:scale-[0.985] disabled:opacity-40"
          >
            批准并执行
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleResolve("rejected")}
            className="min-h-[38px] flex-1 rounded-[11px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-3 text-[12.5px] font-semibold text-[var(--status-error-fg)] transition active:opacity-85 disabled:opacity-40"
          >
            拒绝计划
          </button>
        </div>
      </div>
    </div>
  );
}

interface AskApprovalCardProps extends SessionLinkProps {
  request: PendingAskRequest;
  onRespond: (requestId: string, payload: RespondAskPayload) => Promise<void>;
}

export function AskApprovalCard({
  request,
  onRespond,
  sessionTitle,
  onJumpToSession,
}: AskApprovalCardProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [customAnswer, setCustomAnswer] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submitAnswer = async (payload: RespondAskPayload) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onRespond(request.requestId, payload);
      showToast("已提交回复", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
      setSubmitting(false);
    }
  };

  const handleOptionClick = (optionId: string) => {
    if (submitting) return;
    if (request.multiSelect) {
      setSelectedIds((prev) =>
        prev.includes(optionId) ? prev.filter((id) => id !== optionId) : [...prev, optionId],
      );
      return;
    }
    void submitAnswer({ optionIds: [optionId] });
  };

  const handleMultiSubmit = () => {
    if (selectedIds.length === 0) {
      showToast("请至少选择一个选项", "warn");
      return;
    }
    void submitAnswer({ optionIds: selectedIds });
  };

  const handleCustomSubmit = () => {
    const trimmed = customAnswer.trim();
    if (!trimmed) return;
    void submitAnswer({ optionIds: selectedIds, customAnswer: trimmed });
  };

  return (
    <div className="porcelain-card relative overflow-hidden rounded-[16px]">
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-[3.5px] bg-[var(--accent-brand)]"
      />
      <div className="flex flex-col gap-2.5 py-3.5 pl-4 pr-3.5">
        <SessionJumpHeader sessionTitle={sessionTitle} onJumpToSession={onJumpToSession} />

        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5 text-[13.5px] font-bold tracking-[-0.01em] text-[var(--text-primary)]">
            <MessageCircleQuestion className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
            <span className="truncate">{request.title || "智能体提问"}</span>
          </div>
          {request.multiSelect ? (
            <span className="shrink-0 rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent-brand)]">
              可多选
            </span>
          ) : null}
        </div>

        {request.prompt ? (
          <p className="selectable-content m-0 whitespace-pre-wrap text-[13px] leading-[1.55] text-[var(--text-primary)]">
            {request.prompt}
          </p>
        ) : null}

        {request.options.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {request.options.map((opt) => {
              const isSelected = selectedIds.includes(opt.optionId);
              return (
                <button
                  key={opt.optionId}
                  type="button"
                  disabled={submitting}
                  onClick={() => handleOptionClick(opt.optionId)}
                  className={`flex min-h-[38px] flex-1 basis-[44%] items-center justify-center gap-1.5 rounded-[11px] border px-3 py-1.5 text-[12.5px] transition active:opacity-85 disabled:opacity-40 ${
                    isSelected
                      ? "border-[var(--accent-brand)] bg-[var(--accent-brand)] font-semibold text-white"
                      : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-active)]"
                  }`}
                >
                  {request.multiSelect && isSelected ? <Check className="h-3.5 w-3.5" /> : null}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {request.multiSelect && request.options.length > 0 ? (
          <button
            type="button"
            disabled={submitting || selectedIds.length === 0}
            onClick={handleMultiSubmit}
            className="btn-cobalt min-h-[38px] w-full rounded-[11px] px-3 text-[12.5px] font-semibold transition active:scale-[0.985] disabled:opacity-40"
          >
            提交已选选项 ({selectedIds.length})
          </button>
        ) : null}

        <div className="flex gap-2">
          <input
            type="text"
            disabled={submitting}
            value={customAnswer}
            onChange={(e) => setCustomAnswer(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleCustomSubmit();
              }
            }}
            placeholder="输入自定义回复…"
            className="min-h-[38px] min-w-0 flex-1 rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 text-[12.5px] text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] disabled:opacity-40"
          />
          <button
            type="button"
            disabled={submitting || !customAnswer.trim()}
            onClick={handleCustomSubmit}
            className="btn-cobalt min-h-[38px] shrink-0 rounded-[11px] px-4 text-[12.5px] font-semibold transition active:scale-[0.985] disabled:opacity-40"
          >
            提交
          </button>
        </div>
      </div>
    </div>
  );
}
