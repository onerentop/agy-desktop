import type { Session } from "@agy-desktop/shared";
import {
  Archive,
  ArchiveRestore,
  Check,
  ClipboardCopy,
  FileText,
  GitBranch,
  GitFork,
  Link2,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useEscapeToClose } from "../hooks/useEscapeToClose.ts";
import { getMobileBridge } from "../services/nativeBridge.ts";
import { useMobileStore } from "../stores/mobileStore.ts";
import { showToast } from "./ToastHost.tsx";

interface SessionActionSheetProps {
  session: Session | null;
  isRunning?: boolean;
  onClose: () => void;
  onSelectSession?: (sessionId: string) => void;
  onForkCompleted?: (sessionId: string) => void;
}

function buildExportFilename(title: string): string {
  const safeName =
    title
      .replace(/[\\/:*?"<>|\r\n\t]+/g, "-")
      .replace(/\s+/g, "_")
      .replace(/^\.+/, "")
      .slice(0, 60) || "session";
  return `${safeName}.md`;
}

export function SessionActionSheet({
  session,
  isRunning = false,
  onClose,
  onSelectSession,
  onForkCompleted,
}: SessionActionSheetProps) {
  const capabilities = useMobileStore((s) => s.capabilities);
  const updateSession = useMobileStore((s) => s.updateSession);
  const deleteSession = useMobileStore((s) => s.deleteSession);
  const forkSession = useMobileStore((s) => s.forkSession);
  const fetchSessionMarkdown = useMobileStore((s) => s.fetchSessionMarkdown);

  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEscapeToClose(Boolean(session), onClose, !renaming);

  // biome-ignore lint/correctness/useExhaustiveDependencies: session?.id is an intentional trigger to reset the sheet state when switching sessions
  useEffect(() => {
    setRenaming(false);
    setConfirmDelete(false);
    setBusyAction(null);
    setTitleDraft(session?.title ?? "");
  }, [session?.id, session?.title]);

  useEffect(() => {
    if (renaming) {
      window.setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 40);
    }
  }, [renaming]);

  if (!session) return null;

  const canUpdate = capabilities.updateSession !== false;
  const canFork = capabilities.forkSession !== false;
  const canDelete = capabilities.deleteSession !== false;
  const isUnmergedWorktree = Boolean(
    session.worktreePath &&
      session.worktreeStatus !== "merged" &&
      session.worktreeStatus !== "cleaned",
  );

  const handleSaveRename = async () => {
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      showToast("会话标题不能为空", "warn");
      return;
    }
    if (trimmed === session.title) {
      setRenaming(false);
      return;
    }
    setBusyAction("rename");
    try {
      await updateSession(session.id, { title: trimmed });
      showToast("已重命名会话", "success");
      setRenaming(false);
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleTogglePin = async () => {
    setBusyAction("pin");
    try {
      const next = !session.pinned;
      await updateSession(session.id, { pinned: next });
      showToast(next ? "已置顶会话" : "已取消置顶", "success");
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleFork = async () => {
    if (isRunning) return;
    setBusyAction("fork");
    try {
      const forked = await forkSession(session.id);
      showToast("已创建会话分支", "success");
      onClose();
      if (onForkCompleted) {
        onForkCompleted(forked.id);
      } else {
        onSelectSession?.(forked.id);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyRef = async () => {
    const bridge = getMobileBridge();
    const ok = bridge.copyText ? await bridge.copyText(`@session:${session.id}`) : false;
    showToast(ok ? "已复制会话引用" : "复制失败，请检查剪贴板权限", ok ? "success" : "error");
    onClose();
  };

  const handleCopyContext = async () => {
    setBusyAction("copy");
    try {
      const { markdown } = await fetchSessionMarkdown(session.id);
      const bridge = getMobileBridge();
      const ok = bridge.copyText ? await bridge.copyText(markdown) : false;
      showToast(ok ? "已复制完整对话内容" : "复制失败，请检查剪贴板权限", ok ? "success" : "error");
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportMarkdown = async () => {
    setBusyAction("export");
    try {
      const { title, markdown } = await fetchSessionMarkdown(session.id);
      const filename = buildExportFilename(title);
      const bridge = getMobileBridge();
      if (!bridge.exportTextFile) {
        throw new Error("当前运行环境不支持文件导出，请使用「复制对话内容」");
      }
      const res = await bridge.exportTextFile({
        filename,
        content: markdown,
        mimeType: "text/markdown",
      });
      if (res.saved) {
        if (res.shared) {
          showToast(
            res.location ? `已分享并保存至 ${res.location}` : `已导出 ${res.filename}`,
            "success",
          );
        } else {
          showToast(
            res.location ? `已保存至 ${res.location}` : `已保存 ${res.filename}`,
            "success",
          );
        }
        onClose();
      } else if (res.cancelled) {
        showToast("已取消导出", "default");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleArchive = async () => {
    setBusyAction("archive");
    try {
      const next = !session.archived;
      await updateSession(session.id, { archived: next });
      showToast(next ? "已归档会话" : "已恢复会话", "success");
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusyAction("delete");
    try {
      await deleteSession(session.id);
      showToast("已删除会话", "success");
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyAction(null);
    }
  };

  const disabled = busyAction !== null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭会话操作面板"
        onClick={onClose}
        className="absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="会话操作"
        data-testid="session-action-sheet"
        className="safe-pb relative z-10 max-h-[82vh] w-full overflow-y-auto rounded-t-[24px] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 pb-4 pt-2.5 shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)]/40" />

        {/* Header or Inline Rename Input */}
        {renaming ? (
          <div className="mb-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[14px] font-bold text-[var(--text-primary)]">重命名会话</span>
              <button
                type="button"
                onClick={() => setRenaming(false)}
                className="rounded-lg px-2 py-1 text-[12px] text-[var(--text-muted)]"
              >
                取消
              </button>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={titleDraft}
                maxLength={120}
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleSaveRename();
                  } else if (e.key === "Escape") {
                    setRenaming(false);
                  }
                }}
                placeholder="输入新的会话名称…"
                className="h-10 min-w-0 flex-1 rounded-[12px] border border-[var(--border-accent)] bg-[var(--bg-canvas)] px-3 text-[14px] text-[var(--text-primary)] outline-none"
              />
              <button
                type="button"
                disabled={disabled}
                onClick={() => void handleSaveRename()}
                className="btn-cobalt inline-flex h-10 shrink-0 items-center gap-1 rounded-[12px] px-3.5 text-[13px] font-semibold disabled:opacity-50"
              >
                {busyAction === "rename" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                <span>保存</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="mb-3 flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
            <div className="min-w-0 flex-1">
              <h2 className="m-0 truncate text-[15px] font-bold text-[var(--text-primary)]">
                {session.title || "未命名会话"}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-medium uppercase">
                  {session.mode}
                </span>
                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-medium">
                  {session.permissionMode}
                </span>
                {session.pinned ? (
                  <span className="rounded bg-[var(--accent-brand-soft)] px-1.5 py-0.5 font-semibold text-[var(--accent-brand-text)]">
                    已置顶
                  </span>
                ) : null}
                {session.archived ? (
                  <span className="rounded bg-[var(--status-warning-soft)] px-1.5 py-0.5 font-semibold text-[var(--status-warning-fg)]">
                    已归档
                  </span>
                ) : null}
                {session.worktreeBranch ? (
                  <span className="inline-flex items-center gap-0.5 rounded bg-[var(--accent-brand-soft)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent-brand)]">
                    <GitBranch className="h-2.5 w-2.5" />
                    {session.worktreeBranch}
                  </span>
                ) : null}
              </div>
            </div>
            <button
              type="button"
              aria-label="关闭会话操作"
              onClick={onClose}
              className="porcelain-icon-btn inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Action List (aligned with Desktop Sidebar session menu) */}
        <div className="flex flex-col gap-1">
          <button
            type="button"
            disabled={disabled || !canUpdate}
            onClick={() => {
              setTitleDraft(session.title || "");
              setRenaming(true);
            }}
            className="flex min-h-[44px] w-full items-center gap-3 rounded-[13px] px-3 py-2 text-left text-[14px] font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)] disabled:opacity-55"
          >
            <Pencil className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
            <span className="flex-1">重命名</span>
          </button>

          <button
            type="button"
            disabled={disabled || !canUpdate}
            onClick={() => void handleTogglePin()}
            className="flex min-h-[44px] w-full items-center gap-3 rounded-[13px] px-3 py-2 text-left text-[14px] font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)] disabled:opacity-55"
          >
            {busyAction === "pin" ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent-brand)]" />
            ) : session.pinned ? (
              <PinOff className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
            ) : (
              <Pin className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
            )}
            <span className="flex-1">{session.pinned ? "取消置顶" : "置顶会话"}</span>
          </button>

          <button
            type="button"
            disabled={disabled || !canFork || isRunning}
            onClick={() => void handleFork()}
            className="flex min-h-[44px] w-full items-center gap-3 rounded-[13px] px-3 py-2 text-left text-[14px] font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)]"
          >
            <span
              className={`flex min-w-0 flex-1 items-center gap-3 ${
                disabled || !canFork || isRunning ? "opacity-55" : ""
              }`}
            >
              {busyAction === "fork" ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent-brand)]" />
              ) : (
                <GitFork className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
              )}
              <span className="flex-1">创建分支</span>
            </span>
            {isRunning ? (
              <span className="shrink-0 rounded-full border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--status-warning-fg)]">
                运行中不可用
              </span>
            ) : null}
          </button>

          <div className="my-1 h-px bg-[var(--border-hairline)]" />

          <button
            type="button"
            disabled={disabled}
            onClick={() => void handleCopyRef()}
            className="flex min-h-[44px] w-full items-center gap-3 rounded-[13px] px-3 py-2 text-left text-[14px] font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)] disabled:opacity-55"
          >
            <Link2 className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
            <span className="flex-1">复制会话引用</span>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">@session</span>
          </button>

          <button
            type="button"
            disabled={disabled}
            onClick={() => void handleCopyContext()}
            className="flex min-h-[44px] w-full items-center gap-3 rounded-[13px] px-3 py-2 text-left text-[14px] font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)] disabled:opacity-55"
          >
            {busyAction === "copy" ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--status-success)]" />
            ) : (
              <ClipboardCopy className="h-4 w-4 shrink-0 text-[var(--status-success)]" />
            )}
            <span className="flex-1">复制对话内容</span>
          </button>

          <button
            type="button"
            disabled={disabled}
            onClick={() => void handleExportMarkdown()}
            className="flex min-h-[44px] w-full items-center gap-3 rounded-[13px] px-3 py-2 text-left text-[14px] font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)] disabled:opacity-55"
          >
            {busyAction === "export" ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--text-secondary)]" />
            ) : (
              <FileText className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
            )}
            <span className="flex-1">导出 Markdown</span>
          </button>

          <div className="my-1 h-px bg-[var(--border-hairline)]" />

          <button
            type="button"
            disabled={disabled || !canUpdate}
            onClick={() => void handleToggleArchive()}
            className="flex min-h-[44px] w-full items-center gap-3 rounded-[13px] px-3 py-2 text-left text-[14px] font-medium text-[var(--text-primary)] transition active:bg-[var(--bg-active)] disabled:opacity-55"
          >
            {busyAction === "archive" ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--text-secondary)]" />
            ) : session.archived ? (
              <ArchiveRestore className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
            ) : (
              <Archive className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
            )}
            <span className="flex-1">{session.archived ? "恢复会话" : "归档会话"}</span>
          </button>

          <button
            type="button"
            disabled={disabled || !canDelete}
            onClick={() => void handleDelete()}
            className={`flex min-h-[44px] w-full items-center gap-3 rounded-[13px] px-3 py-2 text-left text-[14px] font-semibold transition active:scale-[0.99] disabled:opacity-55 ${
              confirmDelete
                ? "bg-[var(--status-error-soft)] text-[var(--status-error-fg)] ring-1 ring-[var(--status-error-border)]"
                : "text-[var(--status-error)] active:bg-[var(--status-error-soft)]"
            }`}
          >
            {busyAction === "delete" ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4 shrink-0" />
            )}
            <span className="flex-1">
              {confirmDelete
                ? isUnmergedWorktree
                  ? "再次点击确认删除（含隔离分支会话）"
                  : "再次点击确认删除会话"
                : "删除会话"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
