import type { AttachmentInput, PermissionMode, Session, SessionMode } from "@agy-desktop/shared";
import { ArrowUp, Paperclip, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function Composer({
  session,
  projectPath,
}: {
  session: Session;
  projectPath: string | null;
}) {
  const { t } = useTranslation();
  const models = useAppStore((s) => s.models);
  const availableCommands = useAppStore((s) => s.availableCommands);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const composerInsertText = useAppStore((s) => s.composerInsertText);
  const consumeComposerInsertText = useAppStore((s) => s.consumeComposerInsertText);
  const updateSession = useAppStore((s) => s.updateSession);
  const refreshActiveTranscript = useAppStore((s) => s.refreshActiveTranscript);
  const showToast = useAppStore((s) => s.showToast);

  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<AttachmentInput[]>([]);
  const [slashMatches, setSlashMatches] = useState<Array<{ name: string; description?: string }>>(
    [],
  );
  const [fileMatches, setFileMatches] = useState<string[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const isRunning = runningSessions[session.id] === true;
  const activeModel = models.find((m) => m.id === session.modelId) ?? models[0] ?? null;
  const thoughtLevels = activeModel?.thoughtLevels ?? [];

  useEffect(() => {
    if (composerInsertText) {
      setText((prev) => (prev ? `${prev} ${composerInsertText}` : composerInsertText));
      consumeComposerInsertText();
      textareaRef.current?.focus();
    }
  }, [composerInsertText, consumeComposerInsertText]);

  // Detect `/` slash commands or `@` workspace file mentions
  useEffect(() => {
    if (text.startsWith("/") && !text.includes(" ")) {
      const q = text.slice(1).toLowerCase();
      setSlashMatches(
        availableCommands.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 8),
      );
      setFileMatches([]);
      return;
    }
    setSlashMatches([]);

    const atMatch = /@([^\s@]*)$/.exec(text);
    if (atMatch && projectPath) {
      const query = atMatch[1] ?? "";
      let active = true;
      void window.agyDesktop.files
        .searchNames(projectPath, query, 12)
        .then((hits) => {
          if (active) setFileMatches(hits);
        })
        .catch(() => {
          if (active) setFileMatches([]);
        });
      return () => {
        active = false;
      };
    }
    setFileMatches([]);
  }, [text, availableCommands, projectPath]);

  const handleSend = async () => {
    const trimmed = text.trim();
    if (!trimmed && attachments.length === 0) return;

    if (trimmed === "/plan") {
      await updateSession({ id: session.id, mode: "plan" });
      setText("");
      showToast("Switched session to Plan mode", "info");
      return;
    }
    if (trimmed === "/goal") {
      await updateSession({ id: session.id, mode: "goal" });
      setText("");
      showToast("Switched session to Goal mode", "info");
      return;
    }

    const payloadText = trimmed;
    const payloadAttachments = attachments;
    setText("");
    setAttachments([]);
    setSlashMatches([]);
    setFileMatches([]);

    try {
      const res = await window.agyDesktop.agent.sendPrompt({
        sessionId: session.id,
        text: payloadText,
        attachments: payloadAttachments,
      });
      if (res.queued) {
        showToast("Prompt queued behind active turn", "info");
      }
      await refreshActiveTranscript();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleStop = async () => {
    await window.agyDesktop.agent.cancelTurn(session.id);
    showToast("Cancellation requested", "info");
  };

  const handlePickAttachments = async () => {
    const picked = await window.agyDesktop.agent.pickAttachments();
    if (picked.length > 0) {
      setAttachments((prev) => [...prev, ...picked]);
    }
  };

  return (
    <div className="relative mx-auto w-full max-w-[760px]">
      {/* Slash Command Popover */}
      {slashMatches.length > 0 && (
        <div className="absolute bottom-full left-0 z-20 mb-2 w-72 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-lg">
          {slashMatches.map((cmd) => (
            <button
              key={cmd.name}
              type="button"
              onClick={() => {
                setText(`/${cmd.name} `);
                setSlashMatches([]);
                textareaRef.current?.focus();
              }}
              className="flex w-full flex-col items-start px-3 py-2 text-left text-xs hover:bg-[var(--bg-hover)]"
            >
              <span className="font-mono font-medium text-[var(--text-primary)]">/{cmd.name}</span>
              {cmd.description && (
                <span className="text-[11px] text-[var(--text-muted)]">{cmd.description}</span>
              )}
            </button>
          ))}
        </div>
      )}

      {/* @ File Mention Popover */}
      {fileMatches.length > 0 && (
        <div className="absolute bottom-full left-0 z-20 mb-2 max-h-56 w-96 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-lg">
          {fileMatches.map((relPath) => (
            <button
              key={relPath}
              type="button"
              onClick={() => {
                setText((prev) => prev.replace(/@([^\s@]*)$/, `@${relPath} `));
                setFileMatches([]);
                textareaRef.current?.focus();
              }}
              className="flex w-full items-center px-3 py-1.5 text-left font-mono text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              {relPath}
            </button>
          ))}
        </div>
      )}

      {/* Floating Capsule */}
      <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 pt-3 pb-2.5 shadow-sm">
        {/* Attachments Chips */}
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {attachments.map((att) => (
              <span
                key={att.path}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
              >
                <span className="max-w-[160px] truncate">{att.name}</span>
                <button
                  type="button"
                  onClick={() =>
                    setAttachments((prev) => prev.filter((item) => item.path !== att.path))
                  }
                  className="hover:text-[var(--text-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
          placeholder={t("askPlaceholder")}
          className="max-h-48 w-full resize-none bg-transparent text-[14px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
        />

        {/* Control Bar */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handlePickAttachments()}
              title="Attach files or images"
              className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Paperclip className="h-3.5 w-3.5" />
            </button>

            {/* Model Picker */}
            <select
              value={session.modelId ?? activeModel?.id ?? ""}
              onChange={(e) =>
                void updateSession({ id: session.id, modelId: e.target.value || null })
              }
              className="h-7 max-w-[180px] rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2 text-xs text-[var(--text-primary)] outline-none"
            >
              {models.length === 0 ? (
                <option value="">Default Model (AGY)</option>
              ) : (
                models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))
              )}
            </select>

            {/* Thinking Level Picker */}
            {thoughtLevels.length > 0 && (
              <select
                value={session.thoughtLevel ?? thoughtLevels[0]?.value ?? ""}
                onChange={(e) =>
                  void updateSession({ id: session.id, thoughtLevel: e.target.value || null })
                }
                className="h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2 text-xs text-[var(--text-secondary)] outline-none"
              >
                {thoughtLevels.map((lvl) => (
                  <option key={lvl.value} value={lvl.value}>
                    {lvl.label}
                  </option>
                ))}
              </select>
            )}

            {/* Mode Picker */}
            <select
              value={session.mode}
              onChange={(e) =>
                void updateSession({ id: session.id, mode: e.target.value as SessionMode })
              }
              className="h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2 text-xs text-[var(--text-primary)] outline-none"
            >
              <option value="agent">Agent</option>
              <option value="plan">Plan</option>
              <option value="goal">Goal</option>
            </select>

            {/* Permission Mode Picker */}
            <select
              value={session.permissionMode}
              onChange={(e) =>
                void updateSession({
                  id: session.id,
                  permissionMode: e.target.value as PermissionMode,
                })
              }
              className="h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2 text-xs text-[var(--text-secondary)] outline-none"
            >
              <option value="ask">Ask</option>
              <option value="accept-edits">Accept Edits</option>
              <option value="auto">Auto</option>
              <option value="full-access">Full Access</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            {isRunning && (
              <button
                type="button"
                onClick={() => void handleStop()}
                title={t("stop")}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--status-error)]/40 px-2.5 text-xs font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>{t("stop")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleSend()}
              disabled={!text.trim() && attachments.length === 0}
              title={t("send")}
              className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-neutral)] text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-30"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
