import type { LanWebUiStatus, RemotePushConfig } from "@agy-desktop/shared";
import { Bell, EyeOff, Send } from "lucide-react";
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
    ntfyEnabled: Boolean(initialPushConfig?.ntfyEnabled),
    ntfyUrl: initialPushConfig?.ntfyUrl ?? "",
    ntfyToken: initialPushConfig?.ntfyToken ?? "",
    privacySilentMode: Boolean(initialPushConfig?.privacySilentMode),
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
      setPushDraft({
        ...statusPushConfig,
        ntfyEnabled: Boolean(statusPushConfig.ntfyEnabled),
        ntfyUrl: statusPushConfig.ntfyUrl ?? "",
        ntfyToken: "",
        privacySilentMode: Boolean(statusPushConfig.privacySilentMode),
      });
    }
  }, [statusPushConfig]);

  const handleSavePush = async () => {
    setPushSaving(true);
    try {
      const trimmedNtfyToken = (pushDraft.ntfyToken ?? "").trim();
      const trimmedWebhookSecret = (pushDraft.webhookSecret ?? "").trim();
      const pushPatch: Partial<RemotePushConfig> = {
        barkEnabled: pushDraft.barkEnabled,
        barkUrl: pushDraft.barkUrl,
        webhookEnabled: Boolean(pushDraft.webhookEnabled),
        webhookUrl: pushDraft.webhookUrl ?? "",
        webhookType: pushDraft.webhookType ?? "generic",
        ...(trimmedWebhookSecret ? { webhookSecret: trimmedWebhookSecret } : {}),
        ntfyEnabled: Boolean(pushDraft.ntfyEnabled),
        ntfyUrl: (pushDraft.ntfyUrl ?? "").trim(),
        ...(trimmedNtfyToken ? { ntfyToken: trimmedNtfyToken } : {}),
        privacySilentMode: Boolean(pushDraft.privacySilentMode),
        onApproval: pushDraft.onApproval,
        onComplete: pushDraft.onComplete,
        onError: pushDraft.onError,
        onlyWhenOffline: pushDraft.onlyWhenOffline,
      };
      const next = await window.agyDesktop.lanWebUi.updateSettings({
        push: pushPatch,
      });
      onStatusChange(next);
      if (next.pushConfig) {
        setPushDraft({
          ...next.pushConfig,
          ntfyEnabled: Boolean(next.pushConfig.ntfyEnabled),
          ntfyUrl: next.pushConfig.ntfyUrl ?? "",
          ntfyToken: "",
          privacySilentMode: Boolean(next.pushConfig.privacySilentMode),
        });
      }
      showToast(t("lanPushSavedToast"), "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setPushSaving(false);
    }
  };

  const handleTestPush = async (channel: "bark" | "webhook" | "ntfy" = "bark") => {
    setPushTesting(true);
    try {
      const privacySilentMode = Boolean(pushDraft.privacySilentMode);
      const res =
        channel === "webhook"
          ? await window.agyDesktop.lanWebUi.testPush({
              webhookUrl: (pushDraft.webhookUrl ?? "").trim() || undefined,
              webhookType: pushDraft.webhookType ?? "generic",
              webhookSecret: (pushDraft.webhookSecret ?? "").trim() || undefined,
              privacySilentMode,
            })
          : channel === "ntfy"
            ? await window.agyDesktop.lanWebUi.testPush({
                ntfyUrl: (pushDraft.ntfyUrl ?? "").trim() || undefined,
                ntfyToken: (pushDraft.ntfyToken ?? "").trim() || undefined,
                privacySilentMode,
              })
            : await window.agyDesktop.lanWebUi.testPush({
                barkUrl: pushDraft.barkUrl.trim() || undefined,
                privacySilentMode,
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

      {/* Self-hosted ntfy Push */}
      <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 p-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[11.5px] font-medium text-[var(--text-primary)]">
              自托管 ntfy 推送
            </div>
            <div className="text-[10.5px] text-[var(--text-muted)]">
              支持自建或官方 ntfy 主题推送；留空访问令牌将在保存时保留已存令牌。
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="启用自托管 ntfy 推送"
            checked={Boolean(pushDraft.ntfyEnabled)}
            onChange={(e) => setPushDraft((prev) => ({ ...prev, ntfyEnabled: e.target.checked }))}
            className="h-4 w-4 shrink-0 accent-[var(--accent-neutral)]"
          />
        </div>

        <input
          type="url"
          value={pushDraft.ntfyUrl ?? ""}
          onChange={(e) => setPushDraft((prev) => ({ ...prev, ntfyUrl: e.target.value }))}
          placeholder="https://ntfy.example.com/my-secret-topic"
          aria-label="ntfy 主题地址"
          className="h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 font-mono text-[11px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-accent)]"
        />

        <div className="flex items-center gap-2">
          <input
            type="password"
            value={pushDraft.ntfyToken ?? ""}
            onChange={(e) => setPushDraft((prev) => ({ ...prev, ntfyToken: e.target.value }))}
            placeholder="可选访问令牌（Bearer Token，留空保留已存令牌）"
            aria-label="ntfy 访问令牌"
            className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 font-mono text-[11px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-accent)]"
          />
          <button
            type="button"
            disabled={pushTesting || !(pushDraft.ntfyUrl ?? "").trim()}
            onClick={() => void handleTestPush("ntfy")}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            <Send className="h-3 w-3" />
            <span>测试 ntfy</span>
          </button>
        </div>
      </div>

      {/* Privacy Silent Mode */}
      <div className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 p-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-primary)]">
            <EyeOff className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
            <span>无内容静默推送（隐私模式）</span>
          </div>
          <p className="mt-0.5 text-[10.5px] leading-relaxed text-[var(--text-muted)]">
            开启后推送正文仅发固定提醒文案，绝不携带项目名、会话标题或命令内容
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={Boolean(pushDraft.privacySilentMode)}
          aria-label="无内容静默推送（隐私模式）"
          onClick={() =>
            setPushDraft((prev) => ({
              ...prev,
              privacySilentMode: !prev.privacySilentMode,
            }))
          }
          className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
            pushDraft.privacySilentMode ? "bg-[var(--accent-neutral)]" : "bg-[var(--border-strong)]"
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[var(--accent-contrast)] transition-transform ${
              pushDraft.privacySilentMode ? "translate-x-4.5" : "translate-x-0.5"
            }`}
          />
        </button>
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
