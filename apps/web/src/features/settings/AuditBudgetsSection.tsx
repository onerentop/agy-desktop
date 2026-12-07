import {
  type AuditLogEntry,
  DEFAULT_FLEET_CONFIG,
  type FleetConfig,
  type FleetIsolationMode,
  type FleetPolicyMode,
} from "@agy-desktop/shared";
import { Cpu, Download, RefreshCw, Save, Search, Shield, Trash2, Zap } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { EnterpriseGuardrailsCard } from "./EnterpriseGuardrailsCard.tsx";

const AUDIT_CATEGORIES: Array<{ id: string; labelKey: string }> = [
  { id: "all", labelKey: "auditCategoryAll" },
  { id: "auth", labelKey: "auditCategoryAuth" },
  { id: "permission", labelKey: "auditCategoryPermission" },
  { id: "network", labelKey: "auditCategoryNetwork" },
  { id: "sync", labelKey: "auditCategorySync" },
  { id: "storage", labelKey: "auditCategoryStorage" },
  { id: "plugin", labelKey: "auditCategoryPlugin" },
  { id: "worktree", labelKey: "auditCategoryWorktree" },
  { id: "session", labelKey: "auditCategorySession" },
  { id: "background", labelKey: "auditCategoryBackground" },
  { id: "lan", labelKey: "auditCategoryLan" },
  { id: "remote", labelKey: "auditCategoryRemote" },
  { id: "computer_use", labelKey: "auditCategoryComputer" },
];

export function AuditBudgetsSection() {
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const config = useAppStore((s) => s.config);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const showToast = useAppStore((s) => s.showToast);

  const [maxWorkers, setMaxWorkers] = useState(config.maxConcurrentWorkers);
  const [maxBgTasks, setMaxBgTasks] = useState(config.maxConcurrentBgTasks);
  const [fleetDraft, setFleetDraft] = useState<FleetConfig>(config.fleet ?? DEFAULT_FLEET_CONFIG);
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);

  useEffect(() => {
    setMaxWorkers(config.maxConcurrentWorkers);
    setMaxBgTasks(config.maxConcurrentBgTasks);
    setFleetDraft(config.fleet ?? DEFAULT_FLEET_CONFIG);
  }, [config.maxConcurrentWorkers, config.maxConcurrentBgTasks, config.fleet]);

  const loadAudit = useCallback(async () => {
    const rows = await window.agyDesktop.audit
      .list({
        category: category === "all" ? undefined : category,
        query: query.trim() || undefined,
        limit: 200,
      })
      .catch(() => []);
    setEntries(rows);
  }, [category, query]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  const handleSaveBudgets = async () => {
    const w = Math.max(1, Math.min(16, Math.round(maxWorkers)));
    const b = Math.max(1, Math.min(16, Math.round(maxBgTasks)));
    const nextFleet: FleetConfig = {
      ...fleetDraft,
      workerReuseTtlMinutes: Math.max(
        5,
        Math.min(240, Math.round(fleetDraft.workerReuseTtlMinutes)),
      ),
      cpuThrottlePercent: Math.max(50, Math.min(99, Math.round(fleetDraft.cpuThrottlePercent))),
    };
    setMaxWorkers(w);
    setMaxBgTasks(b);
    setFleetDraft(nextFleet);
    await updateConfig({ maxConcurrentWorkers: w, maxConcurrentBgTasks: b, fleet: nextFleet });
    showToast(t("budgetSavedToast"), "success");
  };

  const handleExport = async () => {
    const res = await window.agyDesktop.audit.exportJson();
    if (res.ok && res.filePath) {
      showToast(t("auditExportedToast", { path: res.filePath }), "success");
    }
  };

  const handleClear = async () => {
    const res = await window.agyDesktop.audit.clear();
    showToast(t("auditClearedToast", { count: res.removedCount }), "info");
    await loadAudit();
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <Shield className="h-4 w-4 text-[var(--text-secondary)]" />
          <span>{t("auditTitle")}</span>
        </div>
        <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{t("auditSubtitle")}</p>
      </div>

      {/* Concurrency Budgets */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
        <div className="mb-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Cpu className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>{t("budgetConcurrencyTitle")}</span>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            {t("budgetConcurrencyDesc")}
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("budgetWorkersLabel")}</span>
            <input
              type="number"
              min={1}
              max={16}
              value={maxWorkers}
              onChange={(e) => setMaxWorkers(Number(e.target.value) || 1)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{t("budgetBgTasksLabel")}</span>
            <input
              type="number"
              min={1}
              max={16}
              value={maxBgTasks}
              onChange={(e) => setMaxBgTasks(Number(e.target.value) || 1)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
        </div>
        <div className="mt-4 border-t border-[var(--border-subtle)] pt-3.5">
          <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Zap className="h-3.5 w-3.5 text-[var(--status-running)]" />
            <span>
              {isZh ? "蜂群调度、自适应隔离与 OS 守护" : "Fleet Swarm, Isolation & OS Governor"}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">
                {isZh ? "调度策略档位" : "Policy Mode"}
              </span>
              <select
                value={fleetDraft.policyMode}
                onChange={(e) =>
                  setFleetDraft((prev) => ({
                    ...prev,
                    policyMode: e.target.value as FleetPolicyMode,
                  }))
                }
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              >
                <option value="saver">{isZh ? "省资源 (≤5 并发)" : "Saver (≤5)"}</option>
                <option value="balanced">{isZh ? "均衡 (≤10 并发)" : "Balanced (≤10)"}</option>
                <option value="max">{isZh ? "全速 (动态资源准入)" : "Max (Resource-gated)"}</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">
                {isZh ? "默认工作区隔离" : "Default Isolation"}
              </span>
              <select
                value={fleetDraft.defaultIsolation}
                onChange={(e) =>
                  setFleetDraft((prev) => ({
                    ...prev,
                    defaultIsolation: e.target.value as FleetIsolationMode,
                  }))
                }
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              >
                <option value="auto">
                  {isZh ? "自适应 (单写原地 / 并发 Worktree)" : "Auto (Adaptive)"}
                </option>
                <option value="shared">{isZh ? "始终共享工作区" : "Shared Workspace"}</option>
                <option value="worktree">{isZh ? "始终独立 Worktree" : "Always Worktree"}</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-[var(--text-secondary)]">
                {isZh ? "暖池复用 TTL (分钟)" : "Warm Reuse TTL (min)"}
              </span>
              <input
                type="number"
                min={5}
                max={240}
                value={fleetDraft.workerReuseTtlMinutes}
                onChange={(e) =>
                  setFleetDraft((prev) => ({
                    ...prev,
                    workerReuseTtlMinutes: Number(e.target.value) || 60,
                  }))
                }
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
              />
            </label>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(
              [
                [
                  "cloneIgnoredDepsOnWorktree",
                  isZh
                    ? "Worktree 自动快拷忽略依赖 (node_modules/.venv/target)"
                    : "Fast-clone ignored deps on Worktree",
                ],
                [
                  "workerReuseEnabled",
                  isZh
                    ? "60 分钟空闲 Worker 复用 (保 Prompt Cache)"
                    : "Reuse warm idle workers (Prompt Cache)",
                ],
                [
                  "autoSteerOnFileConflict",
                  isZh
                    ? "并发写撞文件时自动按优先级插话让路"
                    : "Auto-steer lower-priority worker on file collision",
                ],
                [
                  "memoryGovernorEnabled",
                  isZh
                    ? "OS 内存压力守护 (告警回收空闲 / 危险无损冻结)"
                    : "OS memory pressure governor (evict & lossless freeze)",
                ],
                [
                  "autoRouteModelByDifficulty",
                  isZh
                    ? "按任务难度自动路由模型档位 (fast/balanced/deep)"
                    : "Auto-route model tier by task difficulty",
                ],
              ] as const
            ).map(([field, label]) => (
              <label
                key={field}
                className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-[11.5px] text-[var(--text-primary)]"
              >
                <input
                  type="checkbox"
                  checked={Boolean(fleetDraft[field])}
                  onChange={(e) =>
                    setFleetDraft((prev) => ({
                      ...prev,
                      [field]: e.target.checked,
                    }))
                  }
                  className="h-3.5 w-3.5 rounded border-[var(--border-strong)]"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={() => void handleSaveBudgets()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{t("save")}</span>
          </button>
        </div>
      </div>

      {/* Enterprise Runtime Guardrails (OS Sandbox, Cost Circuit Breaker, OTel) */}
      <EnterpriseGuardrailsCard />

      {/* Audit Log Filters & Actions */}
      <div className="flex flex-wrap items-center gap-1.5">
        {AUDIT_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setCategory(cat.id)}
            className={`rounded-lg border px-2 py-1 text-[11px] transition-colors ${
              category === cat.id
                ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                : "border-[var(--border-subtle)] bg-[var(--ds-tile)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
            }`}
          >
            {t(cat.labelKey)}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-1 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3 py-1.5">
          <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("auditSearchPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => void loadAudit()}
          title={t("refresh")}
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => void handleExport()}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          <Download className="h-3.5 w-3.5" />
          <span>{t("auditExportBtn")}</span>
        </button>
        <button
          type="button"
          onClick={() => void handleClear()}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--status-error)]/35 px-2.5 py-1.5 text-xs text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>{t("auditClearBtn")}</span>
        </button>
      </div>

      {/* Audit Entries List */}
      <div className="max-h-[340px] overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)]">
        {entries.length === 0 ? (
          <div className="p-6 text-center text-xs text-[var(--text-muted)]">{t("auditEmpty")}</div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {entries.map((item) => (
              <div key={item.id} className="flex flex-col gap-1 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                        item.severity === "error"
                          ? "bg-[var(--status-error)]/15 text-[var(--status-error)]"
                          : item.severity === "warn"
                            ? "bg-[var(--status-warning)]/15 text-[var(--status-warning)]"
                            : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {(() => {
                        const matched = AUDIT_CATEGORIES.find((c) => c.id === item.category);
                        return matched ? t(matched.labelKey) : item.category;
                      })()}
                    </span>
                    <span className="font-mono text-[11px] font-medium text-[var(--text-primary)]">
                      {item.action}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">
                    {new Date(item.createdAt).toLocaleString()}
                  </span>
                </div>
                <div className="selectable-content text-[11.5px] text-[var(--text-secondary)]">
                  {item.summary}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
