import { isOutOfCreditMessage, type TranscriptBlock } from "@agy-desktop/shared";
import { AlertTriangle, ArrowRightLeft, Settings2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

function findLastUserText(blocks: ReadonlyArray<TranscriptBlock>): string | null {
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const b = blocks[i];
    if (!b || b.role !== "user" || b.kind !== "text") continue;
    const text = (b.payload as Record<string, unknown> | undefined)?.text;
    if (typeof text === "string" && text.trim()) {
      return text;
    }
  }
  return null;
}

export function findOutOfCreditErrorBlock(
  blocks: ReadonlyArray<TranscriptBlock>,
): { id: string; message: string } | null {
  if (blocks.length === 0) return null;
  const last = blocks[blocks.length - 1];
  if (!last || last.role !== "system" || last.kind !== "text") return null;
  const payload = (last.payload ?? {}) as Record<string, unknown>;
  if (payload.isError !== true) return null;
  const msg =
    typeof payload.message === "string"
      ? payload.message
      : typeof payload.text === "string"
        ? payload.text
        : "";
  if (payload.failureKind !== "quota_exhausted" && !isOutOfCreditMessage(msg)) {
    return null;
  }
  return { id: last.id, message: msg };
}

export function OutOfCreditStrip({
  blocks,
  sessionId,
  isRunning,
  maxWidth,
  onResendLastUserPrompt,
}: {
  blocks: ReadonlyArray<TranscriptBlock>;
  sessionId: string;
  isRunning: boolean;
  maxWidth: number;
  onResendLastUserPrompt: (text: string) => void;
}) {
  const { i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const authProfiles = useAppStore((s) => s.authProfiles);
  const refreshAuthProfiles = useAppStore((s) => s.refreshAuthProfiles);
  const refreshAuthAndBinary = useAppStore((s) => s.refreshAuthAndBinary);
  const refreshQuotaStatus = useAppStore((s) => s.refreshQuotaStatus);
  const openSettings = useAppStore((s) => s.openSettings);
  const showToast = useAppStore((s) => s.showToast);

  const [dismissedBlockId, setDismissedBlockId] = useState<string | null>(null);
  const [switchingProfileId, setSwitchingProfileId] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: sessionId is an intentional trigger to reset the dismissed banner on session switch
  useEffect(() => {
    setDismissedBlockId(null);
  }, [sessionId]);

  const creditErrorBlock = useMemo(
    () => (isRunning ? null : findOutOfCreditErrorBlock(blocks)),
    [blocks, isRunning],
  );

  useEffect(() => {
    if (creditErrorBlock && authProfiles.length === 0) {
      void refreshAuthProfiles();
    }
  }, [creditErrorBlock, authProfiles.length, refreshAuthProfiles]);

  if (!creditErrorBlock || creditErrorBlock.id === dismissedBlockId) {
    return null;
  }

  const alternateProfiles = authProfiles.filter((p) => !p.isActive);
  const lastUserText = findLastUserText(blocks);

  const handleSwitchAndContinue = async (profileId: string, profileName: string) => {
    if (switchingProfileId) return;
    const targetSessionId = sessionId;
    const targetErrorBlockId = creditErrorBlock.id;
    setSwitchingProfileId(profileId);
    try {
      await window.agyDesktop.profiles.activate(profileId);
      await Promise.all([refreshAuthProfiles(), refreshAuthAndBinary(), refreshQuotaStatus()]);
      if (mountedRef.current && useAppStore.getState().activeSessionId === targetSessionId) {
        setDismissedBlockId(targetErrorBlockId);
      }
      if (lastUserText && useAppStore.getState().activeSessionId === targetSessionId) {
        showToast(
          isZh
            ? `已切换到账号「${profileName}」，正在续跑上一条请求…`
            : `Switched to "${profileName}", retrying last prompt…`,
          "success",
        );
        onResendLastUserPrompt(lastUserText);
      } else {
        showToast(
          isZh ? `已切换到账号「${profileName}」` : `Switched to "${profileName}"`,
          "success",
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current) {
        setSwitchingProfileId(null);
      }
    }
  };

  return (
    <div
      style={{ maxWidth }}
      className="mx-auto mb-2 flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 px-3 py-2 text-[11.5px] text-[var(--text-primary)] shadow-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--status-warning)]" />
        <span className="truncate font-medium">
          {isZh
            ? "当前账号额度/余额已耗尽，可一键切换备用账号继续当前任务"
            : "Account credits/quota exhausted — switch to an alternate profile to continue"}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {alternateProfiles.slice(0, 3).map((p) => {
          const busy = switchingProfileId === p.id;
          return (
            <button
              key={p.id}
              type="button"
              disabled={Boolean(switchingProfileId)}
              onClick={() => void handleSwitchAndContinue(p.id, p.name)}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] transition hover:opacity-90 disabled:opacity-50"
            >
              <ArrowRightLeft className="h-3 w-3 shrink-0" />
              <span>
                {busy
                  ? isZh
                    ? "切换中…"
                    : "Switching…"
                  : isZh
                    ? `切换到 ${p.name} 并继续`
                    : `Switch to ${p.name}`}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => openSettings("models-auth")}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          <Settings2 className="h-3 w-3" />
          <span>{isZh ? "账号设置" : "Accounts"}</span>
        </button>
        <button
          type="button"
          aria-label={isZh ? "关闭提示" : "Dismiss"}
          onClick={() => setDismissedBlockId(creditErrorBlock.id)}
          className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
