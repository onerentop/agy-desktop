import {
  type BotChannelKind,
  type BotGatewayConfig,
  type BotGatewayStatus,
  DEFAULT_MEMORY_BOT_PROFILE,
  type MemoryBotProfile,
} from "@agy-desktop/shared";
import { Bot, CheckCircle2, Loader2, RefreshCw, Send, Shield, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export function BotChannelsSection() {
  const { i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const allProjects = useAppStore((s) => s.allProjects);
  const ltmBots = useAppStore((s) => s.config.longTermMemory?.bots);
  const showToast = useAppStore((s) => s.showToast);

  const memoryBots = useMemo<MemoryBotProfile[]>(
    () => (ltmBots && ltmBots.length > 0 ? ltmBots : [DEFAULT_MEMORY_BOT_PROFILE]),
    [ltmBots],
  );

  const [config, setConfig] = useState<BotGatewayConfig | null>(null);
  const [status, setStatus] = useState<BotGatewayStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [testingKind, setTestingKind] = useState<BotChannelKind | null>(null);
  const [tgAllowedInput, setTgAllowedInput] = useState("");
  const [fsAllowedInput, setFsAllowedInput] = useState("");
  const loadSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadSeqRef.current += 1;
    };
  }, []);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    try {
      const [cfg, st] = await Promise.all([
        window.agyDesktop.bots.getConfig(),
        window.agyDesktop.bots.getStatus(),
      ]);
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setConfig(cfg);
      setStatus(st);
      setTgAllowedInput(cfg.telegram.allowedChatIds.join(", "));
      setFsAllowedInput(cfg.feishu.allowedChatIds.join(", "));
    } catch (err) {
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  }, [showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const parseCsv = (raw: string): string[] =>
    raw
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSave = async (): Promise<boolean> => {
    if (!config) return false;
    setSaving(true);
    try {
      const updated = await window.agyDesktop.bots.updateConfig({
        telegram: {
          ...config.telegram,
          allowedChatIds: parseCsv(tgAllowedInput),
        },
        feishu: {
          ...config.feishu,
          allowedChatIds: parseCsv(fsAllowedInput),
        },
      });
      if (!mountedRef.current) return false;
      setConfig(updated);
      const st = await window.agyDesktop.bots.getStatus();
      if (!mountedRef.current) return false;
      setStatus(st);
      showToast(isZh ? "IM Bot 通道配置已保存" : "Bot channel configuration saved", "success");
      return true;
    } catch (err) {
      if (mountedRef.current) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
      return false;
    } finally {
      if (mountedRef.current) {
        setSaving(false);
      }
    }
  };

  const handleTest = async (kind: BotChannelKind) => {
    if (testingKind) return;
    setTestingKind(kind);
    try {
      const saved = await handleSave();
      if (!saved) return;
      const res = await window.agyDesktop.bots.testChannel(kind);
      if (!mountedRef.current) return;
      const st = await window.agyDesktop.bots.getStatus();
      if (!mountedRef.current) return;
      setStatus(st);
      showToast(res.message, res.ok ? "success" : "error");
    } catch (err) {
      if (mountedRef.current) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    } finally {
      if (mountedRef.current) {
        setTestingKind(null);
      }
    }
  };

  if (!config) {
    return (
      <div className="flex items-center justify-center py-10 text-xs text-[var(--text-muted)]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        <span>{isZh ? "加载 Bot 网关配置…" : "Loading Bot Gateway…"}</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Bot className="h-4 w-4 text-[var(--text-secondary)]" />
          <div>
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              {isZh ? "统一双向 IM Bot 通道网关" : "Unified Two-Way IM Bot Gateway"}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              {isZh
                ? "白名单群聊/私聊远程派活并自动路由至指定项目会话（默认关闭，仅白名单 Chat ID 可触发）"
                : "Route allowlisted Telegram / Feishu messages into project sessions"}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <RefreshCw className="h-3 w-3" />
          <span>{isZh ? "刷新" : "Refresh"}</span>
        </button>
      </div>

      {/* Telegram Card */}
      <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-[var(--text-primary)]">Telegram Bot</span>
            {status?.telegram.connected ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10.5px] text-[var(--status-success)]">
                <CheckCircle2 className="h-3 w-3" />
                <span>{isZh ? "已连接" : "Connected"}</span>
              </span>
            ) : status?.telegram.lastError ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-error)]/15 px-2 py-0.5 text-[10.5px] text-[var(--status-error)]">
                <XCircle className="h-3 w-3" />
                <span className="max-w-[180px] truncate">{status.telegram.lastError}</span>
              </span>
            ) : null}
          </div>
          <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={config.telegram.enabled}
              onChange={(e) =>
                setConfig({
                  ...config,
                  telegram: { ...config.telegram, enabled: e.target.checked },
                })
              }
            />
            <span>{isZh ? "启用长轮询" : "Enable Polling"}</span>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">Bot Token</span>
            <input
              type="password"
              value={config.telegram.botToken}
              onChange={(e) =>
                setConfig({
                  ...config,
                  telegram: { ...config.telegram, botToken: e.target.value },
                })
              }
              placeholder="123456:ABC-DEF..."
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">
              {isZh ? "默认派活项目" : "Default Project"}
            </span>
            <select
              value={config.telegram.defaultProjectId ?? ""}
              onChange={(e) =>
                setConfig({
                  ...config,
                  telegram: {
                    ...config.telegram,
                    defaultProjectId: e.target.value || null,
                  },
                })
              }
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
            >
              <option value="">{isZh ? "（全局会话）" : "(Global)"}</option>
              {allProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-col gap-1">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">
              {isZh ? "默认绑定 Bot（可选）" : "Default Bot (Optional)"}
            </span>
            <select
              value={config.telegram.defaultBotId ?? ""}
              onChange={(e) =>
                setConfig({
                  ...config,
                  telegram: {
                    ...config.telegram,
                    defaultBotId: e.target.value || null,
                  },
                })
              }
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
            >
              <option value="">{isZh ? "（跟随默认路由）" : "(Default Routing)"}</option>
              {memoryBots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <span className="text-[11px] text-[var(--text-muted)]">
            {isZh
              ? "在群/私聊中可发送 /bot list 或 /bot <名称> 随时切换 Bot"
              : "Send /bot list or /bot <name> in group/DM anytime to switch Bots"}
          </span>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-2">
          <label className="flex min-w-[240px] flex-1 flex-col gap-1 text-xs">
            <span className="flex items-center gap-1 text-[var(--text-secondary)]">
              <Shield className="h-3 w-3" />
              <span>{isZh ? "允许的 Chat ID（逗号分隔）" : "Allowed Chat IDs (CSV)"}</span>
            </span>
            <input
              type="text"
              value={tgAllowedInput}
              onChange={(e) => setTgAllowedInput(e.target.value)}
              placeholder="-100123456, 987654321"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <button
            type="button"
            disabled={testingKind === "telegram"}
            onClick={() => void handleTest("telegram")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-50"
          >
            {testingKind === "telegram" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            <span>{isZh ? "测试 Telegram" : "Test Telegram"}</span>
          </button>
        </div>
      </div>

      {/* Feishu Card */}
      <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            {isZh ? "飞书 / Lark Bot" : "Feishu / Lark Bot"}
          </span>
          <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={config.feishu.enabled}
              onChange={(e) =>
                setConfig({
                  ...config,
                  feishu: { ...config.feishu, enabled: e.target.checked },
                })
              }
            />
            <span>{isZh ? "启用飞书通道" : "Enable Feishu"}</span>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">Webhook URL</span>
            <input
              type="text"
              value={config.feishu.webhookUrl}
              onChange={(e) =>
                setConfig({
                  ...config,
                  feishu: { ...config.feishu, webhookUrl: e.target.value },
                })
              }
              placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">Verification Token</span>
            <input
              type="password"
              value={config.feishu.verificationToken}
              onChange={(e) =>
                setConfig({
                  ...config,
                  feishu: { ...config.feishu, verificationToken: e.target.value },
                })
              }
              placeholder="optional callback verification token"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
        </div>

        <div className="flex flex-col gap-1">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">
              {isZh ? "默认绑定 Bot（可选）" : "Default Bot (Optional)"}
            </span>
            <select
              value={config.feishu.defaultBotId ?? ""}
              onChange={(e) =>
                setConfig({
                  ...config,
                  feishu: {
                    ...config.feishu,
                    defaultBotId: e.target.value || null,
                  },
                })
              }
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
            >
              <option value="">{isZh ? "（跟随默认路由）" : "(Default Routing)"}</option>
              {memoryBots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <span className="text-[11px] text-[var(--text-muted)]">
            {isZh
              ? "在群/私聊中可发送 /bot list 或 /bot <名称> 随时切换 Bot"
              : "Send /bot list or /bot <name> in group/DM anytime to switch Bots"}
          </span>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-2">
          <label className="flex min-w-[240px] flex-1 flex-col gap-1 text-xs">
            <span className="flex items-center gap-1 text-[var(--text-secondary)]">
              <Shield className="h-3 w-3" />
              <span>{isZh ? "允许的 Chat ID（逗号分隔）" : "Allowed Chat IDs (CSV)"}</span>
            </span>
            <input
              type="text"
              value={fsAllowedInput}
              onChange={(e) => setFsAllowedInput(e.target.value)}
              placeholder="oc_xxx, oc_yyy"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <button
            type="button"
            disabled={testingKind === "feishu"}
            onClick={() => void handleTest("feishu")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-50"
          >
            {testingKind === "feishu" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            <span>{isZh ? "发送飞书测试" : "Test Feishu"}</span>
          </button>
        </div>

        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[11px] text-[var(--text-muted)]">
          {isZh
            ? "飞书事件订阅回调端点：POST /api/bots/feishu/webhook（开启 LAN WebUI / Tunnel 后填入飞书开放平台，AI 回复完成后将自动回传原群聊）"
            : "Feishu Webhook Endpoint: POST /api/bots/feishu/webhook (available when LAN WebUI / Tunnel is enabled; AI replies auto-send back to the originating chat)"}
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-4 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          <span>{isZh ? "保存通道配置" : "Save Bot Config"}</span>
        </button>
      </div>
    </div>
  );
}
