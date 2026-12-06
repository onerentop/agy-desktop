import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_PROFILE,
  type LongTermMemoryBudget,
  type LongTermMemoryConfig,
  type LongTermMemoryTestResult,
  type MemoryBotProfile,
  type Project,
  resolveBotBankId,
  resolveProjectBankId,
} from "@agy-desktop/shared";
import {
  Bot,
  Brain,
  CheckCircle2,
  FolderGit2,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  XCircle,
} from "lucide-react";
import { type KeyboardEvent, lazy, Suspense, useEffect, useState } from "react";
import { showToast } from "../../components/ToastHost.tsx";
import { useMobileStore } from "../../stores/mobileStore.ts";

const LazyBotProfileSheet = lazy(() => import("./BotProfileSheet.tsx"));
const LazyBotMemorySheet = lazy(() => import("./BotMemorySheet.tsx"));

interface LongTermMemoryCardProps {
  activeHostAuthed: boolean;
}

export function LongTermMemoryCard({ activeHostAuthed }: LongTermMemoryCardProps) {
  const ltmConfig = useMobileStore((s) => s.longTermMemoryConfig);
  const projects = useMobileStore((s) => s.projects);
  const allowRemoteFullAccess = useMobileStore((s) => s.allowRemoteFullAccess);
  const updateLongTermMemoryConfig = useMobileStore((s) => s.updateLongTermMemoryConfig);
  const updateProjectMemorySettings = useMobileStore((s) => s.updateProjectMemorySettings);
  const testLongTermMemoryConnection = useMobileStore((s) => s.testLongTermMemoryConnection);
  const getLongTermMemorySecretState = useMobileStore((s) => s.getLongTermMemorySecretState);
  const saveLongTermMemoryApiKey = useMobileStore((s) => s.saveLongTermMemoryApiKey);
  const clearLongTermMemoryApiKey = useMobileStore((s) => s.clearLongTermMemoryApiKey);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<LongTermMemoryTestResult | null>(null);
  const [endpointOpen, setEndpointOpen] = useState(false);
  const [baseUrlDraft, setBaseUrlDraft] = useState("");
  const [bankPrefixDraft, setBankPrefixDraft] = useState("agy");
  const [timeoutDraft, setTimeoutDraft] = useState("8000");
  const [budgetDraft, setBudgetDraft] = useState<LongTermMemoryBudget>("mid");
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [hasApiKey, setHasApiKey] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [editorTarget, setEditorTarget] = useState<MemoryBotProfile | "new" | null>(null);
  const [memoryTarget, setMemoryTarget] = useState<
    { kind: "bot"; bot: MemoryBotProfile } | { kind: "project"; project: Project } | null
  >(null);

  const cfg: LongTermMemoryConfig = ltmConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;

  useEffect(() => {
    setBaseUrlDraft(cfg.baseUrl);
    setBankPrefixDraft(cfg.bankPrefix || "agy");
    setTimeoutDraft(String(cfg.recallTimeoutMs));
    setBudgetDraft(cfg.recallBudget);
  }, [cfg.baseUrl, cfg.bankPrefix, cfg.recallTimeoutMs, cfg.recallBudget]);

  useEffect(() => {
    if (!activeHostAuthed || !endpointOpen) return;
    let active = true;
    void getLongTermMemorySecretState()
      .then((res) => {
        if (active) setHasApiKey(Boolean(res?.hasApiKey));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeHostAuthed, endpointOpen, getLongTermMemorySecretState]);

  if (!activeHostAuthed) return null;

  const bots = cfg.bots.length > 0 ? cfg.bots : [DEFAULT_MEMORY_BOT_PROFILE];
  const activeProjects = projects.filter((p) => !p.archived);
  const canEdit = allowRemoteFullAccess;
  const prefix = cfg.bankPrefix || "agy";

  const handlePatchLtm = async (key: string, patch: Partial<LongTermMemoryConfig>) => {
    if (!canEdit) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    setBusyKey(key);
    try {
      await updateLongTermMemoryConfig(patch);
      showToast("长期记忆设置已同步到宿主", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleBot = async (bot: MemoryBotProfile) => {
    const nextBots = bots.map((b) =>
      b.id === bot.id ? { ...b, memoryEnabled: !b.memoryEnabled, updatedAt: Date.now() } : b,
    );
    await handlePatchLtm(`bot:${bot.id}`, { bots: nextBots });
  };

  const handlePatchProject = async (
    proj: Project,
    patch: { longTermMemoryEnabled?: boolean; shareBotMemory?: boolean },
  ) => {
    if (!canEdit) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    setBusyKey(`proj:${proj.id}`);
    try {
      await updateProjectMemorySettings(proj.id, patch);
      showToast(`已更新「${proj.name}」长期记忆开关`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const targetUrl = endpointOpen
        ? baseUrlDraft.trim() || cfg.baseUrl.trim()
        : cfg.baseUrl.trim();
      const draftKey = endpointOpen ? apiKeyDraft.trim() : "";
      const override =
        endpointOpen && (targetUrl !== cfg.baseUrl.trim() || draftKey.length > 0)
          ? {
              ...(targetUrl ? { baseUrl: targetUrl } : {}),
              ...(draftKey ? { apiKey: draftKey } : {}),
            }
          : undefined;
      const res = await testLongTermMemoryConnection(override);
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        status: null,
        latencyMs: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveEndpoint = async () => {
    const parsedTimeout = Number.parseInt(timeoutDraft, 10);
    const safeTimeout = Number.isFinite(parsedTimeout)
      ? Math.max(300, Math.min(30_000, parsedTimeout))
      : cfg.recallTimeoutMs;
    await handlePatchLtm("endpoint", {
      baseUrl: baseUrlDraft.trim(),
      bankPrefix: bankPrefixDraft.trim() || "agy",
      recallTimeoutMs: safeTimeout,
      recallBudget: budgetDraft,
    });
  };

  const handleSaveApiKey = async () => {
    if (!canEdit) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    const token = apiKeyDraft.trim();
    if (!token) return;
    setSavingKey(true);
    try {
      const res = await saveLongTermMemoryApiKey(token);
      setHasApiKey(Boolean(res?.hasApiKey));
      setApiKeyDraft("");
      showToast("API Key 已在宿主加密保存", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingKey(false);
    }
  };

  const handleClearApiKey = async () => {
    if (!canEdit) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    setSavingKey(true);
    try {
      const res = await clearLongTermMemoryApiKey();
      setHasApiKey(Boolean(res?.hasApiKey));
      showToast("已清除宿主保存的 API Key", "default");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingKey(false);
    }
  };

  const handleEndpointKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      void handleSaveEndpoint();
    }
  };

  const effectiveTestUrl = endpointOpen
    ? baseUrlDraft.trim() || cfg.baseUrl.trim()
    : cfg.baseUrl.trim();

  return (
    <section id="mobile-ltm-card" className="porcelain-card space-y-3 rounded-[16px] p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
            <Brain className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold text-[var(--text-primary)]">
              长期记忆（Hindsight）
            </div>
            <div className="truncate font-mono text-[11px] text-[var(--text-muted)]">
              {cfg.baseUrl.trim() ? cfg.baseUrl.trim() : "未在桌面端配置远程地址"}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-expanded={endpointOpen}
            aria-label="编辑 Hindsight 远端连接配置"
            onClick={() => setEndpointOpen((v) => !v)}
            className={`inline-flex h-10 shrink-0 items-center gap-1 rounded-[10px] border px-2.5 text-[12px] font-medium transition-colors enabled:active:scale-[0.96] ${
              endpointOpen
                ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>连接</span>
          </button>

          <button
            type="button"
            disabled={testing || !effectiveTestUrl}
            onClick={() => void handleTest()}
            aria-label="测试 Hindsight 连接"
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${testing ? "animate-spin" : ""}`} />
            <span>测速</span>
          </button>
        </div>
      </div>

      {endpointOpen ? (
        <div className="space-y-2.5 rounded-[13px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
          <div>
            <label
              htmlFor="mobile-ltm-base-url"
              className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
            >
              Hindsight 服务地址（Base URL）
            </label>
            <input
              id="mobile-ltm-base-url"
              type="url"
              disabled={!canEdit || busyKey === "endpoint"}
              value={baseUrlDraft}
              onChange={(e) => setBaseUrlDraft(e.target.value)}
              onKeyDown={handleEndpointKeyDown}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="https://hindsight.your-server.com"
              className="w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] disabled:opacity-55"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="mobile-ltm-prefix"
                className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
              >
                Bank 前缀
              </label>
              <input
                id="mobile-ltm-prefix"
                type="text"
                disabled={!canEdit || busyKey === "endpoint"}
                value={bankPrefixDraft}
                onChange={(e) => setBankPrefixDraft(e.target.value)}
                onKeyDown={handleEndpointKeyDown}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="agy"
                className="w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] disabled:opacity-55"
              />
            </div>

            <div>
              <label
                htmlFor="mobile-ltm-timeout"
                className="mb-1 block text-[11.5px] font-medium text-[var(--text-secondary)]"
              >
                召回超时（ms）
              </label>
              <input
                id="mobile-ltm-timeout"
                type="number"
                inputMode="numeric"
                min={300}
                max={30000}
                step={500}
                disabled={!canEdit || busyKey === "endpoint"}
                value={timeoutDraft}
                onChange={(e) => setTimeoutDraft(e.target.value)}
                onKeyDown={handleEndpointKeyDown}
                className="w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] disabled:opacity-55"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">
              默认检索深度
            </span>
            <div className="flex items-center gap-1">
              {(["low", "mid", "high"] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  disabled={!canEdit || busyKey === "endpoint"}
                  aria-pressed={budgetDraft === level}
                  onClick={() => setBudgetDraft(level)}
                  className={`min-h-[34px] rounded-full border px-2.5 font-mono text-[11px] font-medium transition-colors enabled:active:scale-[0.96] disabled:opacity-45 ${
                    budgetDraft === level
                      ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand-text)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>
          </div>

          {/* API Key (Encrypted in Host SecretStore) */}
          <div className="border-t border-[var(--border-hairline)] pt-2.5">
            <div className="mb-1 flex items-center justify-between gap-2">
              <label
                htmlFor="mobile-ltm-api-key"
                className="flex items-center gap-1 text-[11.5px] font-medium text-[var(--text-secondary)]"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>API Key（纯 Token）</span>
              </label>
              <span
                className={`inline-flex items-center gap-1 text-[10.5px] ${
                  hasApiKey ? "text-[var(--status-success-fg)]" : "text-[var(--text-muted)]"
                }`}
              >
                <ShieldCheck className="h-3 w-3" />
                <span>{hasApiKey ? "宿主已加密保存" : "可选"}</span>
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                id="mobile-ltm-api-key"
                type="password"
                disabled={!canEdit || savingKey}
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder={hasApiKey ? "••••••••（重新输入可覆盖）" : "粘贴 Bearer Token"}
                className="h-10 min-w-0 flex-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 font-mono text-[16px] text-[var(--text-primary)] outline-none transition-colors focus:border-[var(--border-accent)] disabled:opacity-55"
              />
              <button
                type="button"
                disabled={!canEdit || savingKey || !apiKeyDraft.trim()}
                onClick={() => void handleSaveApiKey()}
                className="inline-flex h-10 shrink-0 items-center justify-center rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-40"
              >
                存密钥
              </button>
              {hasApiKey ? (
                <button
                  type="button"
                  disabled={!canEdit || savingKey}
                  onClick={() => void handleClearApiKey()}
                  className="inline-flex h-10 shrink-0 items-center justify-center rounded-[10px] border border-[var(--status-error-border)] bg-[var(--status-error-soft)] px-2.5 text-[12px] font-medium text-[var(--status-error-fg)] transition-colors enabled:active:scale-[0.96] disabled:opacity-40"
                >
                  清除
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEndpointOpen(false)}
              className="inline-flex h-10 items-center justify-center rounded-[10px] px-3 text-[12.5px] font-medium text-[var(--text-secondary)] enabled:active:scale-[0.96]"
            >
              收起
            </button>
            <button
              type="button"
              disabled={!canEdit || busyKey === "endpoint"}
              onClick={() => void handleSaveEndpoint()}
              className="inline-flex h-10 items-center justify-center rounded-[10px] bg-[var(--accent-cta-bg)] px-4 text-[12.5px] font-semibold text-[var(--accent-cta-fg)] transition-opacity enabled:active:scale-[0.96] disabled:opacity-45"
            >
              保存连接配置
            </button>
          </div>
        </div>
      ) : null}

      {testResult ? (
        <div
          aria-live="polite"
          className={`flex items-center gap-1.5 rounded-[10px] px-3 py-2 text-[12px] ${
            testResult.ok
              ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
              : "bg-[var(--status-error-soft)] text-[var(--status-error-fg)]"
          }`}
        >
          {testResult.ok ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>
                连接成功 · {testResult.latencyMs}ms ({testResult.version ?? "ok"})
              </span>
            </>
          ) : (
            <>
              <XCircle className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{testResult.error || "连接失败"}</span>
            </>
          )}
        </div>
      ) : null}

      {!canEdit ? (
        <div className="flex items-center gap-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-[11.5px] text-[var(--text-muted)]">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          <span>当前为只读模式，请在桌面端开启「远程完整控制」后在手机切换开关。</span>
        </div>
      ) : null}

      {/* L0 Master & Core Policy Switches */}
      <div className="space-y-1.5">
        <button
          type="button"
          disabled={!canEdit || busyKey === "global"}
          aria-pressed={cfg.enabled}
          onClick={() => void handlePatchLtm("global", { enabled: !cfg.enabled })}
          className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-left transition-colors enabled:active:scale-[0.96] disabled:opacity-55"
        >
          <div>
            <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
              全局长期记忆总开关
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              控制远程 Hindsight 读写与动态 MCP 工具总闸
            </div>
          </div>
          <span
            className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              cfg.enabled
                ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                : "bg-[var(--bg-active)] text-[var(--text-muted)]"
            }`}
          >
            {cfg.enabled ? "已开启" : "已关闭"}
          </span>
        </button>

        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              ["autoRecall", "自动召回"],
              ["autoRetain", "异步沉淀"],
              ["mcpToolsEnabled", "MCP 工具"],
            ] as const
          ).map(([field, label]) => {
            const active = cfg[field];
            return (
              <button
                key={field}
                type="button"
                disabled={!canEdit || busyKey === field}
                aria-pressed={active}
                onClick={() => void handlePatchLtm(field, { [field]: !active })}
                className={`flex min-h-[40px] items-center justify-center rounded-[10px] border px-2 text-[11.5px] font-medium transition-colors enabled:active:scale-[0.96] disabled:opacity-50 ${
                  active
                    ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* L1 Bots Memory Switches & Persona Editor */}
      <div className="border-t border-[var(--border-hairline)] pt-2.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <Bot className="h-3.5 w-3.5" />
            <span>Bots 助理与人设（{bots.length}）</span>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!canEdit) {
                showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
                return;
              }
              setEditorTarget("new");
            }}
            className="inline-flex h-10 shrink-0 items-center gap-1 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96]"
          >
            <Plus className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
            <span>新建 Bot</span>
          </button>
        </div>
        <div className="space-y-1.5">
          {bots.map((bot) => {
            const bankId = resolveBotBankId(bot, prefix);
            return (
              <div
                key={bot.id}
                className="flex min-h-[48px] w-full items-center justify-between gap-2 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                      {bot.name}
                    </span>
                    {bot.isDefault ? (
                      <span className="shrink-0 rounded-full bg-[var(--accent-brand-soft)] px-1.5 py-[1px] text-[10px] font-semibold text-[var(--accent-brand-text)]">
                        默认
                      </span>
                    ) : null}
                  </div>
                  <div className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                    {bankId}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={`检索与管理 ${bot.name} 记忆`}
                    onClick={() => setMemoryTarget({ kind: "bot", bot })}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96]"
                  >
                    <Brain className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`编辑 ${bot.name} 人设`}
                    onClick={() => {
                      if (!canEdit) {
                        showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
                        return;
                      }
                      setEditorTarget(bot);
                    }}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!canEdit || busyKey === `bot:${bot.id}`}
                    aria-pressed={bot.memoryEnabled}
                    onClick={() => void handleToggleBot(bot)}
                    className={`min-h-[40px] shrink-0 rounded-full px-3 text-[11.5px] font-semibold transition-colors enabled:active:scale-[0.96] disabled:opacity-55 ${
                      bot.memoryEnabled
                        ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                        : "bg-[var(--bg-active)] text-[var(--text-muted)]"
                    }`}
                  >
                    {bot.memoryEnabled ? "开启" : "关闭"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* L2 Project Memory Switches */}
      {activeProjects.length > 0 ? (
        <div className="border-t border-[var(--border-hairline)] pt-2.5">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <FolderGit2 className="h-3.5 w-3.5" />
            <span>项目独立长期记忆（{activeProjects.length}）</span>
          </div>
          <div className="space-y-1.5">
            {activeProjects.map((proj) => {
              const bankId = resolveProjectBankId(proj, prefix);
              const enabled = Boolean(proj.longTermMemoryEnabled);
              const shareBot = Boolean(proj.shareBotMemory);
              return (
                <div
                  key={proj.id}
                  className="rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                        {proj.name}
                      </div>
                      <div className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                        {bankId}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={`检索与管理 ${proj.name} 记忆`}
                        onClick={() => setMemoryTarget({ kind: "project", project: proj })}
                        className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96]"
                      >
                        <Brain className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit || busyKey === `proj:${proj.id}`}
                        aria-pressed={enabled}
                        onClick={() =>
                          void handlePatchProject(proj, { longTermMemoryEnabled: !enabled })
                        }
                        className={`min-h-[40px] shrink-0 rounded-full px-3 text-[11.5px] font-semibold transition-colors enabled:active:scale-[0.96] disabled:opacity-50 ${
                          enabled
                            ? "bg-[var(--status-success-soft)] text-[var(--status-success-fg)]"
                            : "bg-[var(--bg-active)] text-[var(--text-muted)]"
                        }`}
                      >
                        {enabled ? "已开启" : "已关闭"}
                      </button>
                    </div>
                  </div>
                  {enabled ? (
                    <button
                      type="button"
                      disabled={!canEdit || busyKey === `proj:${proj.id}`}
                      aria-pressed={shareBot}
                      onClick={() => void handlePatchProject(proj, { shareBotMemory: !shareBot })}
                      className="mt-2 flex min-h-[36px] w-full items-center justify-between rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11px] text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-50"
                    >
                      <span>只读共享默认 Bot 偏好</span>
                      <span
                        className={
                          shareBot
                            ? "font-semibold text-[var(--accent-brand)]"
                            : "text-[var(--text-muted)]"
                        }
                      >
                        {shareBot ? "已共享" : "未开启"}
                      </span>
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
      {editorTarget ? (
        <Suspense fallback={null}>
          <LazyBotProfileSheet target={editorTarget} onClose={() => setEditorTarget(null)} />
        </Suspense>
      ) : null}

      {memoryTarget ? (
        <Suspense fallback={null}>
          {memoryTarget.kind === "bot" ? (
            <LazyBotMemorySheet bot={memoryTarget.bot} onClose={() => setMemoryTarget(null)} />
          ) : (
            <LazyBotMemorySheet
              project={memoryTarget.project}
              onClose={() => setMemoryTarget(null)}
            />
          )}
        </Suspense>
      ) : null}
    </section>
  );
}
