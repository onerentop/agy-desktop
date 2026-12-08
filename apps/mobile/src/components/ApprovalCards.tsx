import {
  type PendingAskRequest,
  type PendingPermissionRequest,
  type PermissionMode,
  type PlanApproval,
  parseAskOptionLabel,
} from "@agy-desktop/shared";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  MessageCircleQuestion,
  PenLine,
  ShieldAlert,
  ShieldCheck,
  X,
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
    <div className="hairline-b mb-2 flex items-center justify-between gap-2 pb-2 text-[11.5px] text-[var(--text-secondary)]">
      <span className="truncate font-medium">会话：{sessionTitle || "未命名会话"}</span>
      {onJumpToSession ? (
        <button
          type="button"
          onClick={onJumpToSession}
          className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-semibold text-[var(--accent-brand)] transition active:opacity-80 enabled:active:scale-[0.96]"
        >
          <span>进入会话</span>
          <ArrowUpRight className="h-3 w-3" />
        </button>
      ) : null}
    </div>
  );
}

function deriveRiskLevel(toolKind: string): "high" | "medium" | "low" {
  const k = toolKind.toLowerCase();
  if (k === "execute" || k === "command" || k === "delete") return "high";
  if (k === "edit" || k === "write" || k === "move") return "medium";
  return "low";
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
  const risk = deriveRiskLevel(request.toolKind);
  const riskClass =
    risk === "high"
      ? "border-[var(--status-error-border)] bg-[var(--status-error-soft)] text-[var(--status-error-fg)]"
      : risk === "medium"
        ? "border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)]"
        : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]";
  const riskLabel = risk === "high" ? "高风险" : risk === "medium" ? "中风险" : "低风险";

  return (
    <div
      role="region"
      aria-live="polite"
      aria-label="权限审批"
      className="porcelain-card overflow-hidden rounded-[16px] border border-[var(--border-subtle)]"
    >
      {/* Header */}
      <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55 px-3.5 py-3">
        <SessionJumpHeader sessionTitle={sessionTitle} onJumpToSession={onJumpToSession} />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-warning-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--status-warning-fg)]">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              <span>需要权限确认</span>
            </span>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${riskClass}`}
            >
              {riskLabel}
            </span>
            <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
              {request.toolKind}
            </span>
          </div>
        </div>

        <div className="mt-2 text-[14px] font-bold leading-snug tracking-[-0.01em] text-[var(--text-primary)]">
          {request.toolTitle}
        </div>

        {request.reason ? (
          <p className="m-0 mt-1 text-[12px] leading-[1.55] text-[var(--text-secondary)]">
            {request.reason}
          </p>
        ) : null}
      </div>

      {/* Body */}
      {hasRawInput ? (
        <div className="px-3.5 py-2.5">
          <details className="group overflow-hidden rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
            <summary className="flex min-h-[34px] cursor-pointer list-none items-center justify-between px-3 py-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
              <span>查看工具入参</span>
              <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)] transition-transform duration-150 group-open:rotate-180" />
            </summary>
            <pre className="selectable-content hairline-t m-0 max-h-48 overflow-auto overscroll-contain bg-[var(--bg-code)] p-2.5 font-mono text-[11.5px] leading-[1.5] text-[var(--code-block-fg)]">
              {JSON.stringify(request.rawInput, null, 2).slice(0, 1800)}
            </pre>
          </details>
        </div>
      ) : null}

      {/* Footer */}
      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/45 px-3.5 py-2.5">
        <button
          type="button"
          disabled={submitting}
          onClick={() =>
            void handleDecision("deny", findOptionId(["reject_once", "reject_always"]))
          }
          className="inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1 rounded-[10px] border border-[var(--status-error-border)] bg-[var(--bg-surface)] px-3 text-[12px] font-semibold text-[var(--status-error-fg)] transition enabled:active:scale-[0.96] disabled:opacity-40"
        >
          <X className="h-3.5 w-3.5" />
          <span>拒绝</span>
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleDecision("allow_session", findOptionId(["allow_always"]))}
          className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-semibold text-[var(--text-primary)] transition enabled:active:scale-[0.96] disabled:opacity-40"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>本会话允许</span>
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleDecision("allow_once", findOptionId(["allow_once"]))}
          className="btn-cobalt inline-flex min-h-[36px] flex-1 items-center justify-center gap-1 rounded-[10px] px-3 text-[12px] font-semibold transition enabled:active:scale-[0.96] disabled:opacity-40"
        >
          <Check className="h-3.5 w-3.5" />
          <span>允许一次</span>
        </button>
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
    <div
      role="region"
      aria-live="polite"
      aria-label="计划审批"
      className="porcelain-card overflow-hidden rounded-[16px] border border-[var(--border-subtle)]"
    >
      {/* Header */}
      <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55 px-3.5 py-3">
        <SessionJumpHeader sessionTitle={sessionTitle} onJumpToSession={onJumpToSession} />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--status-success-fg)]">
              <ClipboardList className="h-3.5 w-3.5 shrink-0" />
              <span>执行计划待批准</span>
            </span>
            <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--text-primary)]">
              v{plan.version}
            </span>
          </div>
        </div>

        <div className="mt-2 text-[14px] font-bold leading-snug tracking-[-0.01em] text-[var(--text-primary)]">
          {plan.title}
        </div>
      </div>

      {/* Body */}
      <div className="px-3.5 py-2.5">
        <details
          open
          className="group overflow-hidden rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
        >
          <summary className="flex min-h-[34px] cursor-pointer list-none items-center justify-between px-3 py-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
            <span>展开 / 收起执行计划</span>
            <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)] transition-transform duration-150 group-open:rotate-180" />
          </summary>
          <div className="hairline-t max-h-60 overflow-y-auto overscroll-contain bg-[var(--bg-surface)] px-3 py-2.5">
            <MarkdownView text={plan.planMarkdown} className="text-[13.5px]" />
          </div>
        </details>
      </div>

      {/* Footer */}
      <div className="flex flex-col gap-2.5 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/45 px-3.5 py-2.5">
        <label className="flex items-center justify-between gap-2 text-[11.5px] font-medium text-[var(--text-secondary)]">
          <span className="shrink-0">批准后执行权限</span>
          <select
            aria-label="批准后执行权限"
            autoComplete="off"
            value={permissionMode}
            disabled={submitting}
            onChange={(e) => setPermissionMode(e.target.value as PermissionMode)}
            className="min-h-[40px] min-w-0 flex-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[16px] text-[var(--text-primary)] outline-none transition focus:border-[var(--accent-brand)] focus-visible:border-[var(--accent-brand)] focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]/30 disabled:opacity-40"
          >
            <option value="ask">Ask（逐次确认）</option>
            <option value="accept-edits">Accept Edits（推荐）</option>
            <option value="auto">Auto</option>
            <option value="full-access" disabled={!allowRemoteFullAccess}>
              Full Access{allowRemoteFullAccess ? "" : "（桌面策略保护）"}
            </option>
          </select>
        </label>

        <div className="flex gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleResolve("rejected")}
            className="min-h-[36px] flex-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-semibold text-[var(--text-secondary)] transition enabled:active:scale-[0.96] disabled:opacity-40"
          >
            拒绝计划
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleResolve("approved")}
            className="btn-cobalt inline-flex min-h-[36px] flex-1 items-center justify-center gap-1 rounded-[10px] px-3 text-[12px] font-semibold transition enabled:active:scale-[0.96] disabled:opacity-40"
          >
            <Check className="h-3.5 w-3.5" />
            <span>批准并执行</span>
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
  const [useCustom, setUseCustom] = useState(request.options.length === 0);
  const [customAnswer, setCustomAnswer] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submitAnswer = async (payload: RespondAskPayload) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onRespond(request.requestId, payload);
      showToast(
        payload.optionIds.length === 0 && !payload.customAnswer ? "已跳过提问" : "已提交回复",
        "success",
      );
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

  const trimmedCustom = customAnswer.trim();
  const canSubmit = request.multiSelect
    ? selectedIds.length > 0 || (useCustom && trimmedCustom.length > 0)
    : useCustom
      ? trimmedCustom.length > 0
      : false;

  const handleSubmit = () => {
    if (!canSubmit) return;
    if (request.multiSelect) {
      void submitAnswer({
        optionIds: selectedIds,
        customAnswer: useCustom && trimmedCustom ? trimmedCustom : undefined,
      });
    } else if (useCustom) {
      void submitAnswer({ optionIds: [], customAnswer: trimmedCustom });
    }
  };

  return (
    <div
      role="region"
      aria-live="polite"
      aria-label="智能体提问"
      className="porcelain-card overflow-hidden rounded-[16px] border border-[var(--border-subtle)]"
    >
      {/* Header */}
      <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/55 px-3.5 py-3">
        <SessionJumpHeader sessionTitle={sessionTitle} onJumpToSession={onJumpToSession} />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-brand-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-brand)]">
            <MessageCircleQuestion className="h-3.5 w-3.5 shrink-0" />
            <span>{request.multiSelect ? "需要你的选择（可多选）" : "需要你的选择"}</span>
          </span>
          {request.multiSelect ? (
            <span className="rounded-full border border-[var(--border-accent)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent-brand)]">
              可多选
            </span>
          ) : null}
        </div>

        <div className="mt-2 text-[14px] font-bold leading-snug tracking-[-0.01em] text-[var(--text-primary)]">
          {request.title || "智能体提问"}
        </div>

        {request.prompt && request.prompt !== request.title ? (
          <p className="selectable-content m-0 mt-1 whitespace-pre-wrap text-[12.5px] leading-[1.55] text-[var(--text-secondary)]">
            {request.prompt}
          </p>
        ) : null}
      </div>

      {/* Body */}
      <div className="flex flex-col gap-2 px-3.5 py-3">
        {request.options.map((opt, idx) => {
          const isSelected = selectedIds.includes(opt.optionId);
          const parsed = parseAskOptionLabel(opt.label);
          return (
            <button
              key={opt.optionId}
              type="button"
              disabled={submitting}
              onClick={() => handleOptionClick(opt.optionId)}
              className={`flex min-h-[42px] w-full items-center gap-2.5 rounded-[10px] border px-3 py-2 text-left transition enabled:active:scale-[0.96] disabled:opacity-40 ${
                isSelected
                  ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)] text-[var(--text-primary)]"
                  : parsed.recommended
                    ? "border-[var(--border-accent)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
              }`}
            >
              {request.multiSelect ? (
                <span
                  aria-hidden="true"
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border transition ${
                    isSelected
                      ? "border-[var(--accent-brand)] bg-[var(--accent-brand)] text-white"
                      : "border-[var(--border-strong)] bg-transparent"
                  }`}
                >
                  {isSelected ? <Check className="h-3 w-3 stroke-[2.5]" /> : null}
                </span>
              ) : (
                <span
                  aria-hidden="true"
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border font-mono text-[11px] font-semibold ${
                    parsed.recommended
                      ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                  }`}
                >
                  {idx < 9 ? idx + 1 : "•"}
                </span>
              )}

              <span className="flex min-w-0 flex-1 flex-col items-start">
                <span className="flex w-full flex-wrap items-center gap-1.5">
                  <span className="text-[13px] font-medium leading-snug text-[var(--text-primary)]">
                    {parsed.text}
                  </span>
                  {parsed.recommended ? (
                    <span className="shrink-0 rounded-full border border-[var(--status-success-border)] bg-[var(--status-success-soft)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[var(--status-success-fg)]">
                      推荐
                    </span>
                  ) : null}
                </span>
                {opt.description ? (
                  <span className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                    {opt.description}
                  </span>
                ) : null}
              </span>

              {!request.multiSelect ? (
                <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              ) : null}
            </button>
          );
        })}

        {/* Custom answer option */}
        <div
          className={`rounded-[10px] border px-3 py-2 transition ${
            useCustom
              ? "border-solid border-[var(--accent-brand)] bg-[var(--bg-subtle)]/75"
              : "border-dashed border-[var(--border-subtle)] bg-transparent"
          }`}
        >
          <button
            type="button"
            disabled={submitting}
            onClick={() => setUseCustom((v) => !v)}
            className="flex w-full items-center gap-2.5 text-left text-[13px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96]"
          >
            <PenLine className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
            <span className={useCustom ? "text-[var(--text-primary)]" : ""}>自定义回答…</span>
          </button>

          {useCustom ? (
            <input
              type="text"
              aria-label="自定义回复"
              autoComplete="off"
              disabled={submitting}
              value={customAnswer}
              onChange={(e) => setCustomAnswer(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Enter" && !e.shiftKey && canSubmit) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder="输入自定义回复…"
              className="mt-2 min-h-[42px] w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[16px] text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus-visible:border-[var(--accent-brand)] focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]/30 disabled:opacity-40"
            />
          ) : null}
        </div>
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]/45 px-3.5 py-2.5">
        <button
          type="button"
          disabled={submitting}
          onClick={() => void submitAnswer({ optionIds: [] })}
          className="min-h-[34px] rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96] disabled:opacity-40"
        >
          跳过 / 拒绝
        </button>

        {request.multiSelect || useCustom ? (
          <button
            type="button"
            disabled={submitting || !canSubmit}
            onClick={handleSubmit}
            className="btn-cobalt min-h-[34px] rounded-[10px] px-3.5 text-[12px] font-semibold transition enabled:active:scale-[0.96] disabled:opacity-40"
          >
            {request.multiSelect && request.options.length > 0
              ? `提交已选选项 (${selectedIds.length})`
              : "提交"}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Compact collapsible historical Plan pill anchored directly under the turn that produced it,
 * keeping mobile chat timeline clean while letting users inspect the full plan Markdown on tap.
 */
export function ResolvedPlanPill({ plan }: { plan: PlanApproval }) {
  const [expanded, setExpanded] = useState(false);

  const statusLabel =
    plan.status === "approved"
      ? "已批准"
      : plan.status === "rejected"
        ? "已拒绝"
        : plan.status === "pending"
          ? "待批准"
          : "已中断";
  const statusClass =
    plan.status === "approved"
      ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
      : plan.status === "rejected"
        ? "bg-[var(--status-error-soft)] text-[var(--status-error-fg)]"
        : plan.status === "pending"
          ? "bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
          : "bg-[var(--bg-subtle)] text-[var(--text-muted)]";

  const execLabel =
    plan.executionState === "completed"
      ? "执行完成"
      : plan.executionState === "running"
        ? "执行中"
        : plan.executionState === "queued"
          ? "排队中"
          : plan.executionState === "interrupted"
            ? "已中断"
            : null;

  return (
    <div className="overflow-hidden rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[12px]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition enabled:active:scale-[0.96]"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${
              expanded ? "rotate-0" : "-rotate-90"
            }`}
          />
          <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-primary)]">
            v{plan.version ?? 1}
          </span>
          <span className="truncate font-medium text-[var(--text-primary)]">
            Plan: {plan.title}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {execLabel ? (
            <span className="rounded-full bg-[var(--status-success-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--status-success-fg)]">
              {execLabel}
            </span>
          ) : null}
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusClass}`}>
            {statusLabel}
          </span>
        </div>
      </button>
      {expanded ? (
        <div className="hairline-t max-h-64 overflow-y-auto overscroll-contain bg-[var(--bg-subtle)]/40 px-3 py-2.5">
          {plan.artifactSha256 ? (
            <div className="mb-1.5 font-mono text-[10px] text-[var(--text-muted)]">
              校验 {plan.artifactSha256.slice(0, 10)}
            </div>
          ) : null}
          <MarkdownView text={plan.planMarkdown} className="text-[13px]" />
        </div>
      ) : null}
    </div>
  );
}
