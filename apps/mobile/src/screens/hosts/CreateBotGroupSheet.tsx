import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_PROFILE,
  type MemoryBotProfile,
  type PermissionMode,
  type Session,
} from "@agy-desktop/shared";
import { Bot, Check, FolderGit2, Loader2, ShieldCheck, Users, X } from "lucide-react";
import { type KeyboardEvent, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { showToast } from "../../components/ToastHost.tsx";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.ts";
import { useMobileStore } from "../../stores/mobileStore.ts";

export interface CreateBotGroupSheetProps {
  onClose: () => void;
  onCreated: (session: Session) => void;
}

const MIN_GROUP_BOTS = 2;
const MAX_GROUP_BOTS = 5;

export default function CreateBotGroupSheet({ onClose, onCreated }: CreateBotGroupSheetProps) {
  const longTermMemoryConfig = useMobileStore((s) => s.longTermMemoryConfig);
  const projects = useMobileStore((s) => s.projects);
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const createSession = useMobileStore((s) => s.createSession);

  const bots = useMemo<MemoryBotProfile[]>(() => {
    const cfg = longTermMemoryConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    const list = cfg.bots.length > 0 ? cfg.bots : [DEFAULT_MEMORY_BOT_PROFILE];
    return [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned));
  }, [longTermMemoryConfig]);

  const activeProjects = useMemo(() => projects.filter((p) => !p.archived), [projects]);

  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    bots.length >= 2 ? bots.slice(0, 2).map((b) => b.id) : [],
  );
  const [groupTitle, setGroupTitle] = useState("");
  const [projectId, setProjectId] = useState("");
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("ask");
  const [creating, setCreating] = useState(false);

  useEscapeToClose(true, onClose);

  const toggleBot = (botId: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(botId)) {
        return prev.filter((id) => id !== botId);
      }
      if (prev.length >= MAX_GROUP_BOTS) {
        showToast(`群聊最多选择 ${MAX_GROUP_BOTS} 位 Bot`, "warn");
        return prev;
      }
      return [...prev, botId];
    });
  };

  const defaultGroupTitle = useMemo(() => {
    const byId = new Map(bots.map((b) => [b.id, b.name]));
    const names = selectedIds.map((id) => byId.get(id)).filter((n): n is string => Boolean(n));
    if (names.length === 0) return "多 Bot 群聊";
    return `${names.slice(0, 3).join(" · ")}${names.length > 3 ? " 等" : ""}`;
  }, [bots, selectedIds]);

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
    }
  };

  const handleCreate = async () => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    if (selectedIds.length < MIN_GROUP_BOTS) {
      showToast(`请至少选择 ${MIN_GROUP_BOTS} 位 Bot`, "warn");
      return;
    }
    const primaryBotId = selectedIds[0];
    if (!primaryBotId) return;
    const primaryBot = bots.find((b) => b.id === primaryBotId) ?? null;
    const finalTitle = groupTitle.trim() || defaultGroupTitle;
    const boundProjectId = projectId.trim() || null;

    setCreating(true);
    try {
      const created = await createSession({
        projectId: boundProjectId,
        title: finalTitle,
        botId: primaryBotId,
        participantBotIds: selectedIds,
        permissionMode: boundProjectId ? permissionMode : "ask",
        backendId: primaryBot?.backendId ?? undefined,
        modelId: primaryBot?.modelId ?? undefined,
      });
      showToast(`已创建群聊「${created.title || finalTitle}」`, "success");
      onCreated(created);
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCreating(false);
    }
  };

  const canSubmit =
    !creating &&
    allowRemoteFullAccess &&
    selectedIds.length >= MIN_GROUP_BOTS &&
    selectedIds.length <= MAX_GROUP_BOTS;

  const sheet = (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭新建多 Bot 群聊面板"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="新建多 Bot 群聊室"
        className="relative z-10 flex max-h-[86dvh] w-full flex-col overflow-hidden rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[var(--border-subtle)]" />

        {/* Header */}
        <div className="hairline-b flex shrink-0 items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
              <Users className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-[15.5px] font-bold text-[var(--text-primary)]">
                新建多 Bot 群聊室
              </div>
              <div className="truncate text-[11.5px] text-[var(--text-muted)]">
                选择 {MIN_GROUP_BOTS}–{MAX_GROUP_BOTS} 位 Bot 协同讨论，支持 @点名 发言
              </div>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-3.5">
          <div>
            <label
              htmlFor="mobile-bot-group-title"
              className="mb-1.5 block text-[12px] font-medium text-[var(--text-secondary)]"
            >
              群聊名称（可选）
            </label>
            <input
              id="mobile-bot-group-title"
              type="text"
              value={groupTitle}
              onChange={(e) => setGroupTitle(e.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder={`留空默认：${defaultGroupTitle}`}
              className="w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] focus:bg-[var(--bg-surface)]"
            />
          </div>

          <div className="grid grid-cols-1 gap-3">
            <div>
              <label
                htmlFor="mobile-bot-group-project"
                className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]"
              >
                <FolderGit2 className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <span>绑定项目仓库（可选）</span>
              </label>
              <select
                id="mobile-bot-group-project"
                value={projectId}
                onChange={(e) => {
                  const next = e.target.value;
                  setProjectId(next);
                  if (!next) {
                    setPermissionMode("ask");
                  } else if (permissionMode === "ask") {
                    setPermissionMode("accept-edits");
                  }
                }}
                className="min-h-[44px] w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] focus:bg-[var(--bg-surface)]"
              >
                <option value="">不绑定（纯 Bot 讨论）</option>
                {activeProjects.map((proj) => (
                  <option key={proj.id} value={proj.id}>
                    {proj.name}
                  </option>
                ))}
              </select>
            </div>

            {projectId ? (
              <div>
                <label
                  htmlFor="mobile-bot-group-permission"
                  className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <span>项目执行权限</span>
                </label>
                <select
                  id="mobile-bot-group-permission"
                  value={permissionMode}
                  onChange={(e) => setPermissionMode(e.target.value as PermissionMode)}
                  className="min-h-[44px] w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] focus:bg-[var(--bg-surface)]"
                >
                  <option value="ask">审慎询问（只读/需确认）</option>
                  <option value="accept-edits">自动改文件（命令仍确认）</option>
                  <option value="auto">全自动免审批（持续修 Bug）</option>
                </select>
              </div>
            ) : null}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-[12px] font-medium text-[var(--text-secondary)]">
              <span>选择参会 Bot</span>
              <span className="font-mono tabular-nums text-[var(--accent-brand)]">
                已选 {selectedIds.length} / {MAX_GROUP_BOTS}
              </span>
            </div>

            {bots.length < MIN_GROUP_BOTS ? (
              <div className="rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-5 text-center text-[12.5px] text-[var(--text-muted)]">
                当前仅有 {bots.length} 位 Bot，请先创建至少 {MIN_GROUP_BOTS} 位 Bot 后再发起群聊。
              </div>
            ) : (
              <div className="space-y-2">
                {bots.map((bot) => {
                  const selectedIdx = selectedIds.indexOf(bot.id);
                  const selected = selectedIdx >= 0;
                  return (
                    <button
                      key={bot.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleBot(bot.id)}
                      className={`flex min-h-[52px] w-full items-center gap-3 rounded-[13px] border px-3 py-2.5 text-left transition-colors enabled:active:scale-[0.98] ${
                        selected
                          ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)]"
                          : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                      }`}
                    >
                      <span
                        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] ${
                          selected
                            ? "bg-[var(--accent-brand)] text-[var(--accent-brand-fg)]"
                            : "bg-[var(--bg-surface)] text-[var(--accent-brand)]"
                        }`}
                      >
                        {selected ? <Check className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                            {bot.name}
                          </span>
                          {selectedIdx === 0 ? (
                            <span className="shrink-0 rounded-full bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-brand-text)]">
                              主发言
                            </span>
                          ) : null}
                        </div>
                        {bot.description ? (
                          <div className="mt-0.5 truncate text-[11.5px] text-[var(--text-muted)]">
                            {bot.description}
                          </div>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="safe-pb hairline-t flex shrink-0 items-center justify-end gap-2 bg-[var(--bg-surface)] px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 items-center justify-center rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 text-[13px] font-medium text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96]"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => void handleCreate()}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[11px] bg-[var(--accent-brand)] px-4 text-[13px] font-semibold text-[var(--accent-brand-fg)] transition-opacity enabled:active:scale-[0.96] disabled:opacity-45"
          >
            {creating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Users className="h-4 w-4" />
            )}
            <span>{creating ? "创建中…" : "创建并进入群聊"}</span>
          </button>
        </div>
      </div>
    </div>
  );

  if (typeof document !== "undefined") {
    return createPortal(sheet, document.body);
  }
  return sheet;
}
