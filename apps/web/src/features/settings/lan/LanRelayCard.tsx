import type { RelayClientState } from "@agy-desktop/shared";
import { Cloud, LogOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export interface LanRelayCardProps {
  relayState: RelayClientState | null;
  relayOnlineClientCount: number;
  onRelayStateChange: (next: RelayClientState) => void;
  onRefreshStatus: () => void;
  showToast: (msg: string, type?: "info" | "success" | "error") => void;
}

export function LanRelayCard({
  relayState,
  relayOnlineClientCount,
  onRelayStateChange,
  onRefreshStatus,
  showToast,
}: LanRelayCardProps) {
  const { t } = useTranslation();

  const [relayUrlDraft, setRelayUrlDraft] = useState(
    () => window.localStorage?.getItem("agy_relay_last_url") ?? "",
  );
  const [relayUsernameDraft, setRelayUsernameDraft] = useState(
    () => window.localStorage?.getItem("agy_relay_last_user") ?? "",
  );
  const [relayPasswordDraft, setRelayPasswordDraft] = useState("");
  const [relayHostNameDraft, setRelayHostNameDraft] = useState("");
  const [relayRegisterMode, setRelayRegisterMode] = useState(false);
  const [relayBusy, setRelayBusy] = useState(false);
  const [relayActionError, setRelayActionError] = useState<string | null>(null);
  const relayInitializedRef = useRef(false);

  useEffect(() => {
    if (relayState && !relayInitializedRef.current) {
      relayInitializedRef.current = true;
      if (relayState.relayUrl) setRelayUrlDraft(relayState.relayUrl);
      if (relayState.username) setRelayUsernameDraft(relayState.username);
      if (relayState.hostName) setRelayHostNameDraft(relayState.hostName);
    }
  }, [relayState]);

  const handleRelayLogin = async () => {
    setRelayActionError(null);
    if (!window.agyDesktop.relay) {
      const msg = "桌面端主进程尚未加载云端中继模块，请完全退出并重启 AGY Desktop 后重试。";
      setRelayActionError(msg);
      showToast(msg, "error");
      return;
    }
    const cleanUrl = relayUrlDraft.trim();
    const cleanUser = relayUsernameDraft.trim();
    if (!cleanUrl) {
      const msg = "请先手动输入中继服务器地址（例如 https://relay.example.com）";
      setRelayActionError(msg);
      showToast(msg, "error");
      return;
    }
    if (!cleanUser || !relayPasswordDraft) {
      const msg = "请填写完整的账号用户名和密码";
      setRelayActionError(msg);
      showToast(msg, "error");
      return;
    }
    setRelayBusy(true);
    try {
      window.localStorage?.setItem("agy_relay_last_url", cleanUrl);
      window.localStorage?.setItem("agy_relay_last_user", cleanUser);
      const next = await window.agyDesktop.relay.loginAndConnect({
        relayUrl: cleanUrl,
        username: cleanUser,
        password: relayPasswordDraft,
        hostName: relayHostNameDraft || undefined,
        register: relayRegisterMode,
        autoConnect: true,
      });
      onRelayStateChange(next);
      setRelayPasswordDraft("");
      setRelayActionError(null);
      showToast("已连接云端中继，手机端登录后即可直连本机", "success");
      onRefreshStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setRelayActionError(msg);
      showToast(msg, "error");
    } finally {
      setRelayBusy(false);
    }
  };

  const handleRelayConnect = async () => {
    if (!window.agyDesktop.relay) return;
    setRelayBusy(true);
    try {
      const next = await window.agyDesktop.relay.connect();
      onRelayStateChange(next);
      showToast("已重连云端中继", "success");
      onRefreshStatus();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRelayBusy(false);
    }
  };

  const handleRelayDisconnect = async () => {
    if (!window.agyDesktop.relay) return;
    setRelayBusy(true);
    try {
      const next = await window.agyDesktop.relay.disconnect();
      onRelayStateChange(next);
      showToast("已断开云端中继连接", "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRelayBusy(false);
    }
  };

  const handleRelayLogout = async () => {
    if (!window.agyDesktop.relay) return;
    setRelayBusy(true);
    try {
      const next = await window.agyDesktop.relay.logout();
      onRelayStateChange(next);
      setRelayPasswordDraft("");
      showToast("已退出云端中继账号", "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRelayBusy(false);
    }
  };

  const handleToggleRequireE2ee = async (checked: boolean) => {
    setRelayBusy(true);
    try {
      const next = await window.agyDesktop.relay.setRequireE2ee(checked);
      onRelayStateChange(next);
      showToast(checked ? "已强制云端中继仅接受 E2EE 密文请求" : "已关闭强制 E2EE", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRelayBusy(false);
    }
  };

  const handleRotateE2eeKey = async () => {
    setRelayBusy(true);
    try {
      const next = await window.agyDesktop.relay.rotateE2eeKey();
      onRelayStateChange(next);
      showToast(`已轮换 E2EE 密钥（新指纹：${next.e2eeFingerprint ?? ""}）`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRelayBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
          <Cloud className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>云端中继（Relay 登录直连）</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
              relayState?.status === "connected"
                ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                : relayState?.status === "error"
                  ? "bg-[var(--status-error)]/15 text-[var(--status-error)]"
                  : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
            }`}
          >
            {relayState?.status === "connected"
              ? "已连接云端"
              : relayState?.status === "connecting" || relayState?.status === "reconnecting"
                ? "连接中…"
                : relayState?.status === "error"
                  ? "连接异常"
                  : "未连接"}
          </span>
          {relayOnlineClientCount > 0 && (
            <span className="rounded-full bg-[var(--status-info-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--status-info)]">
              {t("lanRelayOnlineClientsBadge", { count: relayOnlineClientCount })}
            </span>
          )}
        </div>

        {relayState?.loggedIn ? (
          <div className="flex items-center gap-1.5">
            {relayState.status === "connected" ? (
              <button
                type="button"
                disabled={relayBusy}
                onClick={() => void handleRelayDisconnect()}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2.5 py-1 text-[11px] font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/20 disabled:opacity-50"
              >
                断开中继
              </button>
            ) : (
              <button
                type="button"
                disabled={relayBusy}
                onClick={() => void handleRelayConnect()}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
              >
                重新连接
              </button>
            )}
            <button
              type="button"
              disabled={relayBusy}
              onClick={() => void handleRelayLogout()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <LogOut className="h-3 w-3" />
              <span>退出</span>
            </button>
          </div>
        ) : null}
      </div>

      <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
        连接你自建的 AGY Relay 中继（支持自有域名 HTTPS）后，手机端无需 VPN / 局域网 /
        配对码，登录同一账号即可直接发现并控制本机。
      </p>

      {relayState?.loggedIn ? (
        <div className="mt-3 grid grid-cols-1 gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs sm:grid-cols-3">
          <div className="min-w-0">
            <div className="text-[10.5px] text-[var(--text-muted)]">中继服务器</div>
            <div className="mt-0.5 truncate font-mono text-[var(--text-primary)]">
              {relayState.relayUrl}
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[10.5px] text-[var(--text-muted)]">当前账号</div>
            <div className="mt-0.5 truncate font-medium text-[var(--text-primary)]">
              {relayState.username}
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[10.5px] text-[var(--text-muted)]">本机名称 / ID</div>
            <div className="mt-0.5 truncate font-mono text-[var(--text-primary)]">
              {relayState.hostName} ({relayState.hostId.slice(0, 12)})
            </div>
          </div>
          <div className="col-span-full flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
            <div className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
              <span className="rounded bg-[var(--status-success-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--status-success)]">
                E2EE P-256
              </span>
              <span>
                安全指纹：
                <strong className="font-mono text-[var(--text-primary)]">
                  {relayState.e2eeFingerprint || "初始化中…"}
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={Boolean(relayState.requireE2ee)}
                  disabled={relayBusy}
                  onChange={(e) => void handleToggleRequireE2ee(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[var(--accent-neutral)]"
                />
                <span>强制仅密文</span>
              </label>
              <button
                type="button"
                disabled={relayBusy}
                onClick={() => void handleRotateE2eeKey()}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                轮换密钥
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[11px]">
            <span className="text-[var(--text-secondary)]">中继服务器地址</span>
            <input
              type="url"
              value={relayUrlDraft}
              onChange={(e) => {
                setRelayUrlDraft(e.target.value);
                if (relayActionError) setRelayActionError(null);
              }}
              placeholder="例如 https://relay.example.com"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]/60 focus:border-[var(--border-strong)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px]">
            <span className="text-[var(--text-secondary)]">本机名称（手机端展示）</span>
            <input
              type="text"
              value={relayHostNameDraft}
              onChange={(e) => setRelayHostNameDraft(e.target.value)}
              placeholder="家里 Win-PC / 公司 Mac"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px]">
            <span className="text-[var(--text-secondary)]">账号用户名</span>
            <input
              type="text"
              value={relayUsernameDraft}
              onChange={(e) => setRelayUsernameDraft(e.target.value)}
              placeholder="ren"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px]">
            <span className="text-[var(--text-secondary)]">密码</span>
            <input
              type="password"
              value={relayPasswordDraft}
              onChange={(e) => setRelayPasswordDraft(e.target.value)}
              placeholder="至少 6 位密码"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={relayRegisterMode}
                onChange={(e) => setRelayRegisterMode(e.target.checked)}
                className="accent-[var(--accent-neutral)]"
              />
              <span>首次使用，注册新账号</span>
            </label>
            <button
              type="button"
              disabled={relayBusy}
              onClick={() => void handleRelayLogin()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              <Cloud className="h-3.5 w-3.5" />
              <span>
                {relayBusy
                  ? "正在连接云端…"
                  : relayRegisterMode
                    ? "注册并连接云端"
                    : "登录并连接云端"}
              </span>
            </button>
          </div>
        </div>
      )}

      {relayActionError || relayState?.lastError ? (
        <p className="mt-2 text-[11px] text-[var(--status-error)]">
          {relayActionError ?? relayState?.lastError}
        </p>
      ) : null}
    </div>
  );
}
