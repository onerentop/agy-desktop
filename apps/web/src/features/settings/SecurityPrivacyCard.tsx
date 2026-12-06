import {
  type CustomSecretMeta,
  DEFAULT_SECURITY_PRIVACY_CONFIG,
  type ModelPricingSyncState,
  type OutboundRedactionTestResult,
  type OutboundSecretAction,
  type SecurityPrivacyConfig,
} from "@agy-desktop/shared";
import {
  Coins,
  EyeOff,
  FlaskConical,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAppStore } from "../../stores/appStore.ts";

const REDACTION_ACTIONS: Array<{
  value: OutboundSecretAction;
  label: string;
  hint: string;
}> = [
  { value: "redact", label: "自动脱敏替换", hint: "发送前替换为占位符，返回后自动回填还原" },
  { value: "warn", label: "仅记录告警", hint: "允许发送，但记录审计告警以便事后排查" },
  { value: "block", label: "拦截不发送", hint: "命中敏感密钥时直接阻断本次出站请求" },
];

function formatSyncTime(ts: number | null): string {
  if (!ts) return "尚未同步";
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return String(ts);
  }
}

export function SecurityPrivacyCard() {
  const config = useAppStore((s) => s.config);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const showToast = useAppStore((s) => s.showToast);

  const securityPrivacy: SecurityPrivacyConfig =
    config.securityPrivacy ?? DEFAULT_SECURITY_PRIVACY_CONFIG;

  const [savingPatch, setSavingPatch] = useState(false);

  // Custom secrets state
  const [secretLabel, setSecretLabel] = useState("");
  const [secretValue, setSecretValue] = useState("");
  const [addingSecret, setAddingSecret] = useState(false);
  const [removingSecretId, setRemovingSecretId] = useState<string | null>(null);

  // Outbound redaction test state
  const [testInput, setTestInput] = useState("");
  const [testingRedaction, setTestingRedaction] = useState(false);
  const [testResult, setTestResult] = useState<OutboundRedactionTestResult | null>(null);

  // Pricing sync state
  const [pricingState, setPricingState] = useState<ModelPricingSyncState | null>(null);
  const [loadingPricing, setLoadingPricing] = useState(false);
  const [syncingPricing, setSyncingPricing] = useState(false);

  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadPricingStatus = useCallback(async () => {
    setLoadingPricing(true);
    try {
      const state = await window.agyDesktop.pricing.getStatus();
      if (mountedRef.current) {
        setPricingState(state);
      }
    } catch (err) {
      if (mountedRef.current) {
        setPricingState({
          source: "builtin",
          syncedAt: null,
          modelCount: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      if (mountedRef.current) {
        setLoadingPricing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPricingStatus();
  }, [loadPricingStatus]);

  const patchSecurityPrivacy = useCallback(
    async (patch: Partial<SecurityPrivacyConfig>) => {
      if (savingPatch) return;
      setSavingPatch(true);
      try {
        const next: SecurityPrivacyConfig = {
          ...securityPrivacy,
          ...patch,
        };
        await updateConfig({ securityPrivacy: next });
      } catch (err) {
        if (mountedRef.current) {
          showToast(err instanceof Error ? err.message : String(err), "error");
        }
      } finally {
        if (mountedRef.current) {
          setSavingPatch(false);
        }
      }
    },
    [savingPatch, securityPrivacy, updateConfig, showToast],
  );

  const syncCustomSecretsFromStore = useCallback(
    (updater: (prev: CustomSecretMeta[]) => CustomSecretMeta[]) => {
      useAppStore.setState((state) => {
        const current = state.config.securityPrivacy ?? DEFAULT_SECURITY_PRIVACY_CONFIG;
        return {
          config: {
            ...state.config,
            securityPrivacy: {
              ...current,
              outboundCustomSecrets: updater(current.outboundCustomSecrets),
            },
          },
        };
      });
    },
    [],
  );

  const handleAddCustomSecret = async () => {
    const label = secretLabel.trim();
    const value = secretValue.trim();
    if (!label || !value || addingSecret) return;
    setAddingSecret(true);
    try {
      const created = await window.agyDesktop.securityPrivacy.addCustomSecret({ label, value });
      if (!mountedRef.current) return;
      syncCustomSecretsFromStore((prev) => [
        created,
        ...prev.filter((item) => item.id !== created.id),
      ]);
      setSecretLabel("");
      setSecretValue("");
      showToast(`已登记自定义密钥「${created.label}」`, "success");
    } catch (err) {
      if (mountedRef.current) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    } finally {
      if (mountedRef.current) {
        setAddingSecret(false);
      }
    }
  };

  const handleRemoveCustomSecret = async (secret: CustomSecretMeta) => {
    if (removingSecretId) return;
    setRemovingSecretId(secret.id);
    try {
      await window.agyDesktop.securityPrivacy.removeCustomSecret(secret.id);
      if (!mountedRef.current) return;
      syncCustomSecretsFromStore((prev) => prev.filter((item) => item.id !== secret.id));
      showToast(`已移除自定义密钥「${secret.label}」`, "info");
    } catch (err) {
      if (mountedRef.current) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    } finally {
      if (mountedRef.current) {
        setRemovingSecretId(null);
      }
    }
  };

  const handleTestRedaction = async () => {
    const text = testInput.trim();
    if (!text || testingRedaction) return;
    setTestingRedaction(true);
    try {
      const res = await window.agyDesktop.securityPrivacy.testOutboundRedaction({
        text,
        configOverride: securityPrivacy,
      });
      if (mountedRef.current) {
        setTestResult(res);
      }
    } catch (err) {
      if (mountedRef.current) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    } finally {
      if (mountedRef.current) {
        setTestingRedaction(false);
      }
    }
  };

  const handleSyncPricingNow = async () => {
    if (syncingPricing) return;
    setSyncingPricing(true);
    try {
      const state = await window.agyDesktop.pricing.syncNow();
      if (!mountedRef.current) return;
      setPricingState(state);
      if (state.error) {
        showToast(`价目表同步失败：${state.error}`, "error");
      } else {
        showToast(`已同步 models.dev 价目表（共 ${state.modelCount} 个模型）`, "success");
      }
    } catch (err) {
      if (mountedRef.current) {
        const message = err instanceof Error ? err.message : String(err);
        setPricingState((prev) => ({
          source: prev?.source ?? "builtin",
          syncedAt: prev?.syncedAt ?? null,
          modelCount: prev?.modelCount ?? 0,
          error: message,
        }));
        showToast(`价目表同步失败：${message}`, "error");
      }
    } finally {
      if (mountedRef.current) {
        setSyncingPricing(false);
      }
    }
  };

  const customSecrets = securityPrivacy.outboundCustomSecrets;
  const activeActionHint =
    REDACTION_ACTIONS.find((item) => item.value === securityPrivacy.outboundRedactionAction)
      ?.hint ?? "";

  return (
    <div className="flex flex-col gap-3">
      {/* 1. 外读污点护栏（Taint Guard） */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                外读污点护栏（Taint Guard）
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  securityPrivacy.taintGuardEnabled
                    ? "border-[var(--status-success)]/40 bg-[var(--status-success)]/12 text-[var(--status-success)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                }`}
              >
                {securityPrivacy.taintGuardEnabled ? "已开启" : "已关闭"}
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              本轮读取网页、MCP
              或外部载荷后，自动将中低风险命令与白名单降级为人工确认，阻断间接提示词注入
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={securityPrivacy.taintGuardEnabled}
            aria-label="外读污点护栏（Taint Guard）"
            disabled={savingPatch}
            onClick={() =>
              void patchSecurityPrivacy({
                taintGuardEnabled: !securityPrivacy.taintGuardEnabled,
              })
            }
            className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
              securityPrivacy.taintGuardEnabled
                ? "bg-[var(--accent-neutral)]"
                : "bg-[var(--border-strong)]"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[var(--accent-contrast)] transition-transform ${
                securityPrivacy.taintGuardEnabled ? "translate-x-4.5" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>
      </div>

      {/* 2. 出站密钥透明脱敏与回填 */}
      <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <EyeOff className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                出站密钥透明脱敏与回填
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              在请求发往上游模型前自动扫描 API Key、Token
              与私钥并执行脱敏、告警或拦截，响应返回后再本地透明回填。
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={securityPrivacy.outboundRedactionEnabled}
            aria-label="出站密钥透明脱敏与回填"
            disabled={savingPatch}
            onClick={() =>
              void patchSecurityPrivacy({
                outboundRedactionEnabled: !securityPrivacy.outboundRedactionEnabled,
              })
            }
            className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
              securityPrivacy.outboundRedactionEnabled
                ? "bg-[var(--accent-neutral)]"
                : "bg-[var(--border-strong)]"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[var(--accent-contrast)] transition-transform ${
                securityPrivacy.outboundRedactionEnabled ? "translate-x-4.5" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>

        {/* 动作三选一分段按钮 */}
        <div
          className={`flex flex-col gap-2.5 transition-opacity ${
            securityPrivacy.outboundRedactionEnabled ? "" : "opacity-60"
          }`}
        >
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              命中敏感密钥时的处理动作
            </span>
            <div className="grid grid-cols-1 gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 sm:grid-cols-3">
              {REDACTION_ACTIONS.map((item) => {
                const active = securityPrivacy.outboundRedactionAction === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    disabled={savingPatch || !securityPrivacy.outboundRedactionEnabled}
                    onClick={() =>
                      void patchSecurityPrivacy({ outboundRedactionAction: item.value })
                    }
                    className={`rounded-md px-2.5 py-1.5 text-[11.5px] font-medium transition-colors disabled:cursor-not-allowed ${
                      active
                        ? "bg-[var(--accent-neutral)] text-[var(--accent-contrast)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            {activeActionHint ? (
              <p className="text-[10.5px] text-[var(--text-muted)]">{activeActionHint}</p>
            ) : null}
          </div>

          {/* 细项开关 */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
              <div className="min-w-0">
                <div className="text-[11.5px] font-medium text-[var(--text-primary)]">
                  使用同格式假 Key 替代占位符
                </div>
                <div className="text-[10.5px] text-[var(--text-muted)]">
                  保持前缀与长度特征，减少代码语法或格式校验干扰
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={securityPrivacy.outboundUseFormatPreservingFakeKey}
                aria-label="使用同格式假 Key 替代占位符"
                disabled={savingPatch || !securityPrivacy.outboundRedactionEnabled}
                onClick={() =>
                  void patchSecurityPrivacy({
                    outboundUseFormatPreservingFakeKey:
                      !securityPrivacy.outboundUseFormatPreservingFakeKey,
                  })
                }
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                  securityPrivacy.outboundUseFormatPreservingFakeKey
                    ? "bg-[var(--accent-neutral)]"
                    : "bg-[var(--border-strong)]"
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[var(--accent-contrast)] transition-transform ${
                    securityPrivacy.outboundUseFormatPreservingFakeKey
                      ? "translate-x-4.5"
                      : "translate-x-0.5"
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
              <div className="min-w-0">
                <div className="text-[11.5px] font-medium text-[var(--text-primary)]">
                  Ollama/本地模型跳过脱敏
                </div>
                <div className="text-[10.5px] text-[var(--text-muted)]">
                  请求发往本机推理引擎时免脱敏，仅对外部云端模型生效
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={securityPrivacy.outboundSkipLocalModels}
                aria-label="Ollama/本地模型跳过脱敏"
                disabled={savingPatch || !securityPrivacy.outboundRedactionEnabled}
                onClick={() =>
                  void patchSecurityPrivacy({
                    outboundSkipLocalModels: !securityPrivacy.outboundSkipLocalModels,
                  })
                }
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                  securityPrivacy.outboundSkipLocalModels
                    ? "bg-[var(--accent-neutral)]"
                    : "bg-[var(--border-strong)]"
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[var(--accent-contrast)] transition-transform ${
                    securityPrivacy.outboundSkipLocalModels ? "translate-x-4.5" : "translate-x-0.5"
                  }`}
                />
              </button>
            </div>
          </div>

          {/* 自定义登记密钥 */}
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-primary)]">
                <KeyRound className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>自定义登记密钥 ({customSecrets.length})</span>
              </div>
              <span className="text-[10.5px] text-[var(--text-muted)]">
                明文仅在本地加密存储，列表仅展示脱敏预览
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]">
              <input
                type="text"
                value={secretLabel}
                onChange={(e) => setSecretLabel(e.target.value)}
                placeholder="密钥名称（如 内部网关 Token）"
                aria-label="自定义密钥名称"
                className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent-neutral)]"
              />
              <input
                type="password"
                value={secretValue}
                onChange={(e) => setSecretValue(e.target.value)}
                placeholder="输入待保护的密钥明文"
                aria-label="自定义密钥值"
                className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 font-mono text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent-neutral)]"
              />
              <button
                type="button"
                disabled={addingSecret || !secretLabel.trim() || !secretValue.trim()}
                onClick={() => void handleAddCustomSecret()}
                className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{addingSecret ? "添加中…" : "添加"}</span>
              </button>
            </div>

            {customSecrets.length === 0 ? (
              <div className="mt-2.5 rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-3 text-center text-[11px] text-[var(--text-muted)]">
                尚未登记自定义密钥，添加后将在出站请求中按精确值自动识别并脱敏
              </div>
            ) : (
              <div className="mt-2.5 flex flex-col gap-1.5">
                {customSecrets.map((secret) => (
                  <div
                    key={secret.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-1.5 text-xs"
                  >
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {secret.label}
                      </span>
                      <code className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
                        {secret.preview}
                      </code>
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        {secret.length} 字符
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={removingSecretId === secret.id}
                      onClick={() => void handleRemoveCustomSecret(secret)}
                      title="删除该自定义密钥"
                      aria-label={`删除 ${secret.label}`}
                      className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)] disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 试一试（实时脱敏测试） */}
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-primary)]">
                <FlaskConical className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>试一试（实时脱敏测试）</span>
              </div>
              <button
                type="button"
                disabled={testingRedaction || !testInput.trim()}
                onClick={() => void handleTestRedaction()}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--ds-tile)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--ds-tile-hover)] disabled:opacity-50"
              >
                <ShieldAlert className="h-3 w-3" />
                <span>{testingRedaction ? "测试中…" : "测试脱敏"}</span>
              </button>
            </div>

            <textarea
              rows={3}
              value={testInput}
              onChange={(e) => setTestInput(e.target.value)}
              placeholder="粘贴一段包含 API Key、Bearer Token 或已登记自定义密钥的文本进行实时验证…"
              aria-label="脱敏测试输入文本"
              className="w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-2 font-mono text-[11.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent-neutral)]"
            />

            {testResult ? (
              <div className="mt-2.5 flex flex-col gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-[var(--text-primary)]">
                      命中数量：{testResult.matches.length}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                        testResult.blocked
                          ? "border-[var(--status-error)]/40 bg-[var(--status-error)]/12 text-[var(--status-error)]"
                          : testResult.matches.length > 0
                            ? "border-[var(--status-warning)]/40 bg-[var(--status-warning)]/12 text-[var(--status-warning)]"
                            : "border-[var(--status-success)]/40 bg-[var(--status-success)]/12 text-[var(--status-success)]"
                      }`}
                    >
                      {testResult.blocked
                        ? "已拦截（block）"
                        : testResult.matches.length > 0
                          ? `动作：${testResult.action}`
                          : "未命中敏感密钥"}
                    </span>
                  </div>
                </div>

                {testResult.matches.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {testResult.matches.map((match) => (
                      <span
                        key={`${match.kind}-${match.placeholder}-${match.preview}-${match.length}`}
                        className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                      >
                        <span className="text-[var(--text-primary)]">{match.kind}</span>
                        <span>{match.preview}</span>
                        <span className="text-[var(--text-muted)]">→ {match.placeholder}</span>
                      </span>
                    ))}
                  </div>
                ) : null}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <span className="text-[10.5px] font-medium text-[var(--text-secondary)]">
                      出站脱敏结果
                    </span>
                    <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 font-mono text-[11px] text-[var(--text-primary)]">
                      {testResult.redactedText}
                    </pre>
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="text-[10.5px] font-medium text-[var(--text-secondary)]">
                      回填还原预览
                    </span>
                    <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 font-mono text-[11px] text-[var(--text-primary)]">
                      {testResult.rehydratedText}
                    </pre>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* 3. 模型公开价目表同步（models.dev） */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Coins className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                模型公开价目表同步（models.dev）
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  pricingState?.source === "synced"
                    ? "border-[var(--status-success)]/40 bg-[var(--status-success)]/12 text-[var(--status-success)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                }`}
              >
                {pricingState?.source === "synced" ? "已同步" : "内置"}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--text-secondary)]">
              <span>
                当前来源：
                <strong className="font-medium text-[var(--text-primary)]">
                  {pricingState?.source === "synced" ? "models.dev 同步价目表" : "内置默认价目表"}
                </strong>
              </span>
              <span>
                已收录模型：
                <strong className="font-mono font-medium text-[var(--text-primary)]">
                  {loadingPricing && !pricingState ? "…" : (pricingState?.modelCount ?? 0)}
                </strong>
              </span>
              <span>
                上次同步：
                <strong className="font-mono font-medium text-[var(--text-primary)]">
                  {formatSyncTime(pricingState?.syncedAt ?? null)}
                </strong>
              </span>
            </div>
            {pricingState?.error ? (
              <div className="mt-2 rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 px-2.5 py-1.5 text-[11px] text-[var(--status-error)]">
                同步错误：{pricingState.error}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            disabled={syncingPricing || loadingPricing}
            onClick={() => void handleSyncPricingNow()}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingPricing ? "animate-spin" : ""}`} />
            <span>{syncingPricing ? "同步中…" : "立即同步 models.dev 价目表"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
