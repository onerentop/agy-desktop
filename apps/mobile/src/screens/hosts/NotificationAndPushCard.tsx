import type { RemotePushConfig } from "@agy-desktop/shared";
import { Bell, Send, Sparkles } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "../../components/ToastHost.tsx";
import { createApiClient } from "../../services/apiClient.ts";
import { getMobileBridge } from "../../services/nativeBridge.ts";
import { useMobileStore } from "../../stores/mobileStore.ts";
import type { HostProfile, LiveActivityStatusResult } from "../../types/mobile.ts";

export interface NotificationAndPushCardProps {
  activeHost: HostProfile | null;
  activeHostAuthed: boolean;
  canRemotePush: boolean;
}

export function NotificationAndPushCard({
  activeHost,
  activeHostAuthed,
  canRemotePush,
}: NotificationAndPushCardProps) {
  const notificationPrefs = useMobileStore((s) => s.notificationPrefs);
  const setNotificationPrefs = useMobileStore((s) => s.setNotificationPrefs);

  const [barkPush, setBarkPush] = useState<RemotePushConfig>({
    barkEnabled: false,
    barkUrl: "",
    ntfyEnabled: false,
    ntfyUrl: "",
    ntfyToken: "",
    privacySilentMode: false,
    onApproval: true,
    onComplete: true,
    onError: true,
    onlyWhenOffline: false,
  });
  const [barkLoading, setBarkLoading] = useState(false);
  const [barkSaving, setBarkSaving] = useState(false);
  const [barkTesting, setBarkTesting] = useState(false);
  const [liveActivityStatus, setLiveActivityStatus] = useState<LiveActivityStatusResult | null>(
    null,
  );
  const [liveTesting, setLiveTesting] = useState(false);
  const liveTestTimerRef = useRef<number | null>(null);

  const clearLiveTestTimer = useCallback(() => {
    if (liveTestTimerRef.current !== null) {
      window.clearTimeout(liveTestTimerRef.current);
      liveTestTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearLiveTestTimer();
    };
  }, [clearLiveTestTimer]);

  useEffect(() => {
    if (notificationPrefs.liveActivity === false) {
      clearLiveTestTimer();
    }
  }, [notificationPrefs.liveActivity, clearLiveTestTimer]);

  const mobileBridge = getMobileBridge();
  const isAndroidNative = mobileBridge.mode === "native" && mobileBridge.platform === "android";

  useEffect(() => {
    if (!isAndroidNative || !mobileBridge.getLiveActivityStatus) return;
    let cancelled = false;
    const refreshStatus = () => {
      void mobileBridge
        .getLiveActivityStatus?.()
        .then((status) => {
          if (!cancelled && status) {
            setLiveActivityStatus(status);
          }
        })
        .catch(() => {
          // ignore older native binary
        });
    };
    refreshStatus();
    const unsubResume = mobileBridge.onAppResume(refreshStatus);
    return () => {
      cancelled = true;
      unsubResume();
    };
  }, [isAndroidNative, mobileBridge]);

  useEffect(() => {
    if (!canRemotePush || !activeHost?.baseUrl || !activeHostAuthed) return;
    let cancelled = false;
    setBarkLoading(true);
    const client = createApiClient({
      baseUrl: activeHost.baseUrl,
      token: activeHost.token,
      e2eeHostPublicKey: activeHost.e2eePublicKey ?? null,
      relayHostId: activeHost.relayHostId ?? null,
    });
    void client
      .getPushSettings()
      .then((res) => {
        if (!cancelled && res?.push) {
          setBarkPush({
            ...res.push,
            ntfyEnabled: Boolean(res.push.ntfyEnabled),
            ntfyUrl: res.push.ntfyUrl ?? "",
            ntfyToken: "",
            privacySilentMode: Boolean(res.push.privacySilentMode),
          });
        }
      })
      .catch(() => {
        // ignore older host or transient fetch error
      })
      .finally(() => {
        if (!cancelled) setBarkLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    canRemotePush,
    activeHostAuthed,
    activeHost?.baseUrl,
    activeHost?.token,
    activeHost?.e2eePublicKey,
    activeHost?.relayHostId,
  ]);

  return (
    <section
      data-testid="notification-prefs-card"
      className="porcelain-card flex flex-col gap-2.5 rounded-[16px] px-3.5 py-3"
    >
      <div className="flex items-center gap-2">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
          <Bell className="h-3.5 w-3.5" />
        </div>
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-[var(--text-primary)]">推送通知设置</div>
          <div className="text-[11px] text-[var(--text-muted)]">
            按任务生命周期灵活控制手机本地推送提醒
          </div>
        </div>
      </div>

      <div className="flex flex-col divide-y divide-[var(--border-hairline)]">
        {(
          [
            {
              key: "onApproval",
              label: "待审批提醒",
              desc: "权限确认、提问与新执行计划待审时通知",
            },
            {
              key: "onComplete",
              label: "任务完成提醒",
              desc: "切后台或非当前会话完成本轮回复时通知",
            },
            {
              key: "onError",
              label: "异常报错提醒",
              desc: "任务执行失败或触发上游异常时及时通知",
            },
            {
              key: "liveActivity",
              label: "流体云 / 实况进度（Android）",
              desc: "运行或待审批时在 OPPO 流体云、状态栏与锁屏实时显示进度",
            },
          ] as Array<{
            key: keyof typeof notificationPrefs;
            label: string;
            desc: string;
          }>
        ).map((item) => {
          const enabled =
            item.key === "liveActivity"
              ? notificationPrefs.liveActivity !== false
              : Boolean(notificationPrefs[item.key]);
          return (
            <div
              key={item.key}
              className="flex items-center justify-between gap-3 py-2 first:pt-1 last:pb-0.5"
            >
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                  {item.label}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">{item.desc}</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                aria-label={item.label}
                onClick={() => setNotificationPrefs({ [item.key]: !enabled })}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  enabled ? "bg-[var(--accent-brand)]" : "bg-[var(--bg-active)]"
                }`}
              >
                <span
                  className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
                    enabled ? "translate-x-[22px]" : "translate-x-[3px]"
                  }`}
                />
              </button>
            </div>
          );
        })}
      </div>

      {isAndroidNative ? (
        <div
          data-testid="android-live-activity-panel"
          className="mt-1 flex flex-col gap-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                Android 16 实况通知 · OPPO 流体云
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                {liveActivityStatus
                  ? liveActivityStatus.promotedSupported
                    ? liveActivityStatus.canPostNotifications && liveActivityStatus.canPostPromoted
                      ? `已就绪（Android API ${liveActivityStatus.apiLevel}，已允许实况胶囊）`
                      : "请在系统设置中允许通知与「实时更新 / 流体云」权限"
                    : `当前系统 API ${liveActivityStatus.apiLevel}，自动使用常驻进度通知兼容模式`
                  : "任务运行时自动保持后台连接并推送实况进度"}
              </div>
            </div>
            <span
              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${
                liveActivityStatus?.promotedSupported &&
                liveActivityStatus.canPostNotifications &&
                liveActivityStatus.canPostPromoted
                  ? "border-[var(--status-success-border)] bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                  : liveActivityStatus?.promotedSupported
                    ? "border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)]"
                    : "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
              }`}
            >
              {liveActivityStatus?.promotedSupported
                ? liveActivityStatus.canPostNotifications && liveActivityStatus.canPostPromoted
                  ? "流体云就绪"
                  : "待授权"
                : "兼容模式"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={liveTesting || notificationPrefs.liveActivity === false}
              onClick={() => {
                if (!mobileBridge.updateLiveActivity) return;
                setLiveTesting(true);
                const now = Date.now();
                void mobileBridge
                  .updateLiveActivity({
                    phase: "running",
                    title: "AGY Remote · 流体云测试",
                    subtitle: "正在模拟 AI 调工具执行（约 12 秒后自动完成）",
                    shortText: "测试中",
                    tab: "hosts",
                    progress: 58,
                    indeterminate: false,
                    keepAlive: true,
                    startedAt: now,
                    requestPermission: true,
                  })
                  .then((res) => {
                    if (res.ok) {
                      showToast("已发送流体云演示通知，请查看顶部状态栏或锁屏", "success");
                      clearLiveTestTimer();
                      liveTestTimerRef.current = window.setTimeout(() => {
                        liveTestTimerRef.current = null;
                        void mobileBridge
                          .updateLiveActivity?.({
                            phase: "completed",
                            title: "AGY Remote · 流体云测试",
                            subtitle: "演示完成，实际任务运行时将自动实时更新进度",
                            shortText: "已完成",
                            tab: "hosts",
                            progress: 100,
                            indeterminate: false,
                            keepAlive: false,
                            startedAt: now,
                            autoDismissMs: 20_000,
                          })
                          .catch(() => {});
                      }, 12_000);
                    } else {
                      showToast(
                        res.reason === "notification_permission_denied"
                          ? "请先授予通知权限后再试"
                          : `发送失败：${res.reason || "未知原因"}`,
                        "error",
                      );
                    }
                    return mobileBridge.getLiveActivityStatus?.();
                  })
                  .then((status) => {
                    if (status) setLiveActivityStatus(status);
                  })
                  .finally(() => setLiveTesting(false));
              }}
              className="inline-flex h-7.5 items-center gap-1 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] transition enabled:active:scale-[0.96] disabled:opacity-45"
            >
              <Sparkles className="h-3 w-3 text-[var(--accent-brand)]" />
              <span>{liveTesting ? "发送中…" : "测试流体云"}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void mobileBridge.openLiveActivitySettings?.().then((opened) => {
                  if (!opened) {
                    showToast("请手动在系统设置 → 通知与控制中心 → 流体云中开启");
                  }
                });
              }}
              className="inline-flex h-7.5 items-center gap-1 rounded-[9px] border border-[var(--border-accent)] bg-[var(--accent-brand-soft)] px-2.5 text-[11px] font-medium text-[var(--accent-brand)] transition enabled:active:scale-[0.96]"
            >
              <Bell className="h-3 w-3" />
              <span>去开启流体云权限</span>
            </button>
          </div>
        </div>
      ) : null}

      {canRemotePush ? (
        <div className="mt-1 space-y-2.5 border-t border-[var(--border-hairline)] pt-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                后台锁屏推送（Bark）
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                切后台或锁屏时由桌面端推送，点击通知可直达自签 App
              </div>
            </div>
            <button
              type="button"
              role="switch"
              disabled={barkLoading}
              aria-checked={barkPush.barkEnabled}
              aria-label="启用 Bark 后台推送"
              onClick={() => setBarkPush((prev) => ({ ...prev, barkEnabled: !prev.barkEnabled }))}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                barkPush.barkEnabled ? "bg-[var(--accent-brand)]" : "bg-[var(--bg-active)]"
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
                  barkPush.barkEnabled ? "translate-x-[22px]" : "translate-x-[3px]"
                }`}
              />
            </button>
          </div>

          <input
            type="url"
            value={barkPush.barkUrl}
            onChange={(e) => setBarkPush((prev) => ({ ...prev, barkUrl: e.target.value }))}
            placeholder="https://api.day.app/你的Key（或自建 Bark 地址）"
            aria-label="Bark 推送 URL"
            className="h-10 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 font-mono text-[16px] text-[var(--text-primary)] placeholder:text-[13px] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus:bg-[var(--bg-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
          />

          <div className="flex items-center justify-between gap-3 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5">
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                无内容静默推送（隐私模式）
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                开启后推送正文仅发固定提醒文案，绝不携带项目名、会话标题或命令内容
              </div>
            </div>
            <button
              type="button"
              role="switch"
              disabled={barkLoading}
              aria-checked={Boolean(barkPush.privacySilentMode)}
              aria-label="无内容静默推送（隐私模式）"
              onClick={() =>
                setBarkPush((prev) => ({
                  ...prev,
                  privacySilentMode: !prev.privacySilentMode,
                }))
              }
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                barkPush.privacySilentMode ? "bg-[var(--accent-brand)]" : "bg-[var(--bg-active)]"
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-[var(--bg-surface)] shadow transition-transform ${
                  barkPush.privacySilentMode ? "translate-x-[22px]" : "translate-x-[3px]"
                }`}
              />
            </button>
          </div>

          <div className="space-y-2 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                  自托管 ntfy 推送
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  通过自建或官方 ntfy 主题推送，访问令牌留空将保留已存令牌
                </div>
              </div>
              <button
                type="button"
                role="switch"
                disabled={barkLoading}
                aria-checked={Boolean(barkPush.ntfyEnabled)}
                aria-label="启用自托管 ntfy 推送"
                onClick={() => setBarkPush((prev) => ({ ...prev, ntfyEnabled: !prev.ntfyEnabled }))}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                  barkPush.ntfyEnabled ? "bg-[var(--accent-brand)]" : "bg-[var(--bg-active)]"
                }`}
              >
                <span
                  className={`inline-block h-4.5 w-4.5 transform rounded-full bg-[var(--bg-surface)] shadow transition-transform ${
                    barkPush.ntfyEnabled ? "translate-x-[22px]" : "translate-x-[3px]"
                  }`}
                />
              </button>
            </div>

            <input
              type="url"
              value={barkPush.ntfyUrl ?? ""}
              onChange={(e) => setBarkPush((prev) => ({ ...prev, ntfyUrl: e.target.value }))}
              placeholder="https://ntfy.example.com/my-secret-topic"
              aria-label="ntfy 主题地址"
              className="h-10 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 font-mono text-[16px] text-[var(--text-primary)] placeholder:text-[13px] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
            />

            <input
              type="password"
              value={barkPush.ntfyToken ?? ""}
              onChange={(e) => setBarkPush((prev) => ({ ...prev, ntfyToken: e.target.value }))}
              placeholder="可选访问令牌（留空保留已存令牌）"
              aria-label="ntfy 访问令牌"
              className="h-10 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 font-mono text-[16px] text-[var(--text-primary)] placeholder:text-[13px] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-brand)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={barkPush.onlyWhenOffline}
                onChange={(e) =>
                  setBarkPush((prev) => ({ ...prev, onlyWhenOffline: e.target.checked }))
                }
                className="h-3.5 w-3.5 accent-[var(--accent-brand)]"
              />
              <span>仅手机离线时推送</span>
            </label>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={
                  barkTesting ||
                  (!barkPush.barkUrl.trim() && !(barkPush.ntfyUrl ?? "").trim()) ||
                  !activeHostAuthed
                }
                onClick={() => {
                  if (!activeHost?.baseUrl || !activeHostAuthed) return;
                  setBarkTesting(true);
                  const client = createApiClient({
                    baseUrl: activeHost.baseUrl,
                    token: activeHost.token,
                    e2eeHostPublicKey: activeHost.e2eePublicKey ?? null,
                    relayHostId: activeHost.relayHostId ?? null,
                  });
                  const trimmedBarkUrl = barkPush.barkUrl.trim();
                  const trimmedNtfyUrl = (barkPush.ntfyUrl ?? "").trim();
                  const trimmedNtfyToken = (barkPush.ntfyToken ?? "").trim();
                  const testPayload: {
                    barkUrl?: string;
                    ntfyUrl?: string;
                    ntfyToken?: string;
                    privacySilentMode?: boolean;
                  } = {
                    ...(trimmedBarkUrl ? { barkUrl: trimmedBarkUrl } : {}),
                    ...(trimmedNtfyUrl ? { ntfyUrl: trimmedNtfyUrl } : {}),
                    ...(trimmedNtfyToken ? { ntfyToken: trimmedNtfyToken } : {}),
                    privacySilentMode: Boolean(barkPush.privacySilentMode),
                  };
                  void client
                    .callRpc<{ ok: boolean; error?: string }>("lanWebUi:testPush", [testPayload])
                    .catch(() => client.testPushSettings(trimmedBarkUrl || undefined))
                    .then((res) => {
                      showToast(
                        res.ok ? "测试推送已发送，请留意手机通知" : res.error || "测试推送失败",
                        res.ok ? "success" : "error",
                      );
                    })
                    .catch((err) => {
                      showToast(err instanceof Error ? err.message : "测试推送失败", "error");
                    })
                    .finally(() => setBarkTesting(false));
                }}
                className="inline-flex h-8 items-center gap-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)] transition enabled:active:scale-[0.96] disabled:opacity-45"
              >
                <Send className="h-3 w-3" />
                <span>{barkTesting ? "发送中…" : "测试"}</span>
              </button>
              <button
                type="button"
                disabled={barkSaving || !activeHostAuthed}
                onClick={() => {
                  if (!activeHost?.baseUrl || !activeHostAuthed) return;
                  setBarkSaving(true);
                  const client = createApiClient({
                    baseUrl: activeHost.baseUrl,
                    token: activeHost.token,
                    e2eeHostPublicKey: activeHost.e2eePublicKey ?? null,
                    relayHostId: activeHost.relayHostId ?? null,
                  });
                  const trimmedNtfyToken = (barkPush.ntfyToken ?? "").trim();
                  void client
                    .updatePushSettings({
                      barkEnabled: barkPush.barkEnabled,
                      barkUrl: barkPush.barkUrl,
                      ntfyEnabled: Boolean(barkPush.ntfyEnabled),
                      ntfyUrl: (barkPush.ntfyUrl ?? "").trim(),
                      ...(trimmedNtfyToken ? { ntfyToken: trimmedNtfyToken } : {}),
                      privacySilentMode: Boolean(barkPush.privacySilentMode),
                      onlyWhenOffline: barkPush.onlyWhenOffline,
                      onApproval: notificationPrefs.onApproval,
                      onComplete: notificationPrefs.onComplete,
                      onError: notificationPrefs.onError,
                    })
                    .then((res) => {
                      if (res?.push) {
                        setBarkPush({
                          ...res.push,
                          ntfyEnabled: Boolean(res.push.ntfyEnabled),
                          ntfyUrl: res.push.ntfyUrl ?? "",
                          ntfyToken: "",
                          privacySilentMode: Boolean(res.push.privacySilentMode),
                        });
                      }
                      showToast("远程推送配置已保存", "success");
                    })
                    .catch((err) => {
                      showToast(err instanceof Error ? err.message : "保存失败", "error");
                    })
                    .finally(() => setBarkSaving(false));
                }}
                className="btn-cobalt inline-flex h-8 items-center rounded-[10px] px-3 text-[11.5px] font-semibold transition enabled:active:scale-[0.96] disabled:opacity-45"
              >
                <span>{barkSaving ? "保存中…" : "保存"}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
