import type { PermissionMode, SessionMode } from "@agy-desktop/shared";
import { ChevronDown, FolderGit2, Loader2, Lock, Plus, X } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { useMobileStore } from "../stores/mobileStore.ts";
import { showToast } from "./ToastHost.tsx";

interface NewSessionModalProps {
  open: boolean;
  initialProjectId?: string | null;
  onClose: () => void;
  onCreated: () => void;
}

const SESSION_MODES: Array<{ value: SessionMode; label: string }> = [
  { value: "agent", label: "Agent" },
  { value: "plan", label: "Plan" },
  { value: "goal", label: "Goal" },
];

const PERMISSION_MODES: Array<{ value: PermissionMode; label: string; desc: string }> = [
  { value: "ask", label: "Ask", desc: "关键操作需审批" },
  { value: "accept-edits", label: "Accept Edits", desc: "自动允许文件编辑" },
  { value: "auto", label: "Auto", desc: "智能自动放行" },
  { value: "full-access", label: "Full Access", desc: "完全放行权限" },
];

export function NewSessionModal({
  open,
  initialProjectId,
  onClose,
  onCreated,
}: NewSessionModalProps) {
  const projects = useMobileStore((s) => s.projects);
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const createSession = useMobileStore((s) => s.createSession);

  const [projectId, setProjectId] = useState<string>(initialProjectId ?? "");
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<SessionMode>("agent");
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("ask");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setProjectId(initialProjectId ?? "");
    }
  }, [open, initialProjectId]);

  if (!open) return null;

  const activeProjects = projects.filter((p) => !p.archived);
  const effectiveProjectId = activeProjects.some((p) => p.id === projectId) ? projectId : "";
  const effectivePermissionMode: PermissionMode =
    permissionMode === "full-access" && !allowRemoteFullAccess ? "ask" : permissionMode;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await createSession({
        projectId: effectiveProjectId || null,
        title: title.trim() || undefined,
        mode,
        permissionMode: effectivePermissionMode,
      });
      setTitle("");
      showToast("已创建新会话", "success");
      onCreated();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-session-title"
      className="animate-fade-in fixed inset-0 z-50 flex items-end justify-center bg-[var(--bg-scrim)] backdrop-blur-[3px] sm:items-center sm:p-4"
    >
      <button
        type="button"
        aria-label="关闭弹窗"
        onClick={onClose}
        className="fixed inset-0 cursor-default"
      />

      <form
        onSubmit={handleSubmit}
        className="safe-pb animate-sheet-up relative z-10 w-full max-w-md rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)] sm:rounded-[24px] sm:border"
      >
        <div className="flex justify-center pb-1 pt-2.5 sm:hidden" aria-hidden="true">
          <span className="h-1 w-9 rounded-full bg-[var(--border-strong)]" />
        </div>

        <div className="flex items-center justify-between px-4 pb-3 pt-2 sm:pt-4">
          <h2
            id="new-session-title"
            className="m-0 text-[16px] font-bold tracking-[-0.015em] text-[var(--text-primary)]"
          >
            新建远程会话
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="取消"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-4 pb-4">
          <label className="block space-y-1.5">
            <span className="block text-[12px] font-semibold text-[var(--text-secondary)]">
              所属项目
            </span>
            <div className="relative">
              <FolderGit2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--accent-brand)]" />
              <select
                value={effectiveProjectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="h-11 w-full appearance-none rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] pl-9 pr-9 text-[13.5px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)]"
              >
                <option value="">通用会话（无项目目录）</option>
                {activeProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            </div>
          </label>

          <label className="block space-y-1.5">
            <span className="block text-[12px] font-semibold text-[var(--text-secondary)]">
              会话标题（可选）
            </span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：排查线上支付回调"
              className="h-11 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 text-[13.5px] text-[var(--text-primary)] outline-none transition-colors placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)]"
            />
          </label>

          <div className="space-y-1.5">
            <span className="block text-[12px] font-semibold text-[var(--text-secondary)]">
              运行模式
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
              {SESSION_MODES.map((item) => {
                const selected = mode === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setMode(item.value)}
                    aria-pressed={selected}
                    className={`h-8 rounded-[9px] text-[12.5px] transition ${
                      selected
                        ? "bg-[var(--bg-surface)] font-bold text-[var(--accent-brand)] shadow-[var(--shadow-card)]"
                        : "font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-[12px] font-semibold text-[var(--text-secondary)]">
              权限模式
            </span>
            <div className="grid grid-cols-2 gap-2">
              {PERMISSION_MODES.map((item) => {
                const locked = item.value === "full-access" && !allowRemoteFullAccess;
                const selected = effectivePermissionMode === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    disabled={locked}
                    onClick={() => setPermissionMode(item.value)}
                    aria-pressed={selected}
                    className={`flex flex-col items-start gap-0.5 rounded-[12px] border px-3 py-2 text-left transition ${
                      locked
                        ? "cursor-not-allowed border-[var(--border-hairline)] bg-[var(--bg-subtle)] opacity-50"
                        : selected
                          ? "border-[var(--accent-brand)] bg-[var(--accent-brand-soft)]"
                          : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] hover:border-[var(--border-subtle)]"
                    }`}
                  >
                    <span
                      className={`flex w-full items-center justify-between gap-1 text-[12.5px] font-semibold ${
                        selected ? "text-[var(--accent-brand)]" : "text-[var(--text-primary)]"
                      }`}
                    >
                      <span>{item.label}</span>
                      {locked ? <Lock className="h-3 w-3 text-[var(--text-muted)]" /> : null}
                    </span>
                    <span className="text-[11px] leading-tight text-[var(--text-muted)]">
                      {locked ? "受桌面策略保护" : item.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-1">
            <button
              type="submit"
              disabled={submitting}
              className="btn-cobalt inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-[13px] px-4 text-[14px] font-semibold transition active:scale-[0.985] disabled:opacity-45"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4 stroke-[2.3]" />
              )}
              <span>创建会话</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
