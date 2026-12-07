import {
  type CommandSandboxBackend,
  type CommandSandboxConfig,
  type CommandSandboxMode,
  type CostGuardrailAction,
  type CostGuardrailConfig,
  type CostGuardrailStatus,
  DEFAULT_COMMAND_SANDBOX_CONFIG,
  DEFAULT_COST_GUARDRAIL_CONFIG,
  DEFAULT_TELEMETRY_CONFIG,
  type SandboxCapabilityStatus,
  type TelemetryConfig,
  type TelemetryTestResult,
} from "@agy-desktop/shared";
import {
  Activity,
  Box,
  CheckCircle2,
  DollarSign,
  Loader2,
  RefreshCw,
  Save,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

function parseOptionalBudget(raw: string, max: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0.01) return null;
  return Math.min(max, Math.round(n * 100) / 100);
}

export function EnterpriseGuardrailsCard() {
  const { i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const config = useAppStore((s) => s.config);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const showToast = useAppStore((s) => s.showToast);

  const [sandboxDraft, setSandboxDraft] = useState<CommandSandboxConfig>(
    config.commandSandbox ?? DEFAULT_COMMAND_SANDBOX_CONFIG,
  );
  const [sandboxStatus, setSandboxStatus] = useState<SandboxCapabilityStatus | null>(null);

  const [costDraft, setCostDraft] = useState<CostGuardrailConfig>(
    config.costGuardrails ?? DEFAULT_COST_GUARDRAIL_CONFIG,
  );
  const [dailyBudgetInput, setDailyBudgetInput] = useState(
    config.costGuardrails?.dailyBudgetUsd != null
      ? String(config.costGuardrails.dailyBudgetUsd)
      : "",
  );
  const [sessionBudgetInput, setSessionBudgetInput] = useState(
    config.costGuardrails?.sessionBudgetUsd != null
      ? String(config.costGuardrails.sessionBudgetUsd)
      : "",
  );
  const [perBotBudgetInput, setPerBotBudgetInput] = useState(
    config.costGuardrails?.perBotDailyBudgetUsd != null
      ? String(config.costGuardrails.perBotDailyBudgetUsd)
      : "",
  );
  const [costStatus, setCostStatus] = useState<CostGuardrailStatus | null>(null);

  const [telemetryDraft, setTelemetryDraft] = useState<TelemetryConfig>(
    config.telemetry ?? DEFAULT_TELEMETRY_CONFIG,
  );
  const [testingTelemetry, setTestingTelemetry] = useState(false);
  const [telemetryTestRes, setTelemetryTestRes] = useState<TelemetryTestResult | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const sb = config.commandSandbox ?? DEFAULT_COMMAND_SANDBOX_CONFIG;
    const cg = config.costGuardrails ?? DEFAULT_COST_GUARDRAIL_CONFIG;
    const tl = config.telemetry ?? DEFAULT_TELEMETRY_CONFIG;
    setSandboxDraft(sb);
    setCostDraft(cg);
    setDailyBudgetInput(cg.dailyBudgetUsd != null ? String(cg.dailyBudgetUsd) : "");
    setSessionBudgetInput(cg.sessionBudgetUsd != null ? String(cg.sessionBudgetUsd) : "");
    setPerBotBudgetInput(cg.perBotDailyBudgetUsd != null ? String(cg.perBotDailyBudgetUsd) : "");
    setTelemetryDraft(tl);
  }, [config.commandSandbox, config.costGuardrails, config.telemetry]);

  const loadStatuses = useCallback(async () => {
    const [sb, cg] = await Promise.all([
      window.agyDesktop.securityPrivacy.getSandboxStatus?.().catch(() => null) ??
        Promise.resolve(null),
      window.agyDesktop.securityPrivacy.getCostGuardrailStatus?.().catch(() => null) ??
        Promise.resolve(null),
    ]);
    if (sb) setSandboxStatus(sb);
    if (cg) setCostStatus(cg);
  }, []);

  useEffect(() => {
    void loadStatuses();
  }, [loadStatuses]);

  const handleSaveAll = async () => {
    setSaving(true);
    try {
      const nextSandbox: CommandSandboxConfig = {
        ...sandboxDraft,
        dockerImage: sandboxDraft.dockerImage.trim() || "node:22-slim",
      };
      const nextCost: CostGuardrailConfig = {
        ...costDraft,
        dailyBudgetUsd: parseOptionalBudget(dailyBudgetInput, 10_000),
        sessionBudgetUsd: parseOptionalBudget(sessionBudgetInput, 1_000),
        perBotDailyBudgetUsd: parseOptionalBudget(perBotBudgetInput, 1_000),
        maxTurnsPerAutoRun: Math.max(1, Math.min(100, Math.round(costDraft.maxTurnsPerAutoRun))),
      };
      const nextTelemetry: TelemetryConfig = {
        ...telemetryDraft,
        otlpEndpoint: telemetryDraft.otlpEndpoint.trim(),
        serviceName: telemetryDraft.serviceName.trim() || "agy-desktop",
      };
      await updateConfig({
        commandSandbox: nextSandbox,
        costGuardrails: nextCost,
        telemetry: nextTelemetry,
      });
      await loadStatuses();
      showToast(
        isZh ? "沙箱、费用熔断与遥测配置已保存" : "Sandbox, cost guardrails & telemetry saved",
        "success",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleTestTelemetry = async () => {
    if (!window.agyDesktop.securityPrivacy.testTelemetry) {
      showToast(isZh ? "当前宿主未启用遥测测试接口" : "Telemetry test API unavailable", "info");
      return;
    }
    setTestingTelemetry(true);
    setTelemetryTestRes(null);
    try {
      const res = await window.agyDesktop.securityPrivacy.testTelemetry({
        otlpEndpoint: telemetryDraft.otlpEndpoint.trim(),
        headers: telemetryDraft.headers,
      });
      setTelemetryTestRes(res);
      showToast(
        res.ok
          ? isZh
            ? `OTLP 连通正常 (${res.latencyMs}ms)`
            : `OTLP reachable (${res.latencyMs}ms)`
          : res.error || (isZh ? "OTLP 连通性测试失败" : "OTLP connectivity test failed"),
        res.ok ? "success" : "error",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setTelemetryTestRes({
        ok: false,
        status: null,
        latencyMs: 0,
        endpoint: telemetryDraft.otlpEndpoint.trim(),
        error: msg,
      });
      showToast(msg, "error");
    } finally {
      setTestingTelemetry(false);
    }
  };

  const dailyPct =
    costStatus?.dailyPercent != null
      ? Math.max(0, Math.min(100, Math.round(costStatus.dailyPercent)))
      : null;

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <ShieldAlert className="h-3.5 w-3.5 text-[var(--status-info)]" />
            <span>
              {isZh
                ? "企业级运行护栏（OS 沙箱 · 费用硬限额 · OTel 遥测）"
                : "Enterprise Runtime Guardrails (Sandbox · Cost Breaker · OTel)"}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {isZh
              ? "隔离 Agent 命令执行环境、对每日/单会话 LLM 支出实施硬限额熔断，并导出 OpenTelemetry GenAI 追踪。"
              : "Isolate command execution, enforce LLM spend circuit breakers, and export OpenTelemetry GenAI traces."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatuses()}
          title={isZh ? "刷新运行状态" : "Refresh status"}
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 1. OS-Level Command Sandbox */}
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Box className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>{isZh ? "OS 级命令沙箱" : "OS Command Sandbox"}</span>
          </div>
          {sandboxStatus && (
            <div className="flex flex-wrap items-center gap-1 text-[10.5px]">
              <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[var(--text-muted)]">
                {sandboxStatus.platform}
              </span>
              {sandboxStatus.availableBackends.map((bk) => (
                <span
                  key={bk}
                  className={`rounded px-1.5 py-0.5 font-mono ${
                    bk === sandboxStatus.recommendedBackend
                      ? "bg-[var(--status-success-soft)] text-[var(--status-success)]"
                      : "bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
                  }`}
                >
                  {bk}
                </span>
              ))}
            </div>
          )}
        </div>
        {sandboxStatus?.notes && (
          <p className="mb-2.5 text-[11px] text-[var(--text-muted)]">{sandboxStatus.notes}</p>
        )}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{isZh ? "沙箱模式" : "Mode"}</span>
            <select
              value={sandboxDraft.mode}
              onChange={(e) =>
                setSandboxDraft((prev) => ({
                  ...prev,
                  mode: e.target.value as CommandSandboxMode,
                }))
              }
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
            >
              <option value="off">{isZh ? "关闭 (off)" : "Off"}</option>
              <option value="auto">{isZh ? "自动降级 (auto)" : "Auto"}</option>
              <option value="strict">{isZh ? "严格强制 (strict)" : "Strict"}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">
              {isZh ? "优先后端" : "Backend Preference"}
            </span>
            <select
              value={sandboxDraft.backendPreference}
              onChange={(e) =>
                setSandboxDraft((prev) => ({
                  ...prev,
                  backendPreference: e.target.value as CommandSandboxBackend,
                }))
              }
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            >
              <option value="auto">auto</option>
              <option value="seatbelt">seatbelt</option>
              <option value="bwrap">bwrap</option>
              <option value="docker">docker</option>
              <option value="restricted-env">restricted-env</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">
              {isZh ? "Docker 镜像" : "Docker Image"}
            </span>
            <input
              type="text"
              value={sandboxDraft.dockerImage}
              onChange={(e) =>
                setSandboxDraft((prev) => ({ ...prev, dockerImage: e.target.value }))
              }
              placeholder="node:22-slim"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
        </div>
        <label className="mt-2.5 inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={sandboxDraft.allowNetwork}
            onChange={(e) =>
              setSandboxDraft((prev) => ({ ...prev, allowNetwork: e.target.checked }))
            }
            className="h-3.5 w-3.5 rounded accent-[var(--accent-neutral)]"
          />
          <span>
            {isZh ? "允许沙箱内进程访问网络 (allowNetwork)" : "Allow network access inside sandbox"}
          </span>
        </label>
      </div>

      {/* 2. LLM Financial / Step Circuit Breaker */}
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <DollarSign className="h-3.5 w-3.5 text-[var(--status-warning)]" />
            <span>{isZh ? "LLM 费用硬限额熔断" : "LLM Cost & Turn Circuit Breaker"}</span>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={costDraft.enabled}
              onChange={(e) => setCostDraft((prev) => ({ ...prev, enabled: e.target.checked }))}
              className="h-3.5 w-3.5 rounded accent-[var(--accent-neutral)]"
            />
            <span>{isZh ? "启用熔断" : "Enabled"}</span>
          </label>
        </div>

        {costStatus && (
          <div className="mb-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-[var(--text-secondary)]">
                {isZh ? "今日累计支出" : "Spent Today"}:{" "}
                <strong className="font-mono text-[var(--text-primary)]">
                  ${costStatus.dailySpentUsd.toFixed(4)}
                </strong>
                {costStatus.dailyBudgetUsd != null
                  ? ` / $${costStatus.dailyBudgetUsd.toFixed(2)}`
                  : isZh
                    ? "（未设日限额）"
                    : " (no daily limit)"}
              </span>
              {dailyPct != null && (
                <span
                  className={`font-mono font-medium ${
                    dailyPct >= 90
                      ? "text-[var(--status-error)]"
                      : dailyPct >= 70
                        ? "text-[var(--status-warning)]"
                        : "text-[var(--status-success)]"
                  }`}
                >
                  {dailyPct}%
                </span>
              )}
            </div>
            {dailyPct != null && (
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-hover)]">
                <div
                  style={{ width: `${dailyPct}%` }}
                  className={`h-full rounded-full transition-all ${
                    dailyPct >= 90
                      ? "bg-[var(--status-error)]"
                      : dailyPct >= 70
                        ? "bg-[var(--status-warning)]"
                        : "bg-[var(--status-success)]"
                  }`}
                />
              </div>
            )}
            {costStatus.recentTrips.length > 0 && (
              <div className="mt-2 flex flex-col gap-1 border-t border-[var(--border-subtle)] pt-2">
                <div className="text-[10.5px] font-medium text-[var(--text-muted)]">
                  {isZh ? "近期熔断记录" : "Recent Circuit Trips"}
                </div>
                {costStatus.recentTrips.slice(0, 3).map((trip) => (
                  <div
                    key={`${trip.at}-${trip.scope}`}
                    className="flex items-center justify-between gap-2 text-[10.5px]"
                  >
                    <span className="truncate font-mono text-[var(--status-error)]">
                      [{trip.scope}] ${trip.spent.toFixed(3)} / ${trip.limit.toFixed(2)} (
                      {trip.blocked ? "blocked" : "warn"})
                    </span>
                    <span className="shrink-0 font-mono text-[var(--text-muted)]">
                      {new Date(trip.at).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-5">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">{isZh ? "触发动作" : "Action"}</span>
            <select
              value={costDraft.action}
              onChange={(e) =>
                setCostDraft((prev) => ({
                  ...prev,
                  action: e.target.value as CostGuardrailAction,
                }))
              }
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
            >
              <option value="block">{isZh ? "拦截 (block)" : "Block"}</option>
              <option value="warn">{isZh ? "告警 (warn)" : "Warn"}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">
              {isZh ? "日预算 ($)" : "Daily ($)"}
            </span>
            <input
              type="number"
              min={0.01}
              step={0.5}
              value={dailyBudgetInput}
              onChange={(e) => setDailyBudgetInput(e.target.value)}
              placeholder="10.00"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">
              {isZh ? "单会话 ($)" : "Session ($)"}
            </span>
            <input
              type="number"
              min={0.01}
              step={0.25}
              value={sessionBudgetInput}
              onChange={(e) => setSessionBudgetInput(e.target.value)}
              placeholder="2.00"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">
              {isZh ? "单 Bot 日限 ($)" : "Per-Bot ($)"}
            </span>
            <input
              type="number"
              min={0.01}
              step={0.5}
              value={perBotBudgetInput}
              onChange={(e) => setPerBotBudgetInput(e.target.value)}
              placeholder="5.00"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">
              {isZh ? "自动最大轮数" : "Max Auto Turns"}
            </span>
            <input
              type="number"
              min={1}
              max={100}
              value={costDraft.maxTurnsPerAutoRun}
              onChange={(e) =>
                setCostDraft((prev) => ({
                  ...prev,
                  maxTurnsPerAutoRun: Number(e.target.value) || 12,
                }))
              }
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
        </div>
      </div>

      {/* 3. OpenTelemetry GenAI Telemetry */}
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Activity className="h-3.5 w-3.5 text-[var(--status-running)]" />
            <span>{isZh ? "OpenTelemetry GenAI 遥测" : "OpenTelemetry GenAI Telemetry"}</span>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={telemetryDraft.enabled}
              onChange={(e) =>
                setTelemetryDraft((prev) => ({ ...prev, enabled: e.target.checked }))
              }
              className="h-3.5 w-3.5 rounded accent-[var(--accent-neutral)]"
            />
            <span>{isZh ? "启用 OTLP 导出" : "Enabled"}</span>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs sm:col-span-2">
            <span className="text-[var(--text-secondary)]">
              {isZh ? "OTLP/HTTP Endpoint" : "OTLP/HTTP Endpoint"}
            </span>
            <input
              type="text"
              value={telemetryDraft.otlpEndpoint}
              onChange={(e) =>
                setTelemetryDraft((prev) => ({ ...prev, otlpEndpoint: e.target.value }))
              }
              placeholder="http://127.0.0.1:4318/v1/traces"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-[var(--text-secondary)]">
              {isZh ? "服务名 (service.name)" : "Service Name"}
            </span>
            <input
              type="text"
              value={telemetryDraft.serviceName}
              onChange={(e) =>
                setTelemetryDraft((prev) => ({ ...prev, serviceName: e.target.value }))
              }
              placeholder="agy-desktop"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
            />
          </label>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={telemetryDraft.capturePrompts}
              onChange={(e) =>
                setTelemetryDraft((prev) => ({ ...prev, capturePrompts: e.target.checked }))
              }
              className="h-3.5 w-3.5 rounded accent-[var(--accent-neutral)]"
            />
            <span>
              {isZh
                ? "在 Span 中记录提示词内容 (capturePrompts，默认脱敏关闭)"
                : "Capture prompt contents in spans (capturePrompts)"}
            </span>
          </label>
          <button
            type="button"
            disabled={testingTelemetry || !telemetryDraft.otlpEndpoint.trim()}
            onClick={() => void handleTestTelemetry()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            {testingTelemetry ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Activity className="h-3 w-3" />
            )}
            <span>{isZh ? "测试 OTLP 连通性" : "Test OTLP Connectivity"}</span>
          </button>
        </div>

        {telemetryTestRes && (
          <div
            className={`mt-2 flex items-center gap-1.5 text-[11px] ${
              telemetryTestRes.ok ? "text-[var(--status-success)]" : "text-[var(--status-error)]"
            }`}
          >
            {telemetryTestRes.ok ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <XCircle className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="truncate">
              {telemetryTestRes.ok
                ? `HTTP ${telemetryTestRes.status ?? 200} · ${telemetryTestRes.latencyMs}ms · ${telemetryTestRes.endpoint}`
                : (telemetryTestRes.error ?? "Connection failed")}
            </span>
          </div>
        )}
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSaveAll()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Save className="h-3.5 w-3.5" />
          )}
          <span>{isZh ? "保存企业护栏配置" : "Save Enterprise Guardrails"}</span>
        </button>
      </div>
    </div>
  );
}
