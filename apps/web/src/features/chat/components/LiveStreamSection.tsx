import type { TranscriptBlock } from "@agy-desktop/shared";
import { Loader2 } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";
import { type AppStoreState, EMPTY_LIVE_TIMELINE } from "../chatPaneUtils.ts";
import { MarkdownRenderer } from "../MarkdownRenderer.tsx";
import { TurnProcessDisclosure } from "../TurnProcessDisclosure.tsx";
import {
  buildProcessEntries,
  mergePersistedAndLiveProcessEntries,
  partitionLiveVisualRenders,
} from "../turnProcessModel.ts";
import { VisualRenderCard } from "../VisualRenderCard.tsx";

function LiveWorkingRow({
  startedAt,
  runtimeStatus,
}: {
  startedAt: number | undefined;
  runtimeStatus: { status: string; message?: string } | undefined;
}) {
  const { t } = useTranslation();
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const base = startedAt ?? Date.now();
    const update = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  const stageLabel =
    runtimeStatus?.status === "starting"
      ? (runtimeStatus.message ?? t("startingRuntime"))
      : runtimeStatus?.status === "preparing"
        ? (runtimeStatus.message ?? t("stagePreparing"))
        : runtimeStatus?.status === "waiting_model"
          ? (runtimeStatus.message ?? t("stageWaitingModel"))
          : t("workingElapsed", { seconds: elapsedSec });

  const isRetryingWarning = Boolean(
    runtimeStatus?.message && /429|限流|重试|retrying|quota/i.test(runtimeStatus.message),
  );

  const showSeparateTimer =
    runtimeStatus?.status === "starting" ||
    runtimeStatus?.status === "preparing" ||
    runtimeStatus?.status === "waiting_model";

  return (
    <div
      role="status"
      aria-live="polite"
      className={`inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1 text-[11.5px] shadow-2xs ${
        isRetryingWarning
          ? "border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 text-[var(--status-warning)]"
          : "border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 text-[var(--text-secondary)]"
      }`}
    >
      <Loader2
        className={`h-3.5 w-3.5 shrink-0 animate-spin ${
          isRetryingWarning ? "text-[var(--status-warning)]" : "text-[var(--status-running)]"
        }`}
      />
      <span
        className={`font-medium ${
          isRetryingWarning
            ? "text-[var(--status-warning)]"
            : "animate-pulse text-[var(--text-primary)]"
        }`}
      >
        {stageLabel}
      </span>
      {showSeparateTimer && elapsedSec > 0 && (
        <span className="font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
          {elapsedSec}s
        </span>
      )}
    </div>
  );
}

export interface LiveStreamSectionProps {
  sessionId: string;
  blocks: TranscriptBlock[];
  activeRunningTurnId: string | null;
  isRunning: boolean;
  hasBlockingInteraction: boolean;
  effectiveWorkspacePath: string | null;
  showThinking: boolean;
  autoCollapseThinking: boolean;
  autoTranslateThinking: boolean;
  resolvedIsDark: boolean;
  onOpenFile: AppStoreState["openFileInWorkPanel"];
  onLiveContentChange: () => void;
}

export const LiveStreamSection = memo(function LiveStreamSection({
  sessionId,
  blocks,
  activeRunningTurnId,
  isRunning,
  hasBlockingInteraction,
  effectiveWorkspacePath,
  showThinking,
  autoCollapseThinking,
  autoTranslateThinking,
  resolvedIsDark,
  onOpenFile,
  onLiveContentChange,
}: LiveStreamSectionProps) {
  const streamText = useAppStore((s) => s.streamingTextBySession[sessionId] ?? "");
  const streamTimeline = useAppStore(
    (s) => s.streamingTimelineBySession[sessionId] ?? EMPTY_LIVE_TIMELINE,
  );
  const turnStartedAt = useAppStore((s) => s.turnStartedAtBySession[sessionId]);
  const runtimeStatus = useAppStore((s) => s.runtimeStatusBySession[sessionId]);

  const livePartition = useMemo(() => {
    const mergedRaw = mergePersistedAndLiveProcessEntries(
      blocks,
      activeRunningTurnId,
      streamTimeline,
    );
    if (mergedRaw.length === 0) return { liveProcess: null, liveVisualRenders: [] };
    const { processEntries, visualRenders } = partitionLiveVisualRenders(mergedRaw);
    const built =
      processEntries.length > 0
        ? buildProcessEntries(processEntries, {
            projectPath: effectiveWorkspacePath,
            turnSettled: !isRunning,
            showThinking,
          })
        : null;
    return {
      liveProcess: built && built.entries.length > 0 ? built : null,
      liveVisualRenders: visualRenders,
    };
  }, [
    isRunning,
    blocks,
    activeRunningTurnId,
    showThinking,
    streamTimeline,
    effectiveWorkspacePath,
  ]);
  const liveProcess = livePartition.liveProcess;
  const liveVisualRenders = livePartition.liveVisualRenders;

  const streamTimelineSignal = useMemo(() => {
    if (streamTimeline.length === 0) return 0;
    let total = streamTimeline.length;
    for (const item of streamTimeline) {
      if (item.kind === "thinking") total += item.text.length;
      else if (item.kind === "tool") {
        total += (item.tool.output?.length ?? 0) + (item.tool.status === "completed" ? 3 : 1);
      }
    }
    return total;
  }, [streamTimeline]);

  const liveScrollSignal = streamText.length + streamTimelineSignal;

  // Synchronously snap pinned scroll container before paint on streaming token/timeline updates.
  useLayoutEffect(() => {
    if (liveScrollSignal < 0) return;
    onLiveContentChange();
  }, [liveScrollSignal, onLiveContentChange]);

  return (
    <div className="flex flex-col gap-2">
      {liveProcess && (
        <TurnProcessDisclosure
          entries={liveProcess.entries}
          summary={liveProcess.summary}
          isActive={isRunning}
          hasAnswerText={Boolean(streamText)}
          projectPath={effectiveWorkspacePath}
          autoCollapseThinking={autoCollapseThinking}
          autoTranslateThinking={autoTranslateThinking}
          startedAt={turnStartedAt}
          onOpenFile={onOpenFile}
        />
      )}
      {liveVisualRenders.map((item) => (
        <VisualRenderCard
          key={item.key}
          reference={item.reference}
          isDark={resolvedIsDark}
          status={item.status}
        />
      ))}
      {streamText && <MarkdownRenderer content={streamText} streaming={isRunning} />}
      {isRunning && !hasBlockingInteraction && !liveProcess && liveVisualRenders.length === 0 && (
        <LiveWorkingRow startedAt={turnStartedAt} runtimeStatus={runtimeStatus} />
      )}
    </div>
  );
});
