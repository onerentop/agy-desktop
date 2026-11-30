import type { QueuedPromptItem } from "@agy-desktop/shared";
import { CornerDownRight, ListOrdered, Loader2, Paperclip, X } from "lucide-react";
import { useState } from "react";
import { useMobileStore } from "../stores/mobileStore.ts";
import { showToast } from "./ToastHost.tsx";

interface PromptQueueBarProps {
  items?: QueuedPromptItem[];
}

export function PromptQueueBar({ items: itemsProp }: PromptQueueBarProps) {
  const storeItems = useMobileStore((s) => s.transcript.queuedPrompts ?? []);
  const removeQueuedPrompt = useMobileStore((s) => s.removeQueuedPrompt);
  const steerQueuedPrompt = useMobileStore((s) => s.steerQueuedPrompt);
  const [busyId, setBusyId] = useState<string | null>(null);

  const items = itemsProp ?? storeItems;
  if (!items || items.length === 0) return null;

  const handleSteer = async (itemId: string) => {
    if (busyId) return;
    setBusyId(`steer:${itemId}`);
    try {
      const res = await steerQueuedPrompt(itemId);
      if (res?.ok === false) {
        showToast(res.reason || "当前无法引导该排队指令", "warn");
      } else {
        showToast("已立即引导当前任务", "success");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (itemId: string) => {
    if (busyId) return;
    setBusyId(`remove:${itemId}`);
    try {
      await removeQueuedPrompt(itemId);
      showToast("已从发送队列移除", "default");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      data-testid="prompt-queue-bar"
      className="porcelain-card mx-auto mb-2 w-full max-w-2xl rounded-[16px] px-3 py-2"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-[var(--text-secondary)]">
        <span className="inline-flex items-center gap-1.5">
          <ListOrdered className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
          <span>发送队列 · {items.length} 条待执行</span>
        </span>
        <span className="text-[10px] font-normal text-[var(--text-muted)]">
          可随时点「立即引导」插队
        </span>
      </div>

      <div className="flex max-h-[136px] flex-col gap-1.5 overflow-y-auto">
        {items.map((item, idx) => {
          const isSteering = busyId === `steer:${item.id}`;
          const isRemoving = busyId === `remove:${item.id}`;
          const attCount = Array.isArray(item.attachments) ? item.attachments.length : 0;

          return (
            <div
              key={item.id}
              className="flex items-center justify-between gap-2 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-start gap-1.5">
                  <span className="mt-0.5 inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-[var(--accent-brand-soft)] px-1 font-mono text-[9.5px] font-bold text-[var(--accent-brand)]">
                    {idx + 1}
                  </span>
                  <p className="m-0 line-clamp-2 min-w-0 flex-1 text-[12px] leading-[1.42] text-[var(--text-primary)]">
                    {item.text || "（仅附件指令）"}
                  </p>
                </div>
                {attCount > 0 ? (
                  <div className="mt-1 ml-5 inline-flex items-center gap-1 rounded-full bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                    <Paperclip className="h-2.5 w-2.5" />
                    <span>{attCount} 个附件</span>
                  </div>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => void handleSteer(item.id)}
                  aria-label="立即引导"
                  className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2.5 text-[11px] font-semibold text-[var(--accent-brand)] transition active:scale-95 disabled:opacity-45"
                >
                  {isSteering ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <CornerDownRight className="h-3 w-3" />
                  )}
                  <span>立即引导</span>
                </button>
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => void handleRemove(item.id)}
                  aria-label="移除排队指令"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] transition active:scale-95 hover:text-[var(--status-error)] disabled:opacity-45"
                >
                  {isRemoving ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <X className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
