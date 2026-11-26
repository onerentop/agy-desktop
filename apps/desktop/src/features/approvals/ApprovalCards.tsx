import type {
  PendingAskRequest,
  PendingPermissionRequest,
  PermissionMode,
  PlanApproval,
} from "@agy-desktop/shared";
import { Check, HelpCircle, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

export function PermissionCard({
  queue,
  onRespond,
}: {
  queue: PendingPermissionRequest[];
  onRespond: (
    requestId: string,
    decision: "allow_once" | "allow_session" | "deny",
    optionId?: string,
  ) => void;
}) {
  const { t } = useTranslation();
  const current = queue[0];
  if (!current) return null;

  const rawPreview = current.rawInput ? JSON.stringify(current.rawInput, null, 2) : null;

  return (
    <div className="my-3 rounded-xl border border-[var(--status-warning)]/40 bg-[var(--bg-surface)] p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
          <ShieldAlert className="h-4 w-4 text-[var(--status-warning)]" />
          <span>{t("approvalRequired")}</span>
          <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
            {current.toolKind}
          </span>
        </div>
        {queue.length > 1 && (
          <span className="rounded-full bg-[var(--status-warning)]/15 px-2 py-0.5 text-[11px] font-medium text-[var(--status-warning)]">
            1 / {queue.length} queued
          </span>
        )}
      </div>

      <p className="mt-2 text-[13px] font-medium text-[var(--text-primary)]">{current.toolTitle}</p>

      {rawPreview && (
        <pre className="selectable-content mt-2 max-h-40 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-2.5 font-mono text-[11.5px] text-[var(--text-secondary)]">
          {rawPreview}
        </pre>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onRespond(current.requestId, "allow_once")}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
        >
          <Check className="h-3.5 w-3.5" />
          <span>{t("allowOnce")}</span>
        </button>
        <button
          type="button"
          onClick={() => onRespond(current.requestId, "allow_session")}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-active)]"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>{t("allowSession")}</span>
        </button>
        <button
          type="button"
          onClick={() => onRespond(current.requestId, "deny")}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--status-error)]/30 px-3 py-1.5 text-xs font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
        >
          <X className="h-3.5 w-3.5" />
          <span>{t("deny")}</span>
        </button>
      </div>
    </div>
  );
}

export function AskToolCard({
  queue,
  onRespond,
}: {
  queue: PendingAskRequest[];
  onRespond: (requestId: string, optionIds: string[]) => void;
}) {
  const current = queue[0];
  const [selected, setSelected] = useState<string[]>([]);
  if (!current) return null;

  const toggle = (optionId: string) => {
    if (current.multiSelect) {
      setSelected((prev) =>
        prev.includes(optionId) ? prev.filter((id) => id !== optionId) : [...prev, optionId],
      );
    } else {
      onRespond(current.requestId, [optionId]);
      setSelected([]);
    }
  };

  return (
    <div className="my-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
          <HelpCircle className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>{current.title}</span>
        </div>
        {queue.length > 1 && (
          <span className="text-[11px] text-[var(--text-muted)]">1 / {queue.length}</span>
        )}
      </div>
      {current.prompt !== current.title && (
        <p className="selectable-content mt-2 text-[13px] text-[var(--text-secondary)]">
          {current.prompt}
        </p>
      )}

      <div className="mt-3 flex flex-col gap-1.5">
        {current.options.map((opt) => {
          const isPicked = selected.includes(opt.optionId);
          return (
            <button
              key={opt.optionId}
              type="button"
              onClick={() => toggle(opt.optionId)}
              className={`flex flex-col items-start rounded-lg border px-3 py-2 text-left text-[13px] transition-colors ${
                isPicked
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
              }`}
            >
              <span className="font-medium">{opt.label}</span>
              {opt.description && (
                <span className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {opt.description}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {current.multiSelect && (
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            disabled={selected.length === 0}
            onClick={() => {
              onRespond(current.requestId, selected);
              setSelected([]);
            }}
            className="rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
          >
            Submit Selection
          </button>
        </div>
      )}
    </div>
  );
}

export function PlanApprovalBar({
  approval,
  onResolve,
}: {
  approval: PlanApproval;
  onResolve: (
    approvalId: string,
    decision: "approved" | "rejected",
    permissionMode?: PermissionMode,
  ) => void;
}) {
  const { t } = useTranslation();
  const [execPerm, setExecPerm] = useState<PermissionMode>("ask");

  if (approval.status !== "pending") {
    return (
      <div className="my-2 flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs text-[var(--text-secondary)]">
        <span>
          Plan: <strong className="text-[var(--text-primary)]">{approval.title}</strong>
        </span>
        <span
          className={`rounded px-2 py-0.5 font-medium ${
            approval.status === "approved"
              ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
              : approval.status === "rejected"
                ? "bg-[var(--status-error)]/15 text-[var(--status-error)]"
                : "bg-[var(--status-warning)]/15 text-[var(--status-warning)]"
          }`}
        >
          {approval.status}
        </span>
      </div>
    );
  }

  return (
    <div className="my-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-medium text-[var(--text-primary)]">{t("planReady")}</div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <span>Execution mode:</span>
            <select
              value={execPerm}
              onChange={(e) => setExecPerm(e.target.value as PermissionMode)}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2 py-1 text-xs text-[var(--text-primary)] outline-none"
            >
              <option value="ask">Ask</option>
              <option value="accept-edits">Auto-accept edits</option>
              <option value="auto">Auto</option>
            </select>
          </label>
          <button
            type="button"
            onClick={() => onResolve(approval.id, "rejected")}
            className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {t("rejectPlan")}
          </button>
          <button
            type="button"
            onClick={() => onResolve(approval.id, "approved", execPerm)}
            className="rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
          >
            {t("approvePlan")}
          </button>
        </div>
      </div>
    </div>
  );
}
