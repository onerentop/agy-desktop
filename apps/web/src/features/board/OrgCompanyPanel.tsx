import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_PROFILE,
  type MemoryBotProfile,
  type TeamBoardSnapshot,
  type TeamTaskItem,
  type TokenUsageBot,
} from "@agy-desktop/shared";
import {
  AlertTriangle,
  Bot,
  Building2,
  CheckCircle2,
  Circle,
  Clock,
  DollarSign,
  FolderGit2,
  Lock,
  Network,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  Target,
  Trash2,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { buildOrgHierarchy, wouldCreateReportingCycle } from "./orgHierarchy.ts";

export interface OrgCompanyPanelProps {
  defaultProjectId: string | null;
}

export function OrgCompanyPanel({ defaultProjectId }: OrgCompanyPanelProps) {
  const { i18n } = useTranslation();
  const isZh = (i18n.resolvedLanguage ?? i18n.language ?? "zh-CN").toLowerCase().startsWith("zh");

  const projects = useAppStore((s) => s.projects);
  const ltmConfig = useAppStore((s) => s.config.longTermMemory);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const showToast = useAppStore((s) => s.showToast);

  const activeProjects = useMemo(() => projects.filter((p) => !p.archived), [projects]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    defaultProjectId ?? activeProjects[0]?.id ?? "",
  );
  const [boardSnap, setBoardSnap] = useState<TeamBoardSnapshot | null>(null);
  const [botUsageById, setBotUsageById] = useState<Record<string, TokenUsageBot>>({});
  const [loading, setLoading] = useState(false);

  // Org governance inline editor state
  const [editingBotId, setEditingBotId] = useState<string | null>(null);
  const [roleDraft, setRoleDraft] = useState("");
  const [managerDraft, setManagerDraft] = useState("");
  const [budgetDraft, setBudgetDraft] = useState("");

  // Quick ticket creation with Goal Ancestry + Wake-on-Assignment + Deterministic Verification Gate
  const [taskTitle, setTaskTitle] = useState("");
  const [goalSummary, setGoalSummary] = useState("");
  const [assigneeBotId, setAssigneeBotId] = useState("");
  const [blockedById, setBlockedById] = useState("");
  const [verificationCommand, setVerificationCommand] = useState("");
  const [autoWake, setAutoWake] = useState(true);
  const [creatingTask, setCreatingTask] = useState(false);

  const bots = useMemo<MemoryBotProfile[]>(() => {
    const list = ltmConfig?.bots ?? [];
    return list.length > 0 ? list : [DEFAULT_MEMORY_BOT_PROFILE];
  }, [ltmConfig?.bots]);

  const botById = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);

  const effectiveProjectId = selectedProjectId.trim() || null;

  const refreshData = useCallback(async () => {
    setLoading(true);
    try {
      const [snap, stats] = await Promise.all([
        window.agyDesktop.team.getSnapshot(effectiveProjectId),
        window.agyDesktop.stats.tokenUsage(30).catch(() => null),
      ]);
      setBoardSnap(snap);
      const usageMap: Record<string, TokenUsageBot> = {};
      for (const row of stats?.byBot ?? []) {
        if (row.botId) usageMap[row.botId] = row;
      }
      setBotUsageById(usageMap);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setLoading(false);
    }
  }, [effectiveProjectId, showToast]);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  // Group Bots into Org Chart hierarchy (top-level executives reporting to Board vs direct reports).
  // Cycle-safe: reporting loops from imported blueprints are broken so no Bot disappears or recurses forever.
  const { rootBots, childrenByManagerId } = useMemo(() => buildOrgHierarchy(bots), [bots]);

  const mutateBot = async (
    botId: string,
    updater: (bot: MemoryBotProfile) => MemoryBotProfile,
    toastMsg: string,
  ) => {
    const latestLtm =
      useAppStore.getState().config.longTermMemory ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
    const nextBots = latestLtm.bots.map((b) =>
      b.id === botId ? updater({ ...b, updatedAt: Date.now() }) : b,
    );
    await updateConfig({
      longTermMemory: {
        ...latestLtm,
        bots: nextBots,
      },
    });
    showToast(toastMsg, "success");
  };

  const openGovernanceEditor = (bot: MemoryBotProfile) => {
    setEditingBotId(bot.id);
    setRoleDraft(bot.roleTitle ?? "");
    setManagerDraft(bot.reportsToBotId ?? "");
    setBudgetDraft(
      typeof bot.monthlyBudgetUsd === "number" && bot.monthlyBudgetUsd > 0
        ? String(bot.monthlyBudgetUsd)
        : "",
    );
  };

  const saveGovernance = async (bot: MemoryBotProfile) => {
    const parsedBudget = budgetDraft.trim() ? Number(budgetDraft.trim()) : null;
    if (parsedBudget !== null && (!Number.isFinite(parsedBudget) || parsedBudget <= 0)) {
      showToast(
        isZh ? "月度预算必须为正数美元" : "Monthly budget must be a positive USD value",
        "error",
      );
      return;
    }
    const nextMgr = managerDraft.trim() || null;
    if (wouldCreateReportingCycle(bots, bot.id, nextMgr)) {
      showToast(
        nextMgr === bot.id
          ? isZh
            ? "不能将自己设为直属上级"
            : "A Bot cannot report to itself"
          : isZh
            ? "该汇报关系会形成循环（上级链路回到自己），请改选其他上级"
            : "This reporting line would create a cycle; choose another manager",
        "error",
      );
      return;
    }
    await mutateBot(
      bot.id,
      (cur) => ({
        ...cur,
        roleTitle: roleDraft.trim().slice(0, 64),
        reportsToBotId: nextMgr,
        monthlyBudgetUsd: parsedBudget,
      }),
      isZh ? `已更新「${bot.name}」组织与预算治理配置` : `Updated governance for "${bot.name}"`,
    );
    setEditingBotId(null);
  };

  const handleTogglePause = async (bot: MemoryBotProfile) => {
    const nextPaused = !bot.paused;
    await mutateBot(
      bot.id,
      (cur) => ({ ...cur, paused: nextPaused }),
      nextPaused
        ? isZh
          ? `已暂停「${bot.name}」（阻止新唤醒与运行）`
          : `Paused "${bot.name}"`
        : isZh
          ? `已恢复「${bot.name}」运行权限`
          : `Resumed "${bot.name}"`,
    );
  };

  const handleCreateTicket = async () => {
    const title = taskTitle.trim();
    if (!title || creatingTask) return;
    setCreatingTask(true);
    try {
      await window.agyDesktop.team.createTask({
        projectId: effectiveProjectId,
        title,
        goalSummary: goalSummary.trim() || undefined,
        assigneeBotId: assigneeBotId.trim() || null,
        blockedBy: blockedById.trim() ? [blockedById.trim()] : [],
        autoWakeOnAssign: Boolean(assigneeBotId.trim()) && autoWake,
        verificationCommand: verificationCommand.trim() || undefined,
      });
      setTaskTitle("");
      setBlockedById("");
      setVerificationCommand("");
      showToast(
        assigneeBotId && autoWake
          ? isZh
            ? "工单已创建，正在自动唤醒指派 Bot 执行"
            : "Ticket created & assignee Bot waking up"
          : isZh
            ? "工单已创建"
            : "Ticket created",
        "success",
      );
      await refreshData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCreatingTask(false);
    }
  };

  const handleCompleteTicket = async (task: TeamTaskItem) => {
    try {
      await window.agyDesktop.team.updateTask({
        taskId: task.id,
        status: "completed",
        notes: task.notes || (isZh ? "董事会手动标记完成" : "Marked completed by Board"),
      });
      showToast(
        isZh ? "工单已完成，已自动检查并解锁下游依赖工单" : "Ticket completed; downstream unlocked",
        "success",
      );
      await refreshData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleDeleteTicket = async (taskId: string) => {
    try {
      await window.agyDesktop.team.deleteTask(taskId);
      await refreshData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const renderBotCard = (bot: MemoryBotProfile, depth = 0) => {
    const usage = botUsageById[bot.id];
    const spent = usage?.estimatedCostUsd ?? 0;
    const limit = bot.monthlyBudgetUsd ?? null;
    const ratio = limit && limit > 0 ? Math.min(1.5, spent / limit) : 0;
    const pct = limit && limit > 0 ? Math.round((spent / limit) * 100) : null;
    const barCls =
      pct !== null && pct >= 100
        ? "bg-[var(--status-error)]"
        : pct !== null && pct >= 80
          ? "bg-[var(--status-warning)]"
          : "bg-[var(--status-success)]";
    const directReports = childrenByManagerId.get(bot.id) ?? [];
    const isEditing = editingBotId === bot.id;

    return (
      <div
        key={bot.id}
        className={depth > 0 ? "ml-5 border-l border-[var(--border-subtle)] pl-3" : ""}
      >
        <div
          className={`rounded-xl border p-3 transition-colors ${
            bot.paused
              ? "border-[var(--status-warning)]/50 bg-[var(--bg-elevated)] opacity-85"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)]"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Bot className="h-4 w-4 shrink-0 text-[var(--status-accent)]" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                    {bot.name}
                  </span>
                  {bot.roleTitle && (
                    <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-px text-[10px] text-[var(--text-secondary)]">
                      {bot.roleTitle}
                    </span>
                  )}
                  {bot.paused && (
                    <span className="rounded-full bg-[var(--status-warning)]/15 px-2 py-px text-[10px] font-medium text-[var(--status-warning)]">
                      {isZh ? "已暂停" : "Paused"}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-[var(--text-muted)]">
                  <span>{bot.modelId ?? (isZh ? "默认模型" : "default")}</span>
                  <span>·</span>
                  <span>
                    {isZh ? "30天消耗" : "30d"}: ${spent.toFixed(3)}
                    {limit
                      ? ` / $${limit.toFixed(2)} (${pct}%)`
                      : ` (${isZh ? "无上限" : "no cap"})`}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => (isEditing ? setEditingBotId(null) : openGovernanceEditor(bot))}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Settings2 className="h-3 w-3" />
                <span>{isZh ? "治理" : "Govern"}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleTogglePause(bot)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium ${
                  bot.paused
                    ? "border-[var(--status-success)]/40 bg-[var(--status-success)]/10 text-[var(--status-success)]"
                    : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                {bot.paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                <span>{bot.paused ? (isZh ? "恢复" : "Resume") : isZh ? "暂停" : "Pause"}</span>
              </button>
            </div>
          </div>

          {limit && limit > 0 && (
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
              <div
                className={`h-full rounded-full ${barCls}`}
                style={{ width: `${Math.min(100, Math.round(ratio * 100))}%` }}
              />
            </div>
          )}

          {isEditing && (
            <div className="mt-3 grid grid-cols-1 gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 sm:grid-cols-4">
              <input
                type="text"
                value={roleDraft}
                onChange={(e) => setRoleDraft(e.target.value)}
                placeholder={isZh ? "岗位头衔（如 CTO）" : "Role Title"}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
              <select
                value={managerDraft}
                onChange={(e) => setManagerDraft(e.target.value)}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              >
                <option value="">{isZh ? "直报：董事会（用户）" : "Reports to: Board"}</option>
                {bots
                  .filter((candidate) => candidate.id !== bot.id)
                  .map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {isZh ? `汇报给：${candidate.name}` : `Reports to: ${candidate.name}`}
                    </option>
                  ))}
              </select>
              <div className="relative">
                <DollarSign className="pointer-events-none absolute top-1.5 left-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={budgetDraft}
                  onChange={(e) => setBudgetDraft(e.target.value)}
                  placeholder={isZh ? "月预算上限(USD)" : "Monthly USD cap"}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1 pr-2 pl-6 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
              </div>
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditingBotId(null)}
                  className="rounded-md px-2 py-1 text-xs text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                >
                  {isZh ? "取消" : "Cancel"}
                </button>
                <button
                  type="button"
                  onClick={() => void saveGovernance(bot)}
                  className="rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90"
                >
                  {isZh ? "保存" : "Save"}
                </button>
              </div>
            </div>
          )}
        </div>

        {directReports.length > 0 && (
          <div className="mt-2 flex flex-col gap-2">
            {directReports.map((child) => renderBotCard(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  const tasks = boardSnap?.tasks ?? [];
  const openTasks = tasks.filter((t) => t.status !== "completed");

  return (
    <div className="flex flex-col gap-5">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
        <div className="flex items-center gap-2">
          <Building2 className="h-4 w-4 text-[var(--status-accent)]" />
          <div>
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              {isZh
                ? "AI 虚拟公司治理 · 组织架构与指派唤醒工单（Paperclip 模式）"
                : "AI Organization & Wake-on-Assignment Tickets"}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              {isZh
                ? "董事会下达目标血缘 → 指派即自动唤醒 Bot 原子认领 → 前置完结自动解锁下游 → 80% 预警 / 100% 暂停"
                : "Goal Ancestry + Atomic Checkout + Wake-on-Assignment + Monthly Budget Circuit Breakers"}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5">
            <FolderGit2 className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            >
              <option value="">{isZh ? "全局工作区" : "Global Workspace"}</option>
              {activeProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void refreshData()}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
            <span>{isZh ? "刷新" : "Refresh"}</span>
          </button>
        </div>
      </div>

      {/* Section 1: Org Chart */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Network className="h-4 w-4 text-[var(--status-accent)]" />
            <span>
              {isZh ? "组织架构与月度预算硬闸（Org Chart）" : "Org Chart & Monthly Budgets"}
            </span>
          </div>
          <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
            {isZh
              ? `董事会（你）直管 ${rootBots.length} 位 · 共 ${bots.length} 位 Bot`
              : `${bots.length} Bots`}
          </span>
        </div>
        <div className="flex flex-col gap-2.5">{rootBots.map((bot) => renderBotCard(bot, 0))}</div>
      </div>

      {/* Section 2: Tickets + Goal Ancestry + Wake-on-Assignment */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
            <Target className="h-4 w-4 text-[var(--status-accent)]" />
            <span>
              {isZh
                ? "目标血缘与指派唤醒工单（Tickets · Wake-on-Assignment）"
                : "Tickets & Goal Ancestry"}
            </span>
          </div>
          <span className="font-mono text-[11px] text-[var(--text-muted)]">
            {openTasks.length} {isZh ? "活跃" : "active"} / {tasks.length} {isZh ? "总计" : "total"}
          </span>
        </div>

        {/* Create Ticket Form */}
        <div className="mb-4 grid grid-cols-1 gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 sm:grid-cols-2">
          <input
            type="text"
            value={taskTitle}
            onChange={(e) => setTaskTitle(e.target.value)}
            placeholder={
              isZh
                ? "工单标题（例如：排查登录态竞态并补回归单测）"
                : "Ticket title (e.g. Fix auth race & add tests)"
            }
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
          <input
            type="text"
            value={goalSummary}
            onChange={(e) => setGoalSummary(e.target.value)}
            placeholder={
              isZh
                ? "顶层目标血缘 Goal Ancestry（可选，防多轮跑偏）"
                : "Top-level Goal Ancestry (optional)"
            }
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
          <select
            value={assigneeBotId}
            onChange={(e) => setAssigneeBotId(e.target.value)}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          >
            <option value="">{isZh ? "指派执行 Bot（可选）" : "Assign Bot (optional)"}</option>
            {bots.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
                {b.roleTitle ? ` · ${b.roleTitle}` : ""}
                {b.paused ? (isZh ? " [已暂停]" : " [Paused]") : ""}
              </option>
            ))}
          </select>
          <select
            value={blockedById}
            onChange={(e) => setBlockedById(e.target.value)}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          >
            <option value="">
              {isZh ? "前置依赖工单（无则立刻可执行）" : "Blocked by (none)"}
            </option>
            {openTasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.id} · {t.title}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={verificationCommand}
            onChange={(e) => setVerificationCommand(e.target.value)}
            placeholder={
              isZh
                ? "确定性验收门禁命令（可选，如 pnpm typecheck 或 cargo test，退出码=0 才允许结单）"
                : "Deterministic Verification Gate command (optional, e.g. pnpm typecheck)"
            }
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] sm:col-span-2"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
            <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={autoWake}
                onChange={(e) => setAutoWake(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--status-accent)]"
              />
              <Zap className="h-3.5 w-3.5 text-[var(--status-accent)]" />
              <span>
                {isZh
                  ? "指派或依赖解锁时自动唤醒目标 Bot 并原子认领"
                  : "Auto-wake assigned Bot on assignment / dependency unlock"}
              </span>
            </label>
            <button
              type="button"
              disabled={!taskTitle.trim() || creatingTask}
              onClick={() => void handleCreateTicket()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isZh ? "发布工单" : "Create Ticket"}</span>
            </button>
          </div>
        </div>

        {/* Ticket List */}
        {tasks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-muted)]">
            {isZh
              ? "当前工作区暂无工单。发布一条工单并指派给研发 Bot，开启自动唤醒流转。"
              : "No tickets yet. Create a ticket and assign a Bot to trigger Wake-on-Assignment."}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {tasks.map((task) => {
              const assignee = task.assigneeBotId
                ? (botById.get(task.assigneeBotId) ?? null)
                : null;
              const statusIcon =
                task.status === "completed" ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-success)]" />
                ) : task.status === "blocked" ? (
                  <Lock className="h-3.5 w-3.5 text-[var(--status-warning)]" />
                ) : task.status === "in_progress" ? (
                  <Clock className="h-3.5 w-3.5 text-[var(--status-running)]" />
                ) : (
                  <Circle className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                );
              return (
                <div
                  key={task.id}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {statusIcon}
                      <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                        {task.id}
                      </span>
                      <span className="font-semibold text-[var(--text-primary)]">{task.title}</span>
                      {assignee && (
                        <span className="rounded-full border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-2 py-px text-[10px] font-medium text-[var(--status-accent)]">
                          @{assignee.name}
                        </span>
                      )}
                      {task.blockedBy.length > 0 && (
                        <span className="rounded-full bg-[var(--status-warning)]/15 px-2 py-px font-mono text-[10px] text-[var(--status-warning)]">
                          blockedBy: {task.blockedBy.join(", ")}
                        </span>
                      )}
                      {task.verificationResult?.status === "passed" ? (
                        <span className="rounded-full bg-[var(--status-success)]/15 px-2 py-px font-mono text-[10px] font-medium text-[var(--status-success)]">
                          {isZh ? "✓ 门禁通过" : "✓ Gate passed"} ({task.verificationResult.command}
                          )
                        </span>
                      ) : task.verificationResult?.status === "failed" ? (
                        <span className="rounded-full bg-[var(--status-error)]/15 px-2 py-px font-mono text-[10px] font-medium text-[var(--status-error)]">
                          {isZh ? "✕ 门禁拦截" : "✕ Gate failed"} (exit{" "}
                          {String(task.verificationResult.exitCode ?? "err")})
                        </span>
                      ) : task.verificationCommand ? (
                        <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-px font-mono text-[10px] text-[var(--text-secondary)]">
                          Gate: {task.verificationCommand}
                        </span>
                      ) : null}
                    </div>
                    {task.goalSummary && (
                      <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                        <span className="font-medium">{isZh ? "目标血缘：" : "Goal: "}</span>
                        {task.goalSummary}
                      </div>
                    )}
                    {task.notes && (
                      <div className="mt-1 text-[11px] text-[var(--text-muted)]">{task.notes}</div>
                    )}
                    {task.verificationResult?.status === "failed" &&
                      task.verificationResult.outputExcerpt && (
                        <pre className="mt-1.5 max-h-24 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--status-error)]/30 bg-[var(--bg-elevated)] p-2 font-mono text-[10.5px] text-[var(--status-error)]">
                          {task.verificationResult.outputExcerpt}
                        </pre>
                      )}
                    {task.lastWakeError && (
                      <div className="mt-1 flex items-center gap-1 text-[11px] text-[var(--status-warning)]">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        <span>{task.lastWakeError}</span>
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {task.status !== "completed" && (
                      <button
                        type="button"
                        onClick={() => void handleCompleteTicket(task)}
                        className="rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        {isZh ? "标记完成" : "Complete"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDeleteTicket(task.id)}
                      aria-label={isZh ? "删除工单" : "Delete ticket"}
                      className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
