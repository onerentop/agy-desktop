import {
  AtSign,
  Check,
  FileCode2,
  Loader2,
  Minimize2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useEscapeToClose } from "../hooks/useEscapeToClose.ts";
import { useMobileStore } from "../stores/mobileStore.ts";
import type { MobileSnippetItem, RemoteSkillSummary } from "../types/mobile.ts";
import { showToast } from "./ToastHost.tsx";

export interface ComposerAssistTrigger {
  kind: "file" | "slash";
  query: string;
  start: number;
  end: number;
}

export function detectComposerTrigger(
  text: string,
  cursorPos: number,
): ComposerAssistTrigger | null {
  const safeCursor = Math.max(0, Math.min(cursorPos, text.length));
  const before = text.slice(0, safeCursor);

  const slashMatch = /^\/([^\s]*)$/.exec(before);
  if (slashMatch) {
    return {
      kind: "slash",
      query: slashMatch[1] ?? "",
      start: 0,
      end: safeCursor,
    };
  }

  const atMatch = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (atMatch) {
    const query = atMatch[1] ?? "";
    const start = safeCursor - query.length - 1;
    return {
      kind: "file",
      query,
      start,
      end: safeCursor,
    };
  }

  return null;
}

interface ComposerAssistOverlayProps {
  trigger: ComposerAssistTrigger | null;
  sessionId: string | null;
  isRunning: boolean;
  onClose: () => void;
  onSelectFile: (relPath: string) => void;
  onSelectSkill: (skill: RemoteSkillSummary) => void;
  onRunCompact: () => void;
}

export function ComposerAssistOverlay({
  trigger,
  sessionId,
  isRunning,
  onClose,
  onSelectFile,
  onSelectSkill,
  onRunCompact,
}: ComposerAssistOverlayProps) {
  const canContextPicker = useMobileStore((s) => Boolean(s.capabilities.contextPicker));
  const canCompact = useMobileStore((s) => Boolean(s.capabilities.compact));
  const searchSessionFiles = useMobileStore((s) => s.searchSessionFiles);
  const listSessionSkills = useMobileStore((s) => s.listSessionSkills);

  const [fileLoading, setFileLoading] = useState(false);
  const [fileProjectPath, setFileProjectPath] = useState<string | null | undefined>(undefined);
  const [fileResults, setFileResults] = useState<string[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);

  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skills, setSkills] = useState<RemoteSkillSummary[]>([]);
  const [skillsError, setSkillsError] = useState<string | null>(null);

  // Depend on primitive trigger fields (not the `trigger` object) so the debounce is not reset by identity-only changes
  const triggerKind = trigger?.kind;
  const triggerQuery = trigger?.query;

  // 250ms debounced @file search
  useEffect(() => {
    if (triggerKind !== "file" || !sessionId || !canContextPicker) {
      return;
    }
    let cancelled = false;
    setFileLoading(true);
    setFileError(null);
    const timer = setTimeout(() => {
      void searchSessionFiles(triggerQuery ?? "", 20, sessionId)
        .then((res) => {
          if (cancelled) return;
          setFileProjectPath(res.projectPath);
          setFileResults(res.files);
          setFileLoading(false);
        })
        .catch((err) => {
          if (cancelled) return;
          setFileError(err instanceof Error ? err.message : String(err));
          setFileLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [triggerKind, triggerQuery, sessionId, canContextPicker, searchSessionFiles]);

  // Load enabled skills when slash menu opens
  useEffect(() => {
    if (triggerKind !== "slash" || !sessionId || !canContextPicker) {
      return;
    }
    let cancelled = false;
    setSkillsLoading(true);
    setSkillsError(null);
    void listSessionSkills(sessionId)
      .then((list) => {
        if (cancelled) return;
        setSkills(list);
        setSkillsLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setSkillsError(err instanceof Error ? err.message : String(err));
        setSkillsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [triggerKind, sessionId, canContextPicker, listSessionSkills]);

  const filteredSkills = useMemo(() => {
    if (!trigger || trigger.kind !== "slash") return [];
    const q = trigger.query.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.slug ?? "").toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q),
    );
  }, [trigger, skills]);

  if (!trigger || !sessionId) return null;

  const slashQuery = trigger.kind === "slash" ? trigger.query.trim().toLowerCase() : "";
  const showCompactCmd =
    trigger.kind === "slash" &&
    (!slashQuery || "compact".includes(slashQuery) || "压缩".includes(slashQuery));

  return (
    <div
      data-testid="composer-assist-overlay"
      className="porcelain-card mx-auto mb-2 w-full max-w-2xl overflow-hidden rounded-[16px]"
    >
      <div className="hairline-b flex items-center justify-between gap-2 px-3 py-2 text-[11px] font-semibold text-[var(--text-secondary)]">
        <span className="inline-flex items-center gap-1.5">
          {trigger.kind === "file" ? (
            <>
              <AtSign className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
              <span>引用项目文件</span>
              {trigger.query ? (
                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-px font-mono text-[10px] text-[var(--text-muted)]">
                  {trigger.query}
                </span>
              ) : null}
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
              <span>命令与 Skills</span>
            </>
          )}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭补全浮层"
          className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-muted)]"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      <div className="max-h-[210px] overflow-y-auto p-1.5">
        {trigger.kind === "file" ? (
          !canContextPicker ? (
            <div className="px-3 py-4 text-center text-[12px] text-[var(--text-muted)]">
              当前桌面端版本暂不支持 @文件 补全，请更新并重启桌面端
            </div>
          ) : fileLoading ? (
            <div className="flex items-center justify-center gap-2 py-5 text-[12px] text-[var(--text-muted)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-brand)]" />
              <span>正在检索项目文件…</span>
            </div>
          ) : fileError ? (
            <div className="px-3 py-3 text-center text-[12px] text-[var(--status-error-fg)]">
              {fileError}
            </div>
          ) : fileProjectPath === null ? (
            <div className="px-3 py-4 text-center text-[12px] text-[var(--text-muted)]">
              当前会话未关联项目目录
            </div>
          ) : fileResults.length === 0 ? (
            <div className="px-3 py-4 text-center text-[12px] text-[var(--text-muted)]">
              未找到匹配的文件
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {fileResults.map((relPath) => {
                const parts = relPath.split("/");
                const fileName = parts[parts.length - 1] ?? relPath;
                const dirName = parts.length > 1 ? parts.slice(0, -1).join("/") : "";
                return (
                  <button
                    key={relPath}
                    type="button"
                    onClick={() => onSelectFile(relPath)}
                    className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-2 text-left transition hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
                  >
                    <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent-brand)]" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                        {fileName}
                      </div>
                      {dirName ? (
                        <div className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                          {dirName}
                        </div>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          )
        ) : (
          <div className="flex flex-col gap-1">
            {showCompactCmd ? (
              <button
                type="button"
                disabled={isRunning || !canCompact}
                onClick={onRunCompact}
                className="flex w-full items-center justify-between gap-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-2 text-left transition active:scale-[0.99] disabled:opacity-50"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
                    <Minimize2 className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-mono text-[12.5px] font-semibold text-[var(--text-primary)]">
                      /compact
                    </div>
                    <div className="truncate text-[11px] text-[var(--text-muted)]">
                      {isRunning
                        ? "当前正在生成回复，请等待完成后压缩"
                        : !canCompact
                          ? "桌面端暂未开启上下文压缩接口"
                          : "压缩当前会话历史上下文，释放窗口额度"}
                    </div>
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-brand)]">
                  执行
                </span>
              </button>
            ) : null}

            {canContextPicker ? (
              skillsLoading ? (
                <div className="flex items-center justify-center gap-2 py-3 text-[11.5px] text-[var(--text-muted)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-brand)]" />
                  <span>正在加载已启用的 Skills…</span>
                </div>
              ) : skillsError ? (
                <div className="px-3 py-2 text-center text-[11.5px] text-[var(--status-error-fg)]">
                  {skillsError}
                </div>
              ) : filteredSkills.length > 0 ? (
                filteredSkills.map((skill) => (
                  <button
                    key={skill.id}
                    type="button"
                    onClick={() => onSelectSkill(skill)}
                    className="flex w-full items-start justify-between gap-2 rounded-[10px] px-2.5 py-2 text-left transition hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-mono text-[12.5px] font-semibold text-[var(--text-primary)]">
                          /{skill.slug || skill.name}
                        </span>
                        <span className="shrink-0 rounded-full bg-[var(--bg-subtle)] px-1.5 py-px text-[9.5px] font-medium text-[var(--text-muted)]">
                          {skill.scope === "project" ? "项目" : "全局"}
                        </span>
                      </div>
                      {skill.description ? (
                        <div className="mt-0.5 line-clamp-2 text-[11px] leading-[1.4] text-[var(--text-muted)]">
                          {skill.description}
                        </div>
                      ) : null}
                    </div>
                  </button>
                ))
              ) : !showCompactCmd ? (
                <div className="px-3 py-4 text-center text-[12px] text-[var(--text-muted)]">
                  未找到匹配的命令或 Skill
                </div>
              ) : null
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

interface SnippetsSheetProps {
  open: boolean;
  onClose: () => void;
  onApplySnippet: (content: string) => void;
}

export function SnippetsSheet({ open, onClose, onApplySnippet }: SnippetsSheetProps) {
  const snippets = useMobileStore((s) => s.snippets);
  const addSnippet = useMobileStore((s) => s.addSnippet);
  const updateSnippet = useMobileStore((s) => s.updateSnippet);
  const removeSnippet = useMobileStore((s) => s.removeSnippet);

  const [editorMode, setEditorMode] = useState<"closed" | "new" | "edit">("closed");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");

  useEscapeToClose(open, onClose);
  if (!open) return null;

  const openNewForm = () => {
    setEditorMode("new");
    setEditingId(null);
    setDraftTitle("");
    setDraftContent("");
  };

  const openEditForm = (item: MobileSnippetItem) => {
    setEditorMode("edit");
    setEditingId(item.id);
    setDraftTitle(item.title);
    setDraftContent(item.content);
  };

  const handleSave = () => {
    const title = draftTitle.trim();
    const content = draftContent.trim();
    if (!title || !content) {
      showToast("请填写指令标题与内容", "warn");
      return;
    }
    if (editorMode === "edit" && editingId) {
      updateSnippet(editingId, { title, content });
      showToast("快捷指令已更新", "success");
    } else {
      addSnippet({ title, content });
      showToast("已保存快捷指令", "success");
    }
    setEditorMode("closed");
    setEditingId(null);
    setDraftTitle("");
    setDraftContent("");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <button
        type="button"
        aria-label="关闭快捷指令面板"
        onClick={onClose}
        className="absolute inset-0 z-0 cursor-default bg-black/40 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="快捷指令"
        data-testid="snippets-sheet"
        className="relative z-10 flex max-h-[82vh] w-full max-w-xl flex-col rounded-t-[24px] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 pb-[max(20px,env(safe-area-inset-bottom))] pt-3 shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)]/40" />

        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
              <Zap className="h-4 w-4" />
            </span>
            <div>
              <h3 className="m-0 text-[15px] font-bold text-[var(--text-primary)]">快捷指令</h3>
              <p className="m-0 text-[11px] text-[var(--text-muted)]">
                点击一键填入输入框，自定义指令自动持久化
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {editorMode === "closed" ? (
              <button
                type="button"
                onClick={openNewForm}
                className="inline-flex h-8 items-center gap-1 rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2.5 text-[11.5px] font-semibold text-[var(--accent-brand)] transition active:scale-95"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新建</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭快捷指令"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition active:scale-95"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {editorMode !== "closed" ? (
          <div className="mb-3 flex flex-col gap-2 rounded-[14px] border border-[var(--border-accent)] bg-[var(--bg-subtle)] p-3">
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder="指令名称（例如：全面回归验证）"
              aria-label="快捷指令名称"
              className="h-9 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-brand)]"
            />
            <textarea
              rows={3}
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              placeholder="输入完整指令内容…"
              aria-label="快捷指令内容"
              className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 text-[12.5px] leading-[1.48] text-[var(--text-primary)] outline-none focus:border-[var(--accent-brand)]"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditorMode("closed")}
                className="h-8 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-secondary)]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="btn-cobalt inline-flex h-8 items-center gap-1 rounded-full px-3.5 text-[12px] font-semibold"
              >
                <Check className="h-3.5 w-3.5" />
                <span>保存</span>
              </button>
            </div>
          </div>
        ) : null}

        <div className="flex flex-1 flex-col gap-2 overflow-y-auto pb-1">
          {snippets.length === 0 ? (
            <div className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-8 text-center text-[12.5px] text-[var(--text-muted)]">
              暂无快捷指令，点击右上角「新建」添加常用提示词
            </div>
          ) : (
            snippets.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-2 rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5"
              >
                <button
                  type="button"
                  onClick={() => {
                    onApplySnippet(item.content);
                    onClose();
                  }}
                  className="min-w-0 flex-1 text-left transition active:opacity-75"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                      {item.title}
                    </span>
                    {item.isBuiltin ? (
                      <span className="shrink-0 rounded-full bg-[var(--bg-surface)] px-1.5 py-px text-[9.5px] font-medium text-[var(--text-muted)]">
                        内置
                      </span>
                    ) : null}
                  </div>
                  <p className="m-0 mt-1 line-clamp-2 text-[11.5px] leading-[1.45] text-[var(--text-secondary)]">
                    {item.content}
                  </p>
                </button>

                {!item.isBuiltin ? (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label={`编辑快捷指令 ${item.title}`}
                      onClick={() => openEditForm(item)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--bg-surface)] text-[var(--text-muted)] transition active:scale-95 hover:text-[var(--text-primary)]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`删除快捷指令 ${item.title}`}
                      onClick={() => {
                        removeSnippet(item.id);
                        showToast("已删除快捷指令", "default");
                      }}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--bg-surface)] text-[var(--text-muted)] transition active:scale-95 hover:text-[var(--status-error)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
