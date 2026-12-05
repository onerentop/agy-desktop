import type { AgentBackendStatus } from "@agy-desktop/shared";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useAppStore } from "../../../stores/appStore.ts";
import { getProviderAccentCssVar, getProviderShortBadge } from "../providers/providerPresets.ts";

export function ProviderSidebar({
  configuredProviders,
  detectedUnconfigured,
  selectedProviderId,
  defaultBackendId,
  onSelectProvider,
  onOpenAddProvider,
}: {
  configuredProviders: AgentBackendStatus[];
  detectedUnconfigured: AgentBackendStatus[];
  selectedProviderId: string | undefined;
  defaultBackendId: string;
  onSelectProvider: (id: string) => void;
  onOpenAddProvider: () => void;
}) {
  const saveBackend = useAppStore((s) => s.saveBackend);
  const showToast = useAppStore((s) => s.showToast);
  const [activatingId, setActivatingId] = useState<string | null>(null);

  return (
    <aside className="w-full shrink-0 space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-2.5 md:sticky md:top-0 md:w-60">
      <div className="flex items-center justify-between px-1.5 pt-0.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Providers ({configuredProviders.length})
        </span>
        <button
          type="button"
          onClick={onOpenAddProvider}
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2 py-1 text-[11px] font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90"
        >
          <Plus className="h-3 w-3" />
          <span>添加</span>
        </button>
      </div>

      <div className="space-y-1">
        {configuredProviders.map((provider) => {
          const active = selectedProviderId === provider.id;
          const isDefault = defaultBackendId === provider.id;
          const isReady =
            provider.enabled && provider.available && provider.authState !== "auth_required";
          const statusDotClass = !provider.enabled
            ? "bg-[var(--text-muted)]"
            : !provider.available
              ? "bg-[var(--status-error)]"
              : provider.authState === "auth_required"
                ? "bg-[var(--status-warning)]"
                : "bg-[var(--status-success)]";
          return (
            <button
              key={provider.id}
              type="button"
              onClick={() => onSelectProvider(provider.id)}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                active
                  ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-[10px] font-semibold text-[var(--text-primary)]"
                style={{
                  borderColor: active ? getProviderAccentCssVar(provider.accentColor) : undefined,
                }}
              >
                {getProviderShortBadge(provider.kind, provider.label)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-xs font-medium">{provider.label}</span>
                </div>
                <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                  <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
                  <span className="truncate">
                    {!provider.enabled
                      ? "已禁用"
                      : isReady
                        ? isDefault
                          ? "默认 · 就绪"
                          : "已就绪"
                        : !provider.available
                          ? "未就绪"
                          : "需鉴权"}
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {detectedUnconfigured.length > 0 && (
        <div className="border-t border-[var(--border-subtle)] pt-2">
          <div className="mb-1.5 px-1.5 text-[10px] font-medium text-[var(--text-muted)]">
            本机已检测到可用 CLI
          </div>
          <div className="space-y-1">
            {detectedUnconfigured.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={activatingId === item.id}
                onClick={async () => {
                  setActivatingId(item.id);
                  try {
                    await saveBackend({
                      id: item.id,
                      kind: item.kind,
                      label: item.label,
                      enabled: true,
                      configured: true,
                      command: item.command ?? null,
                      args: item.args,
                      env: item.env,
                      source: "builtin",
                    });
                    onSelectProvider(item.id);
                    showToast(`已添加 ${item.label}`, "success");
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : String(err), "error");
                  } finally {
                    setActivatingId(null);
                  }
                }}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-dashed border-[var(--border-subtle)] px-2.5 py-1.5 text-left text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                <span className="truncate">{item.label}</span>
                <span className="shrink-0 text-[10px] text-[var(--accent-neutral)]">
                  {activatingId === item.id ? "添加中..." : "+ 接入"}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
