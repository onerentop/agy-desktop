import type { AgentBackendStatus } from "@agy-desktop/shared";
import {
  AlertTriangle,
  Copy,
  Download,
  ExternalLink,
  Globe,
  KeyRound,
  LogIn,
  LogOut,
  Terminal,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ThemedSelect } from "../../../components/ThemedSelect.tsx";
import { useAppStore } from "../../../stores/appStore.ts";

interface ProviderAuthSectionProps {
  status: AgentBackendStatus;
  allModelsCount: number;
  isReadyWithModels: boolean;
}

export function ProviderAuthSection({
  status,
  allModelsCount,
  isReadyWithModels,
}: ProviderAuthSectionProps) {
  const backendAuthFlows = useAppStore((s) => s.backendAuthFlows);
  const installBackendBridge = useAppStore((s) => s.installBackendBridge);
  const startBackendAuth = useAppStore((s) => s.startBackendAuth);
  const respondBackendUrlAuth = useAppStore((s) => s.respondBackendUrlAuth);
  const submitBackendAuthCode = useAppStore((s) => s.submitBackendAuthCode);
  const saveBackendAuthCredentials = useAppStore((s) => s.saveBackendAuthCredentials);
  const verifyBackendAuth = useAppStore((s) => s.verifyBackendAuth);
  const cancelBackendAuth = useAppStore((s) => s.cancelBackendAuth);
  const logoutBackend = useAppStore((s) => s.logoutBackend);
  const showToast = useAppStore((s) => s.showToast);

  const [installingBridge, setInstallingBridge] = useState(false);
  const [selectedAuthMethodId, setSelectedAuthMethodId] = useState(status.authMethodId ?? "");
  const [envAuthValues, setEnvAuthValues] = useState<Record<string, string>>({});
  const [authCodeDraft, setAuthCodeDraft] = useState("");
  const [submittingAuthCode, setSubmittingAuthCode] = useState(false);

  const prevStatusIdRef = useRef(status.id);
  const autoVerifiedIdsRef = useRef<Set<string>>(new Set());
  const autoDiscoveredIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (prevStatusIdRef.current !== status.id) {
      prevStatusIdRef.current = status.id;
      setSelectedAuthMethodId(status.authMethodId ?? "");
    }
  }, [status.id, status.authMethodId]);

  const authFlow = backendAuthFlows[status.id];
  const hasActiveAuthFlow = Boolean(authFlow);
  const hasAuthMethods = Boolean(status.authMethods && status.authMethods.length > 0);
  const availableAuthMethods =
    authFlow?.availableMethods && authFlow.availableMethods.length > 0
      ? authFlow.availableMethods
      : (status.authMethods ?? []);

  // Auto-verify & sync models on first inspection when no models are cached yet, or lazily discover authMethods
  useEffect(() => {
    if (!status.available || !status.enabled || hasActiveAuthFlow) {
      return;
    }
    if (
      allModelsCount === 0 &&
      status.authState !== "auth_required" &&
      !autoVerifiedIdsRef.current.has(status.id)
    ) {
      autoVerifiedIdsRef.current.add(status.id);
      void verifyBackendAuth(status.id)
        .then((res) => {
          if (res.availableMethods.length === 0) {
            return startBackendAuth({ backendId: status.id, discoverOnly: true });
          }
          return undefined;
        })
        .catch(() => {});
      return;
    }
    if (!hasAuthMethods && !autoDiscoveredIdsRef.current.has(status.id)) {
      autoDiscoveredIdsRef.current.add(status.id);
      void startBackendAuth({ backendId: status.id, discoverOnly: true }).catch(() => {});
    }
  }, [
    status.id,
    status.available,
    status.enabled,
    allModelsCount,
    status.authState,
    hasActiveAuthFlow,
    hasAuthMethods,
    verifyBackendAuth,
    startBackendAuth,
  ]);

  const firstAuthMethod = availableAuthMethods[0];

  return (
    <section className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold text-[var(--text-primary)]">运行时与账号鉴权</h4>
          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {status.available
              ? `可执行路径: ${status.resolvedPath ?? "自动解析"}${status.bridgeMode ? ` (${status.bridgeMode})` : ""}`
              : status.error || "未检测到可用 CLI，请安装桥接器或在下方指定命令路径。"}
          </p>
        </div>
        {status.canInstallBridge && (
          <button
            type="button"
            disabled={installingBridge}
            onClick={async () => {
              setInstallingBridge(true);
              try {
                const res = await installBackendBridge(status.id);
                if (res.ok) {
                  showToast("受管桥接运行时已安装", "success");
                } else {
                  showToast(res.error ?? "安装失败", "error");
                }
              } finally {
                setInstallingBridge(false);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{installingBridge ? "安装中..." : "缓存桥接运行时"}</span>
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2.5 border-t border-[var(--border-subtle)] pt-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-[180px] flex-1 break-words text-[11px] text-[var(--text-secondary)]">
          {authFlow?.phase === "starting" ? (
            <span>正在探测可用的鉴权方式...</span>
          ) : authFlow?.phase === "failed" ? (
            <span className="text-[var(--status-error)]">
              鉴权验证未通过，请查看下方详情或重试。
            </span>
          ) : authFlow?.message ? (
            <span>{authFlow.message}</span>
          ) : isReadyWithModels ? (
            <span className="text-[var(--status-success)]">
              账号鉴权有效（可用模型 {allModelsCount} 个），可直接发起对话。
            </span>
          ) : (
            <span>选择鉴权方式并登录，完成后会自动同步可用模型。</span>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {firstAuthMethod && (
            <div className="w-44">
              <ThemedSelect
                value={selectedAuthMethodId || firstAuthMethod.id}
                onChange={setSelectedAuthMethodId}
                options={availableAuthMethods.map((m) => ({ value: m.id, label: m.name }))}
              />
            </div>
          )}
          <button
            type="button"
            disabled={
              !status.available || authFlow?.phase === "starting" || authFlow?.phase === "verifying"
            }
            onClick={() => {
              const chosen = selectedAuthMethodId || firstAuthMethod?.id || null;
              void startBackendAuth({ backendId: status.id, methodId: chosen });
            }}
            className={
              isReadyWithModels
                ? "inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                : "inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
            }
          >
            <LogIn className="h-3.5 w-3.5" />
            <span>
              {isReadyWithModels
                ? status.kind === "opencode"
                  ? "添加 / 管理凭据"
                  : "重新鉴权 / 切换账号"
                : "登录账号"}
            </span>
          </button>
          {status.canLogout && status.authState === "ready" && (
            <button
              type="button"
              onClick={async () => {
                const res = await logoutBackend(status.id);
                showToast(
                  res.ok ? "已退出当前账号" : res.error || "退出失败",
                  res.ok ? "info" : "error",
                );
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>退出登录</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Auth Interactions */}
      {authFlow?.authUrl && authFlow.flowId && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
              <Globe className="h-3.5 w-3.5" />
              <span>浏览器 OAuth 授权</span>
            </div>
            <div className="mt-1 truncate font-mono text-[10.5px] text-[var(--text-muted)]">
              {authFlow.authUrl}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (!authFlow.flowId) return;
                void respondBackendUrlAuth({
                  backendId: status.id,
                  flowId: authFlow.flowId,
                  accept: true,
                });
              }}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-xs font-medium text-[var(--accent-contrast)]"
            >
              <ExternalLink className="h-3 w-3" />
              <span>打开浏览器</span>
            </button>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(authFlow.authUrl ?? "");
                showToast("已复制授权链接", "info");
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Copy className="h-3 w-3" />
              <span>复制</span>
            </button>
            <button
              type="button"
              onClick={() => void cancelBackendAuth(status.id)}
              className="rounded-md px-2 py-1 text-xs text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {authFlow?.acceptsAuthCode && authFlow.phase === "waiting" && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
          <input
            type="text"
            value={authCodeDraft}
            onChange={(e) => setAuthCodeDraft(e.target.value)}
            placeholder="若浏览器页面提示复制授权码，可粘贴至此处并提交..."
            className="min-w-[200px] flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
          <button
            type="button"
            disabled={submittingAuthCode || !authCodeDraft.trim()}
            onClick={async () => {
              if (!authCodeDraft.trim()) return;
              setSubmittingAuthCode(true);
              try {
                await submitBackendAuthCode({
                  backendId: status.id,
                  code: authCodeDraft.trim(),
                });
                setAuthCodeDraft("");
              } catch (err) {
                showToast(err instanceof Error ? err.message : String(err), "error");
              } finally {
                setSubmittingAuthCode(false);
              }
            }}
            className="rounded-md bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] disabled:opacity-40"
          >
            {submittingAuthCode ? "提交中..." : "提交授权码"}
          </button>
        </div>
      )}

      {authFlow?.requiredEnvVars && authFlow.requiredEnvVars.length > 0 && (
        <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
          {authFlow.requiredEnvVars.map((envVar) => (
            <label key={envVar} className="block space-y-1">
              <span className="flex items-center gap-1 font-mono text-[11px] text-[var(--text-secondary)]">
                <KeyRound className="h-3 w-3" />
                <span>{envVar}</span>
              </span>
              <input
                type="password"
                value={envAuthValues[envVar] ?? ""}
                onChange={(e) =>
                  setEnvAuthValues((prev) => ({ ...prev, [envVar]: e.target.value }))
                }
                placeholder={`输入 ${envVar}（通过 SecretStore 加密持久化）`}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </label>
          ))}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => void cancelBackendAuth(status.id)}
              className="rounded-md px-2.5 py-1 text-xs text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() =>
                void saveBackendAuthCredentials({
                  backendId: status.id,
                  values: envAuthValues,
                })
              }
              className="rounded-md bg-[var(--accent-neutral)] px-3 py-1 text-xs font-medium text-[var(--accent-contrast)]"
            >
              保存并验证
            </button>
          </div>
        </div>
      )}

      {authFlow?.commandHint && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
              <Terminal className="h-3.5 w-3.5" />
              <span>终端交互登录命令</span>
            </div>
            <div className="mt-1 truncate font-mono text-[11px] text-[var(--text-secondary)]">
              {authFlow.commandHint}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                void startBackendAuth({
                  backendId: status.id,
                  methodId: authFlow.methodId ?? (selectedAuthMethodId || null),
                  preferExternalTerminal: true,
                })
              }
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Terminal className="h-3 w-3" />
              <span>打开终端登录</span>
            </button>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(authFlow.commandHint ?? "");
                showToast("已复制登录命令", "info");
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              <Copy className="h-3 w-3" />
              <span>复制</span>
            </button>
            <button
              type="button"
              onClick={() => void verifyBackendAuth(status.id)}
              className="rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-xs font-medium text-[var(--accent-contrast)]"
            >
              已完成登录，立即验证
            </button>
          </div>
        </div>
      )}

      {authFlow?.phase === "failed" && (
        <div className="flex items-start gap-2 rounded-lg border border-[var(--status-error)]/40 bg-[var(--status-error)]/10 p-2.5 text-[11px] text-[var(--status-error)]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{authFlow.message}</span>
        </div>
      )}
    </section>
  );
}
