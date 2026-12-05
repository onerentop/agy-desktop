import {
  type AgentBackendStatus,
  type ProviderAccentKey,
  resolveBackendModelCatalog,
} from "@agy-desktop/shared";
import { AlertTriangle, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAppStore } from "../../../stores/appStore.ts";
import { ProviderAuthSection } from "./ProviderAuthSection.tsx";
import { ProviderExternalSessionsSection } from "./ProviderExternalSessionsSection.tsx";
import { ProviderModelsSection } from "./ProviderModelsSection.tsx";
import { ProviderQuotaSection } from "./ProviderQuotaSection.tsx";
import { ProviderRuntimeSection } from "./ProviderRuntimeSection.tsx";
import { buildBackendBaseConfig } from "./providerInstanceUtils.ts";
import { getProviderAccentCssVar, PROVIDER_ACCENT_OPTIONS } from "./providerPresets.ts";

export function ProviderInstanceDetail({
  status,
  onRemoved,
  onSelectBackend,
}: {
  status: AgentBackendStatus;
  onRemoved?: () => void;
  onSelectBackend?: (backendId: string) => void;
}) {
  const config = useAppStore((s) => s.config);
  const backends = useAppStore((s) => s.backends);
  const backendModels = useAppStore((s) => s.backendModels);
  const backendAuthFlows = useAppStore((s) => s.backendAuthFlows);
  const saveBackend = useAppStore((s) => s.saveBackend);
  const removeBackend = useAppStore((s) => s.removeBackend);
  const setDefaultBackend = useAppStore((s) => s.setDefaultBackend);
  const probeBackends = useAppStore((s) => s.probeBackends);
  const showToast = useAppStore((s) => s.showToast);

  const [labelDraft, setLabelDraft] = useState(status.label);
  const [probing, setProbing] = useState(false);

  const prevStatusIdRef = useRef(status.id);

  // Reset label draft only when switching to a different instance ID
  // so background `backends_updated` refreshes never wipe user edits.
  useEffect(() => {
    if (prevStatusIdRef.current !== status.id) {
      prevStatusIdRef.current = status.id;
      setLabelDraft(status.label);
    }
  }, [status.id, status.label]);

  const isDefault = (config.defaultBackendId ?? "antigravity") === status.id;
  const authFlow = backendAuthFlows[status.id];

  const allModels = useMemo(
    () =>
      resolveBackendModelCatalog({
        backendId: status.id,
        backendKind: status.kind,
        agyModels: [],
        cachedBackendModels: {
          ...(config.cachedBackendModels ?? {}),
          ...backendModels,
        },
        customModels: status.customModels,
        learnedOptions: config.learnedBackendModelOptions?.[status.id],
      }),
    [
      status.id,
      status.kind,
      status.customModels,
      config.cachedBackendModels,
      backendModels,
      config.learnedBackendModelOptions,
    ],
  );

  const handleSaveIdentity = async (patch: {
    label?: string;
    accentColor?: string | null;
    enabled?: boolean;
  }) => {
    try {
      await saveBackend({
        ...buildBackendBaseConfig(status, labelDraft),
        ...patch,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const isReadyWithModels =
    status.authState === "ready" || (status.authState !== "auth_required" && allModels.length > 0);

  const statusBadgeText = !status.enabled
    ? "已禁用"
    : !status.available
      ? "未安装运行时"
      : status.authState === "auth_required"
        ? "需要登录鉴权"
        : authFlow?.phase === "verifying"
          ? "正在同步模型..."
          : !isReadyWithModels
            ? "待验证"
            : "已就绪";

  const statusBadgeClass = !status.enabled
    ? "bg-[var(--bg-hover)] text-[var(--text-muted)]"
    : !status.available
      ? "bg-[var(--status-error)]/15 text-[var(--status-error)]"
      : status.authState === "auth_required"
        ? "bg-[var(--status-warning)]/15 text-[var(--status-warning)]"
        : authFlow?.phase === "verifying"
          ? "bg-[var(--accent-neutral)]/15 text-[var(--accent-neutral)]"
          : !isReadyWithModels
            ? "bg-[var(--bg-hover)] text-[var(--text-secondary)]"
            : "bg-[var(--status-success)]/15 text-[var(--status-success)]";

  const isMainProcessStale =
    typeof window !== "undefined" &&
    typeof window.agyDesktop?.backends?.submitAuthCode !== "function";

  const builtinAntigravity = backends.find(
    (b) => b.id === "antigravity" || b.kind === "antigravity",
  );
  const isDuplicateOfficialAntigravity =
    status.id !== "antigravity" &&
    status.kind !== "antigravity" &&
    (status.registryAgentId?.trim().toLowerCase() === "antigravity-acp" ||
      status.id.trim().toLowerCase() === "antigravity-acp") &&
    Boolean(builtinAntigravity?.available);

  return (
    <div className="space-y-4">
      {isDuplicateOfficialAntigravity && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 px-4 py-3 text-xs">
          <div className="flex min-w-0 flex-1 items-start gap-2.5 text-[var(--text-primary)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" />
            <div className="min-w-0 space-y-0.5">
              <div className="font-semibold">检测到与内置 Antigravity (agy) 同源的重复实例</div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                当前实例为官方 Registry 独立打包版{" "}
                <span className="font-mono">antigravity-acp</span>
                ，推荐直接使用内置{" "}
                <span className="font-medium text-[var(--text-primary)]">Antigravity (agy)</span>
                （支持多 Profile、配额与预热池，且免去独立包 20s+ 冷启动耗时）。
              </div>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {onSelectBackend && (
              <button
                type="button"
                onClick={() => onSelectBackend(builtinAntigravity?.id ?? "antigravity")}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                前往内置实例
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                await removeBackend(status.id);
                showToast(`已移除重复实例 ${status.label}`, "info");
                onRemoved?.();
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)]"
            >
              <Trash2 className="h-3 w-3" />
              <span>移除重复项</span>
            </button>
          </div>
        </div>
      )}

      {isMainProcessStale && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 px-4 py-3 text-xs">
          <div className="flex min-w-0 flex-1 items-start gap-2.5 text-[var(--text-primary)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" />
            <div className="min-w-0 space-y-0.5">
              <div className="font-semibold">检测到桌面端主进程尚未加载最新修复代码</div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                当前界面已热更新，但后台 Electron
                主进程仍停留在启动时的旧版本。请重启应用以使最新鉴权与模型同步修复生效。
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void window.agyDesktop?.storage?.relaunch?.()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>立即重启应用生效</span>
          </button>
        </div>
      )}

      {/* 1. Status & Identity */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="h-3 w-3 shrink-0 rounded-full"
              style={{ backgroundColor: getProviderAccentCssVar(status.accentColor) }}
            />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">{status.label}</h3>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${statusBadgeClass}`}
                >
                  {statusBadgeText}
                </span>
                {isDefault && (
                  <span className="rounded-full bg-[var(--accent-neutral)]/15 px-2 py-0.5 text-[10.5px] font-medium text-[var(--accent-neutral)]">
                    默认 Provider
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-[var(--text-muted)]">
                <span>id: {status.id}</span>
                <span>·</span>
                <span>kind: {status.kind}</span>
                {status.version && (
                  <>
                    <span>·</span>
                    <span>v{status.version}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleSaveIdentity({ enabled: !status.enabled })}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              {status.enabled ? "已启用" : "已禁用"}
            </button>
            {!isDefault && status.enabled && (
              <button
                type="button"
                onClick={() => void setDefaultBackend(status.id)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                设为默认
              </button>
            )}
            <button
              type="button"
              disabled={probing}
              onClick={() => {
                setProbing(true);
                void probeBackends(status.id).finally(() => setProbing(false));
              }}
              title="重新探测运行时"
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw className={`h-3 w-3 ${probing ? "animate-spin" : ""}`} />
              <span>探测</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await removeBackend(status.id);
                showToast(`已移除实例 ${status.label}`, "info");
                onRemoved?.();
              }}
              title="移除实例"
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/10"
            >
              <Trash2 className="h-3 w-3" />
              <span>移除</span>
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              显示名称（实时热更新，不中断会话）
            </span>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
                onBlur={() => {
                  if (labelDraft.trim() && labelDraft.trim() !== status.label) {
                    void handleSaveIdentity({ label: labelDraft.trim() });
                  }
                }}
                className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
              {labelDraft.trim() !== status.label && (
                <button
                  type="button"
                  onClick={() => void handleSaveIdentity({ label: labelDraft.trim() })}
                  className="rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)]"
                >
                  保存
                </button>
              )}
            </div>
          </label>

          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-[var(--text-secondary)]">
              实例强调色
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {PROVIDER_ACCENT_OPTIONS.map((opt) => {
                const active = (status.accentColor ?? "default") === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() =>
                      void handleSaveIdentity({ accentColor: opt.key as ProviderAccentKey })
                    }
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition-colors ${
                      active
                        ? "border-[var(--border-strong)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: opt.cssVar }}
                    />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Setup & Authentication */}
      <ProviderAuthSection
        status={status}
        allModelsCount={allModels.length}
        isReadyWithModels={isReadyWithModels}
      />

      {/* 2.5 Per-Instance Quota & Usage Card */}
      <ProviderQuotaSection status={status} />

      {/* 3. Models & Preferences */}
      <ProviderModelsSection status={status} labelDraft={labelDraft} allModels={allModels} />

      {/* 4. External ACP Session Management */}
      {status.nativeSessions?.canList !== false && status.available && (
        <ProviderExternalSessionsSection status={status} />
      )}

      {/* 5. Folded Runtime, Isolation & Environment Variables */}
      <ProviderRuntimeSection status={status} labelDraft={labelDraft} />
    </div>
  );
}
