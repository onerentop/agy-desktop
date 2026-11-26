import type { TodoStep } from "@agy-desktop/shared";
import {
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  FileCode2,
  FolderOpen,
  ListChecks,
  Loader2,
  Terminal,
  XCircle,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type LiveToolCall, useAppStore } from "../../stores/appStore.ts";
import { AskToolCard, PermissionCard, PlanApprovalBar } from "../approvals/ApprovalCards.tsx";
import { Composer } from "../composer/Composer.tsx";
import { MarkdownRenderer } from "./MarkdownRenderer.tsx";

function ThinkingCollapsible({ text, streaming }: { text: string; streaming?: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <div className="my-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 px-3 py-2 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        <Brain className="h-3.5 w-3.5" />
        <span>{t("thinking")}</span>
        {streaming && <Loader2 className="h-3 w-3 animate-spin" />}
      </button>
      {open && (
        <div className="selectable-content border-t border-[var(--border-subtle)] px-3 py-2.5 text-xs leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
          {text}
        </div>
      )}
    </div>
  );
}

function ToolCallCard({ tool }: { tool: LiveToolCall }) {
  const [open, setOpen] = useState(false);

  const statusIcon =
    tool.status === "completed" ? (
      <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-success)]" />
    ) : tool.status === "failed" ? (
      <XCircle className="h-3.5 w-3.5 text-[var(--status-error)]" />
    ) : (
      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--text-secondary)]" />
    );

  return (
    <div className="my-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs"
      >
        <span className="flex min-w-0 items-center gap-2">
          {statusIcon}
          <Terminal className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <span className="truncate font-medium text-[var(--text-primary)]">{tool.title}</span>
          <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
            {tool.kind}
          </span>
        </span>
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        )}
      </button>
      {open && (
        <div className="border-t border-[var(--border-subtle)] p-3 text-xs">
          {tool.rawInput && (
            <pre className="selectable-content mb-2 max-h-36 overflow-auto rounded bg-[var(--bg-sidebar)] p-2 font-mono text-[11px] text-[var(--text-secondary)]">
              {JSON.stringify(tool.rawInput, null, 2)}
            </pre>
          )}
          {tool.output && (
            <pre className="selectable-content max-h-56 overflow-auto rounded bg-[var(--bg-sidebar)] p-2 font-mono text-[11px] text-[var(--text-primary)]">
              {tool.output}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function TodoDock({ steps }: { steps: TodoStep[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  if (steps.length === 0) return null;

  const doneCount = steps.filter((s) => s.status === "done").length;

  return (
    <div className="mx-auto mb-2 w-full max-w-[760px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between text-xs text-[var(--text-secondary)]"
      >
        <span className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
          <ListChecks className="h-3.5 w-3.5" />
          <span>{t("steps")}</span>
          <span className="text-[var(--text-muted)]">
            ({doneCount}/{steps.length})
          </span>
        </span>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>
      {open && (
        <div className="mt-2 flex flex-col gap-1">
          {steps.map((step) => (
            <div key={`${step.status}:${step.title}`} className="flex items-center gap-2 text-xs">
              {step.status === "done" ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
              ) : step.status === "in_progress" ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--text-primary)]" />
              ) : step.status === "failed" ? (
                <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-error)]" />
              ) : (
                <Circle className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              )}
              <span
                className={
                  step.status === "done"
                    ? "text-[var(--text-muted)] line-through"
                    : "text-[var(--text-primary)]"
                }
              >
                {step.title}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ChatPane() {
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const projects = useAppStore((s) => s.projects);
  const blocks = useAppStore((s) => s.blocks);
  const planApprovals = useAppStore((s) => s.planApprovals);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const runtimeStatusBySession = useAppStore((s) => s.runtimeStatusBySession);
  const streamingTextBySession = useAppStore((s) => s.streamingTextBySession);
  const streamingThinkingBySession = useAppStore((s) => s.streamingThinkingBySession);
  const streamingToolsBySession = useAppStore((s) => s.streamingToolsBySession);
  const todoStepsBySession = useAppStore((s) => s.todoStepsBySession);
  const pendingPermissionsBySession = useAppStore((s) => s.pendingPermissionsBySession);
  const pendingAsksBySession = useAppStore((s) => s.pendingAsksBySession);

  const respondPermission = useAppStore((s) => s.respondPermission);
  const respondAsk = useAppStore((s) => s.respondAsk);
  const resolvePlan = useAppStore((s) => s.resolvePlan);
  const createSession = useAppStore((s) => s.createSession);
  const openProjectDialog = useAppStore((s) => s.openProjectDialog);
  const insertComposerText = useAppStore((s) => s.insertComposerText);

  const scrollRef = useRef<HTMLDivElement>(null);
  const userMessageRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const activeProject = activeSession?.projectId
    ? (projects.find((p) => p.id === activeSession.projectId) ?? null)
    : null;

  const isRunning = activeSessionId ? runningSessions[activeSessionId] === true : false;
  const runtimeStatus = activeSessionId ? runtimeStatusBySession[activeSessionId] : undefined;
  const streamText = activeSessionId ? (streamingTextBySession[activeSessionId] ?? "") : "";
  const streamThinking = activeSessionId ? (streamingThinkingBySession[activeSessionId] ?? "") : "";
  const streamTools = activeSessionId ? (streamingToolsBySession[activeSessionId] ?? []) : [];
  const todoSteps = activeSessionId ? (todoStepsBySession[activeSessionId] ?? []) : [];
  const permissionQueue = activeSessionId
    ? (pendingPermissionsBySession[activeSessionId] ?? [])
    : [];
  const askQueue = activeSessionId ? (pendingAsksBySession[activeSessionId] ?? []) : [];

  const userBlocks = blocks.filter((b) => b.role === "user" && b.kind === "text");

  const scrollSignal =
    blocks.length +
    streamText.length +
    streamTools.length +
    permissionQueue.length +
    askQueue.length;

  // Auto-scroll to bottom when new blocks or stream deltas arrive
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || scrollSignal < 0) return;
    el.scrollTop = el.scrollHeight;
  }, [scrollSignal]);

  if (!activeSession) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
        <h2 className="text-xl font-semibold text-[var(--text-primary)]">AGY Desktop</h2>
        <p className="mt-2 max-w-md text-sm text-[var(--text-secondary)]">
          Local-first desktop workspace powered by Google Antigravity ACP &amp; Rust Host Core.
        </p>
        <div className="mt-6 flex items-center gap-3">
          <button
            type="button"
            onClick={() => void openProjectDialog()}
            className="inline-flex items-center gap-2 rounded-lg bg-[var(--accent-neutral)] px-4 py-2 text-sm font-medium text-[var(--accent-contrast)] hover:opacity-90"
          >
            <FolderOpen className="h-4 w-4" />
            <span>Open Project Folder</span>
          </button>
          <button
            type="button"
            onClick={() => void createSession(null)}
            className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <span>New Temporary Session</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Sub-header with workspace badge */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4 text-xs text-[var(--text-secondary)]">
        <div className="flex min-w-0 items-center gap-2">
          <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
          <span className="truncate font-mono text-[11px]">
            {activeProject ? activeProject.rootPath : "Temporary Session (no workspace root)"}
          </span>
        </div>
        {runtimeStatus?.status === "starting" && (
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--status-warning)]">
            <Loader2 className="h-3 w-3 animate-spin" />
            <span>{runtimeStatus.message ?? "Starting Antigravity..."}</span>
          </span>
        )}
      </div>

      {/* Main Transcript + Minimap */}
      <div className="relative flex min-h-0 flex-1">
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto w-full max-w-[760px]">
            {blocks.length === 0 && !isRunning ? (
              <div className="py-12">
                <h2 className="text-lg font-medium text-[var(--text-primary)]">
                  {activeProject ? `Working in ${activeProject.name}` : "Start a conversation"}
                </h2>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  Use Agent mode to code directly, or Plan mode to review steps before editing.
                </p>
                <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {[
                    "Inspect this repository structure and explain the core architecture",
                    "Review recent git changes and suggest potential edge-case fixes",
                    "Create a plan to add unit tests for the main module",
                    "Find TODOs and technical debt across the codebase",
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => insertComposerText(prompt)}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-left text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                {blocks.map((block) => {
                  const payload = block.payload as Record<string, unknown>;
                  if (block.role === "user" && block.kind === "text") {
                    const text = typeof payload.text === "string" ? payload.text : "";
                    return (
                      <div
                        key={block.id}
                        ref={(el) => {
                          if (el) userMessageRefs.current.set(block.id, el);
                          else userMessageRefs.current.delete(block.id);
                        }}
                        className="flex justify-end"
                      >
                        <div className="selectable-content max-w-[85%] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-[14px] whitespace-pre-wrap text-[var(--text-primary)]">
                          {text}
                        </div>
                      </div>
                    );
                  }

                  if (block.kind === "thinking") {
                    const text = typeof payload.text === "string" ? payload.text : "";
                    return text ? <ThinkingCollapsible key={block.id} text={text} /> : null;
                  }

                  if (block.kind === "tool_call") {
                    const tool: LiveToolCall = {
                      toolCallId: String(payload.toolCallId ?? block.id),
                      title: String(payload.title ?? "Tool"),
                      kind: String(payload.kind ?? "other"),
                      status: (payload.status as LiveToolCall["status"]) ?? "completed",
                      rawInput: payload.rawInput as Record<string, unknown> | undefined,
                      output: typeof payload.output === "string" ? payload.output : undefined,
                    };
                    return <ToolCallCard key={block.id} tool={tool} />;
                  }

                  if (block.kind === "permission") {
                    return (
                      <div
                        key={block.id}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
                      >
                        Permission:{" "}
                        <span className="font-medium">{String(payload.toolTitle ?? "")}</span> →{" "}
                        <span className="font-mono">{String(payload.decision ?? "")}</span>
                      </div>
                    );
                  }

                  if (block.kind === "ask") {
                    return (
                      <div
                        key={block.id}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
                      >
                        Answered: <span className="font-medium">{String(payload.title ?? "")}</span>
                      </div>
                    );
                  }

                  if (block.kind === "text") {
                    const text = typeof payload.text === "string" ? payload.text : "";
                    const isError = Boolean(payload.isError);
                    if (isError) {
                      return (
                        <div
                          key={block.id}
                          className="selectable-content rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-3.5 py-2.5 text-xs text-[var(--status-error)]"
                        >
                          {text}
                        </div>
                      );
                    }
                    return <MarkdownRenderer key={block.id} content={text} />;
                  }

                  return null;
                })}

                {/* Plan Approvals */}
                {planApprovals.map((approval) => (
                  <PlanApprovalBar
                    key={approval.id}
                    approval={approval}
                    onResolve={(id, decision, perm) => void resolvePlan(id, decision, perm)}
                  />
                ))}

                {/* Live Streaming Output */}
                {isRunning && (
                  <div className="flex flex-col gap-2">
                    {streamThinking && <ThinkingCollapsible text={streamThinking} streaming />}
                    {streamTools.map((tool) => (
                      <ToolCallCard key={tool.toolCallId} tool={tool} />
                    ))}
                    {streamText ? (
                      <MarkdownRenderer content={streamText} />
                    ) : (
                      <div className="flex items-center gap-2 py-2 text-xs text-[var(--text-secondary)]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Antigravity is working...</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Inline Queued Permission & Ask Cards */}
                <PermissionCard
                  queue={permissionQueue}
                  onRespond={(reqId, decision, optId) =>
                    void respondPermission(activeSession.id, reqId, decision, optId)
                  }
                />
                <AskToolCard
                  queue={askQueue}
                  onRespond={(reqId, optionIds) =>
                    void respondAsk(activeSession.id, reqId, optionIds)
                  }
                />
              </div>
            )}
          </div>
        </div>

        {/* Right-edge Conversation Minimap */}
        {userBlocks.length > 1 && (
          <div className="hidden w-5 shrink-0 flex-col items-center justify-center gap-1.5 pr-1.5 lg:flex">
            {userBlocks.map((b, idx) => {
              const preview = String((b.payload as Record<string, unknown>).text ?? "").slice(
                0,
                60,
              );
              return (
                <button
                  key={b.id}
                  type="button"
                  title={`#${idx + 1}: ${preview}`}
                  onClick={() => {
                    userMessageRefs.current
                      .get(b.id)
                      ?.scrollIntoView({ behavior: "smooth", block: "center" });
                  }}
                  className="h-1.5 w-2.5 rounded-full bg-[var(--border-strong)] transition-all hover:w-3.5 hover:bg-[var(--text-primary)]"
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom TodoDock + Floating Composer */}
      <div className="shrink-0 px-4 pb-4 pt-1">
        <TodoDock steps={todoSteps} />
        <Composer session={activeSession} projectPath={activeProject?.rootPath ?? null} />
      </div>
    </div>
  );
}
