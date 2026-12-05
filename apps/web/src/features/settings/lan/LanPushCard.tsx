import type { LanWebUiStatus, RemotePushConfig } from "@agy-desktop/shared";
import { Bell, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export interface LanPushCardProps {
  initialPushConfig?: RemotePushConfig;
  statusPushConfig?: RemotePushConfig;
  onStatusChange: (next: LanWebUiStatus) => void;
  showToast: (msg: string, type?: "info" | "success" | "error") => void;
}

export function LanPushCard({
  initialPushConfig,
  statusPushConfig,
  onStatusChange,
  showToast,
}: LanPushCardProps) {
  const { t } = useTranslation();

  const [pushDraft, setPushDraft] = useState<RemotePushConfig>(() => ({
    barkEnabled: Boolean(initialPushConfig?.barkEnabled),
    barkUrl: initialPushConfig?.barkUrl ?? "",
    webhookEnabled: Boolean(initialPushConfig?.webhookEnabled),
    webhookUrl: initialPushConfig?.webhookUrl ?? "",
    webhookType: initialPushConfig?.webhookType ?? "generic",
    webhookSecret: initialPushConfig?.webhookSecret ?? "",
    onApproval: initialPushConfig?.onApproval ?? true,
    onComplete: initialPushConfig?.onComplete ?? true,
    onError: initialPushConfig?.onError ?? true,
    onlyWhenOffline: Boolean(initialPushConfig?.onlyWhenOffline),
  }));
  const [pushSaving, setPushSaving] = useState(false);
  const [pushTesting, setPushTesting] = useState(false);
  const pushInitializedRef = useRef(false);

  useEffect(() => {
    if (statusPushConfig && !pushInitializedRef.current) {
      pushInitializedRef.current = true;
      setPushDraft(statusPushConfig);
    }
  }, [statusPushConfig]);

  const handleSavePush = async () => {
    setPushSaving(true);
    try {
      const next = await window.agyDesktop.lanWebUi.updateSettings({
        push: pushDraft,
      });
      onStatusChange(next);
      if (next.pushConfig) {
        setPushDraft(next.pushConfig);
      }
      showToast(t("lanPushSavedToast"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setPushSaving(false);
    }
  };

  const handleTestPush = async (channel: "bark" | "webhook" = "bark") => {
    setPushTesting(true);
    try {
      const res =
        channel === "webhook"
          ? await window.agyDesktop.lanWebUi.testPush({
              webhookUrl: (pushDraft.webhookUrl ?? "").trim() || undefined,
              webhookType: pushDraft.webhookType ?? "generic",
              webhookSecret: (pushDraft.webhookSecret ?? "").trim() || undefined,
            })
          : await window.agyDesktop.lanWebUi.testPush({
              barkUrl: pushDraft.barkUrl.trim() || undefined,
            });
      if (res.ok) {
        showToast(t("lanPushTestSuccessToast"), "success");
      } else {
        showToast(res.error || t("lanPushTestFailedToast"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setPushTesting(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
            <Bell className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>{t("lanPushTitle")}</span>
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            {t("lanPushDesc")}
          </p>
        </div>
        <input
          type="checkbox"
          aria-label={t("lanPushTitle")}
          checked={pushDraft.barkEnabled}
          onChange={(e) => setPushDraft((prev) => ({ ...prev, barkEnabled: e.target.checked }))}
          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent-neutral)]"
        />
      </div>

      <label className="block space-y-1">
        <span className="block text-[11px] font-medium text-[var(--text-secondary)]">
          {t("lanPushBarkUrlLabel")}
        </span>
        <input
          type="url"
          value={pushDraft.barkUrl}
          onChange={(e) => setPushDraft((prev) => ({ ...prev, barkUrl: e.target.value }))}
          placeholder="https://api.day.app/你的Key"
          className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 font-mono text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-accent)]"
        />
      </label>

      {/* Multi-channel Webhook Push (Generic / DingTalk / WeCom) */}
      <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 p-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[11.5px] font-medium text-[var(--text-primary)]">
              多通道 Webhook 推送（通用 / 钉钉 / 企业微信）
            </div>
            <div className="text-[10.5px] text-[var(--text-muted)]">
              仅允许安全的公网 HTTPS 地址；钉钉支持 HMAC-SHA256 加签，通用通道支持
              X-AGY-Signature-256。
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="启用多通道 Webhook 推送"
            checked={Boolean(pushDraft.webhookEnabled)}
            onChange={(e) =>
              setPushDraft((prev) => ({ ...prev, webhookEnabled: e.target.checked }))
            }
            className="h-4 w-4 shrink-0 accent-[var(--accent-neutral)]"
          />
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <select
            value={pushDraft.webhookType ?? "generic"}
            onChange={(e) =>
              setPushDraft((prev) => ({
                ...prev,
                webhookType: e.target.value as "generic" | "dingtalk" | "wecom",
              }))
            }
            className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)] outline-none"
          >
            <option value="generic">通用 JSON Webhook</option>
            <option value="dingtalk">钉钉自定义机器人</option>
            <option value="wecom">企业微信群机器人</option>
          </select>
          <input
            type="url"
            value={pushDraft.webhookUrl ?? ""}
            onChange={(e) => setPushDraft((prev) => ({ ...prev, webhookUrl: e.target.value }))}
            placeholder="https://oapi.dingtalk.com/robot/send?access_token=..."
            className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 font-mono text-[11px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] sm:col-span-2"
          />
        </div>

        <div className="flex items-center gap-2">
          <input
            type="password"
            value={pushDraft.webhookSecret ?? ""}
            onChange={(e) => setPushDraft((prev) => ({ ...prev, webhookSecret: e.target.value }))}
            placeholder="可选加签密钥（钉钉 SEC... 或通用 HMAC Secret）"
            className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 font-mono text-[11px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
          />
          <button
            type="button"
            disabled={pushTesting || !(pushDraft.webhookUrl ?? "").trim()}
            onClick={() => void handleTestPush("webhook")}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            <Send className="h-3 w-3" />
            <span>测试 Webhook</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(
          [
            { key: "onApproval", label: t("lanPushOnApproval") },
            { key: "onComplete", label: t("lanPushOnComplete") },
            { key: "onError", label: t("lanPushOnError") },
            { key: "onlyWhenOffline", label: t("lanPushOnlyOffline") },
          ] as const
        ).map((item) => (
          <label
            key={item.key}
            className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)]"
          >
            <input
              type="checkbox"
              checked={pushDraft[item.key]}
              onChange={(e) => setPushDraft((prev) => ({ ...prev, [item.key]: e.target.checked }))}
              className="h-3.5 w-3.5 shrink-0 accent-[var(--accent-neutral)]"
            />
            <span className="truncate">{item.label}</span>
          </label>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={pushTesting || !pushDraft.barkUrl.trim()}
          onClick={() => void handleTestPush("bark")}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
        >
          <Send className="h-3 w-3" />
          <span>{pushTesting ? t("lanPushTestingBtn") : t("lanPushTestBtn")}</span>
        </button>
        <button
          type="button"
          disabled={pushSaving}
          onClick={() => void handleSavePush()}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 text-xs font-semibold text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
        >
          <span>{pushSaving ? t("lanPushSavingBtn") : t("lanPushSaveBtn")}</span>
        </button>
      </div>
    </div>
  );
}
