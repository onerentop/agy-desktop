import {
  buildSelectableModelCatalog,
  type PermissionMode,
  type SessionMode,
  type WorktreeProbeResult,
} from "@agy-desktop/shared";
import { ChevronDown, Cpu, FolderGit2, GitBranch, Loader2, Lock, Plus, X } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useEscapeToClose } from "../hooks/useEscapeToClose.ts";
import { useMobileStore } from "../stores/mobileStore.ts";
import { showToast } from "./ToastHost.tsx";

interface NewSessionModalProps {
  open: boolean;
  initialProjectId?: string | null;
  initialWorktreeProbe?: WorktreeProbeResult | null;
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
  initialWorktreeProbe = null,
  onClose,
  onCreated,
}: NewSessionModalProps) {
  const projects = useMobileStore((s) => s.projects);
  const models = useMobileStore((s) => s.models);
  const defaultModelId = useMobileStore((s) => s.defaultModelId);
  const orchestratorSettings = useMobileStore((s) => s.orchestratorSettings);
  const cliModelLabels = useMobileStore((s) => s.cliModelLabels);
  const supportsCustomOrchestrator = useMobileStore((s) =>
    Boolean(s.capabilities.orchestratorSettings || s.orchestratorSettings !== null),
  );
  const canWorktree = useMobileStore((s) => Boolean(s.capabilities.worktree));
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const createSession = useMobileStore((s) => s.createSession);
  const probeProjectWorktree = useMobileStore((s) => s.probeProjectWorktree);

  const [projectId, setProjectId] = useState<string>(initialProjectId ?? "");
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<SessionMode>("agent");
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("ask");
  const [modelId, setModelId] = useState<string>(defaultModelId ?? "");
  const [worktreeProbe, setWorktreeProbe] = useState<WorktreeProbeResult | null>(
    initialWorktreeProbe,
  );
  const [probingWorktree, setProbingWorktree] = useState(false);
  const [useWorktree, setUseWorktree] = useState(false);
  const [worktreeBranch, setWorktreeBranch] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setProjectId(initialProjectId ?? "");
      setModelId(defaultModelId ?? "");
      setUseWorktree(false);
      setWorktreeBranch("");
      setWorktreeProbe(initialWorktreeProbe);
    }
  }, [open, initialProjectId, defaultModelId, initialWorktreeProbe]);

  const activeProjects = projects.filter((p) => !p.archived);
  const effectiveProjectId = activeProjects.some((p) => p.id === projectId) ? projectId : "";
  const selectableModels = useMemo(
    () =>
      supportsCustomOrchestrator
        ? buildSelectableModelCatalog(models, orchestratorSettings, null, cliModelLabels)
        : models,
    [supportsCustomOrchestrator, models, orchestratorSettings, cliModelLabels],
  );

  useEffect(() => {
    if (!open || !effectiveProjectId || !canWorktree) {
      if (!effectiveProjectId) {
        setWorktreeProbe(null);
        setUseWorktree(false);
      }
      return;
    }
    let cancelled = false;
    setProbingWorktree(true);
    void probeProjectWorktree(effectiveProjectId)
      .then((probe) => {
        if (cancelled) return;
        setWorktreeProbe(probe);
        if (!probe.isGitRepo || !probe.canCreate) {
          setUseWorktree(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setWorktreeProbe(null);
          setUseWorktree(false);
        }
      })
      .finally(() => {
        if (!cancelled) setProbingWorktree(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, effectiveProjectId, canWorktree, probeProjectWorktree]);

  useEscapeToClose(open, onClose);
  if (!open) return null;

  const effectivePermissionMode: PermissionMode =
    permissionMode === "full-access" && !allowRemoteFullAccess ? "ask" : permissionMode;
  const effectiveModelId = modelId || defaultModelId || "";
  const canEnableWorktree = Boolean(
    canWorktree && effectiveProjectId && worktreeProbe?.isGitRepo && worktreeProbe.canCreate,
  );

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
        modelId: effectiveModelId || null,
        ...(useWorktree && canEnableWorktree
          ? {
              worktree: true,
              ...(worktreeBranch.trim() ? { worktreeBranch: worktreeBranch.trim() } : {}),
            }
          : {}),
      });
      setTitle("");
      setUseWorktree(false);
      setWorktreeBranch("");
      showToast(
        useWorktree && canEnableWorktree ? "已创建 Worktree 隔离会话" : "已创建新会话",
        "success",
      );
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
        className="absolute inset-0 z-0 cursor-default"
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
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] enabled:active:scale-[0.96]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[78vh] space-y-4 overflow-y-auto overscroll-contain px-4 pb-4">
          <label className="block space-y-1.5">
            <span className="block text-[12px] font-semibold text-[var(--text-secondary)]">
              所属项目
            </span>
            <div className="relative">
              <FolderGit2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--accent-brand)]" />
              <select
                value={effectiveProjectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="h-11 w-full appearance-none rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] pl-9 pr-9 text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus-visible:border-[var(--accent-brand)] focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]/30"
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

          {/* Git Worktree Isolation Toggle (#7) */}
          {canWorktree && effectiveProjectId && (probingWorktree || worktreeProbe?.isGitRepo) ? (
            <div
              data-testid="new-session-worktree-section"
              className="space-y-2 rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <GitBranch className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                      Git Worktree 隔离分支
                    </div>
                    <div className="truncate text-[11px] text-[var(--text-muted)]">
                      {probingWorktree
                        ? "正在检测 Git 仓库状态…"
                        : worktreeProbe?.canCreate
                          ? `基于 ${worktreeProbe.currentBranch || "当前分支"} 创建独立工作树`
                          : worktreeProbe?.reason || "当前仓库暂不可创建 Worktree"}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={useWorktree}
                  aria-label="启用 Git Worktree 隔离分支"
                  disabled={!canEnableWorktree || probingWorktree}
                  onClick={() => setUseWorktree((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition enabled:active:scale-[0.96] disabled:opacity-40 ${
                    useWorktree ? "bg-[var(--accent-brand)]" : "bg-[var(--bg-active)]"
                  }`}
                >
                  <span
                    className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
                      useWorktree ? "translate-x-[22px]" : "translate-x-[3px]"
                    }`}
                  />
                </button>
              </div>

              {useWorktree && canEnableWorktree ? (
                <input
                  type="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={worktreeBranch}
                  onChange={(e) => setWorktreeBranch(e.target.value)}
                  placeholder={`基础分支名（可选，默认 ${worktreeProbe?.currentBranch || "当前分支"}）`}
                  aria-label="Worktree 基础分支名"
                  className="h-10 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 font-mono text-[16px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus-visible:border-[var(--accent-brand)] focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]/30"
                />
              ) : null}
            </div>
          ) : null}

          <label className="block space-y-1.5">
            <span className="block text-[12px] font-semibold text-[var(--text-secondary)]">
              会话标题（可选）
            </span>
            <input
              type="text"
              autoComplete="off"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：排查线上支付回调"
              className="h-11 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 text-[16px] text-[var(--text-primary)] outline-none transition-colors placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus-visible:border-[var(--accent-brand)] focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]/30"
            />
          </label>

          {/* Initial Model Selector (#7) */}
          {models.length > 0 ? (
            <label className="block space-y-1.5">
              <span className="block text-[12px] font-semibold text-[var(--text-secondary)]">
                初始模型
              </span>
              <div className="relative">
                <Cpu className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                <select
                  aria-label="初始模型"
                  value={effectiveModelId}
                  onChange={(e) => setModelId(e.target.value)}
                  className="h-11 w-full appearance-none rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] pl-9 pr-9 text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus-visible:border-[var(--accent-brand)] focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]/30"
                >
                  <option value="">跟随桌面默认模型</option>
                  {selectableModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
              </div>
            </label>
          ) : null}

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
                    className={`h-8 rounded-[9px] text-[12.5px] transition enabled:active:scale-[0.96] ${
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
                    className={`flex flex-col items-start gap-0.5 rounded-[12px] border px-3 py-2 text-left transition enabled:active:scale-[0.96] ${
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
              className="btn-cobalt inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-[13px] px-4 text-[14px] font-semibold transition enabled:active:scale-[0.96] disabled:opacity-45"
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
