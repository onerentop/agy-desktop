import {
  buildCompanyBlueprintPreset,
  COMPANY_BLUEPRINT_CATALOG,
  type CompanyBlueprintId,
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  DEFAULT_MEMORY_BOT_ID,
  DEFAULT_MEMORY_BOT_PROFILE,
  DEFAULT_SECURITY_PRIVACY_CONFIG,
  type DevAutonomousSquadBundle,
  exportCompanyBlueprintJson,
  type MemoryBotProfile,
  parseCompanyBlueprintJson,
} from "@agy-desktop/shared";
import {
  BookOpen,
  Bot,
  CalendarClock,
  CheckCircle2,
  Download,
  FolderGit2,
  GitBranch,
  Loader2,
  Rocket,
  ShieldAlert,
  ShieldCheck,
  Upload,
  Users,
  X,
} from "lucide-react";
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../hooks/useFocusTrap.ts";
import { useAppStore } from "../../stores/appStore.ts";

export interface DeployDevSquadModalProps {
  open: boolean;
  onClose: () => void;
}

export function DeployDevSquadModal({ open, onClose }: DeployDevSquadModalProps) {
  const { t, i18n } = useTranslation();
  const isZh = (i18n.resolvedLanguage ?? i18n.language ?? "zh-CN").toLowerCase().startsWith("zh");

  const projects = useAppStore((s) => s.projects);
  const sessions = useAppStore((s) => s.sessions);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const runningSessions = useAppStore((s) => s.runningSessions);
  const models = useAppStore((s) => s.models);
  const config = useAppStore((s) => s.config);
  const updateConfig = useAppStore((s) => s.updateConfig);
  const deleteSession = useAppStore((s) => s.deleteSession);
  const refreshProjectsAndSessions = useAppStore((s) => s.refreshProjectsAndSessions);
  const selectSession = useAppStore((s) => s.selectSession);
  const showToast = useAppStore((s) => s.showToast);

  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, {
    active: open,
    onEscape: onClose,
  });

  const activeProjects = useMemo(() => projects.filter((p) => !p.archived), [projects]);

  const defaultProjectId = useMemo(() => {
    const activeSessProjectId = activeSessionId
      ? (sessions.find((s) => s.id === activeSessionId)?.projectId ?? null)
      : null;
    if (activeSessProjectId && activeProjects.some((p) => p.id === activeSessProjectId)) {
      return activeSessProjectId;
    }
    return activeProjects[0]?.id ?? "";
  }, [activeSessionId, sessions, activeProjects]);

  const [selectedBlueprintId, setSelectedBlueprintId] =
    useState<CompanyBlueprintId>("dev-autonomous-squad");
  const [importedBlueprint, setImportedBlueprint] = useState<{
    name: string;
    bundle: DevAutonomousSquadBundle;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [createGroups, setCreateGroups] = useState(true);
  const [createWorkflow, setCreateWorkflow] = useState(true);
  const [createRoutine, setCreateRoutine] = useState(true);
  const [mountAgentsKnowledge, setMountAgentsKnowledge] = useState(true);
  const [fixerUseWorktree, setFixerUseWorktree] = useState(false);
  const [enableTaintGuard, setEnableTaintGuard] = useState(true);
  const [deploying, setDeploying] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedBlueprintId("dev-autonomous-squad");
    setImportedBlueprint(null);
    setSelectedProjectId(defaultProjectId);
    setReplaceExisting(true);
    setCreateGroups(true);
    setCreateWorkflow(true);
    setCreateRoutine(true);
    setMountAgentsKnowledge(true);
    setFixerUseWorktree(false);
    setEnableTaintGuard(true);
    setDeploying(false);
  }, [open, defaultProjectId]);

  const selectedProject = useMemo(
    () => activeProjects.find((p) => p.id === selectedProjectId) ?? null,
    [activeProjects, selectedProjectId],
  );

  const cachedModels = useMemo(() => {
    if (models.length > 0) return models;
    return config.cachedModels ?? [];
  }, [models, config.cachedModels]);

  const previewBundle = useMemo(() => {
    if (importedBlueprint) return importedBlueprint.bundle;
    return buildCompanyBlueprintPreset(selectedBlueprintId, {
      projectId: selectedProject?.id ?? null,
      projectName: selectedProject?.name ?? (isZh ? "当前工作区" : "Workspace"),
      projectRootPath: mountAgentsKnowledge ? (selectedProject?.rootPath ?? null) : null,
      fixerUseWorktree,
      cachedModels,
      bankPrefix: config.longTermMemory?.bankPrefix ?? "agy",
      locale: i18n.resolvedLanguage ?? i18n.language,
    });
  }, [
    importedBlueprint,
    selectedBlueprintId,
    selectedProject,
    mountAgentsKnowledge,
    fixerUseWorktree,
    cachedModels,
    config.longTermMemory?.bankPrefix,
    i18n.resolvedLanguage,
    i18n.language,
    isZh,
  ]);

  const activeBlueprintMeta = useMemo(
    () =>
      COMPANY_BLUEPRINT_CATALOG.find((item) => item.id === selectedBlueprintId) ??
      COMPANY_BLUEPRINT_CATALOG[0],
    [selectedBlueprintId],
  );

  const handleExportBlueprint = () => {
    const json = exportCompanyBlueprintJson(previewBundle, {
      name:
        importedBlueprint?.name ??
        (isZh
          ? (activeBlueprintMeta?.nameZh ?? "AI 蓝图")
          : (activeBlueprintMeta?.nameEn ?? "AI Blueprint")),
      description: isZh
        ? (activeBlueprintMeta?.taglineZh ?? "")
        : (activeBlueprintMeta?.taglineEn ?? ""),
    });
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `agy-blueprint-${selectedBlueprintId}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(isZh ? "已导出整套公司蓝图 JSON" : "Exported company blueprint JSON", "success");
  };

  const handleImportBlueprintFile = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseCompanyBlueprintJson(text, {
        projectId: selectedProject?.id ?? null,
        bankPrefix: config.longTermMemory?.bankPrefix ?? "agy",
      });
      if (!parsed.ok) {
        showToast(parsed.error, "error");
        return;
      }
      setImportedBlueprint({ name: parsed.name, bundle: parsed.bundle });
      showToast(
        isZh
          ? `已导入蓝图「${parsed.name}」（${parsed.bundle.bots.length} 位 Bot），点击下方一键部署生效`
          : `Imported "${parsed.name}" (${parsed.bundle.bots.length} Bots)`,
        "success",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const removableBotCount = useMemo(() => {
    const existingBots = config.longTermMemory?.bots ?? [];
    return existingBots.filter((b) => !b.isDefault && b.id !== DEFAULT_MEMORY_BOT_ID).length;
  }, [config.longTermMemory?.bots]);

  const removableGroupCount = useMemo(
    () =>
      sessions.filter(
        (s) =>
          !s.archived &&
          !s.isScheduled &&
          Boolean(s.participantBotIds && s.participantBotIds.length >= 2) &&
          !runningSessions[s.id],
      ).length,
    [sessions, runningSessions],
  );

  if (!open) return null;

  const handleDeploy = async () => {
    if (deploying) return;
    setDeploying(true);
    try {
      const latestConfig = useAppStore.getState().config;
      const latestLtm = latestConfig.longTermMemory ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
      const latestSessions = useAppStore.getState().sessions;
      const latestRunning = useAppStore.getState().runningSessions;

      const bundle = importedBlueprint
        ? {
            ...importedBlueprint.bundle,
            groups: importedBlueprint.bundle.groups.map((g) => ({
              ...g,
              projectId: selectedProject?.id ?? null,
            })),
            workflow: {
              ...importedBlueprint.bundle.workflow,
              projectId: selectedProject?.id ?? null,
            },
            routine: {
              ...importedBlueprint.bundle.routine,
              projectId: selectedProject?.id ?? null,
            },
          }
        : buildCompanyBlueprintPreset(selectedBlueprintId, {
            projectId: selectedProject?.id ?? null,
            projectName: selectedProject?.name ?? (isZh ? "当前工作区" : "Workspace"),
            projectRootPath: mountAgentsKnowledge ? (selectedProject?.rootPath ?? null) : null,
            fixerUseWorktree,
            cachedModels,
            bankPrefix: latestLtm.bankPrefix || "agy",
            locale: i18n.resolvedLanguage ?? i18n.language,
          });

      const squadBotIdSet = new Set(bundle.bots.map((b) => b.id));
      const existingBots =
        latestLtm.bots.length > 0 ? latestLtm.bots : [DEFAULT_MEMORY_BOT_PROFILE];
      const defaultBot =
        existingBots.find((b) => b.isDefault || b.id === DEFAULT_MEMORY_BOT_ID) ??
        DEFAULT_MEMORY_BOT_PROFILE;

      const keptCustomBots: MemoryBotProfile[] = replaceExisting
        ? []
        : existingBots.filter(
            (b) => !b.isDefault && b.id !== DEFAULT_MEMORY_BOT_ID && !squadBotIdSet.has(b.id),
          );

      const nextBots: MemoryBotProfile[] = [defaultBot, ...bundle.bots, ...keptCustomBots];
      const nextBotIdSet = new Set(nextBots.map((b) => b.id));

      await updateConfig({
        longTermMemory: {
          ...latestLtm,
          defaultBotId: defaultBot.id,
          bots: nextBots,
        },
        ...(enableTaintGuard
          ? {
              securityPrivacy: {
                ...(latestConfig.securityPrivacy ?? DEFAULT_SECURITY_PRIVACY_CONFIG),
                taintGuardEnabled: true,
              },
            }
          : {}),
      });

      const nextGroupPolicies = { ...(useAppStore.getState().config.groupChatPolicies ?? {}) };
      let removedSessionCount = 0;

      if (replaceExisting) {
        for (const sess of latestSessions) {
          if (sess.archived || sess.isScheduled) continue;
          if (latestRunning[sess.id]) continue;
          const isGroup = Boolean(sess.participantBotIds && sess.participantBotIds.length >= 2);
          const isRemovedBotChat = Boolean(
            !isGroup && sess.botId && sess.botId !== defaultBot.id && !nextBotIdSet.has(sess.botId),
          );
          if (isGroup || isRemovedBotChat) {
            await deleteSession(sess.id);
            if (sess.id in nextGroupPolicies) {
              delete nextGroupPolicies[sess.id];
            }
            removedSessionCount += 1;
          }
        }
      }

      let primaryGroupSessionId: string | null = null;
      let createdGroupCount = 0;

      if (createGroups) {
        for (const group of bundle.groups) {
          const created = await window.agyDesktop.sessions.create({
            projectId: group.projectId,
            title: group.title,
            botId: group.primaryBotId,
            participantBotIds: group.participantBotIds,
            permissionMode: group.projectId ? group.permissionMode : "ask",
          });
          nextGroupPolicies[created.id] = group.policy;
          if (!primaryGroupSessionId) {
            primaryGroupSessionId = created.id;
          }
          createdGroupCount += 1;
        }
      }

      await updateConfig({ groupChatPolicies: nextGroupPolicies });

      let workflowUpserted = false;
      if (createWorkflow) {
        const existingWorkflows = await window.agyDesktop.workflows.list(
          selectedProject?.id ?? null,
        );
        const sameName = existingWorkflows.find((wf) => wf.name === bundle.workflow.name);
        await window.agyDesktop.workflows.upsert({
          ...bundle.workflow,
          ...(sameName ? { id: sameName.id } : {}),
        });
        workflowUpserted = true;
      }

      let routineUpserted = false;
      if (createRoutine) {
        const existingTasks = await window.agyDesktop.scheduled.list();
        const sameTask = existingTasks.find(
          (task) =>
            task.name === bundle.routine.name &&
            (task.projectId ?? null) === (bundle.routine.projectId ?? null),
        );
        if (sameTask) {
          await window.agyDesktop.scheduled.update({
            id: sameTask.id,
            botId: bundle.routine.botId,
            prompt: bundle.routine.prompt,
            scheduleKind: "daily",
            timeOfDay: bundle.routine.timeOfDay,
            permissionMode: bundle.routine.projectId ? bundle.routine.permissionMode : "ask",
            sessionStrategy: "reuse",
            enabled: bundle.routine.enabled,
          });
        } else {
          await window.agyDesktop.scheduled.create({
            name: bundle.routine.name,
            projectId: bundle.routine.projectId,
            botId: bundle.routine.botId,
            prompt: bundle.routine.prompt,
            scheduleKind: "daily",
            timeOfDay: bundle.routine.timeOfDay,
            permissionMode: bundle.routine.projectId ? bundle.routine.permissionMode : "ask",
            sessionStrategy: "reuse",
            enabled: bundle.routine.enabled,
          });
        }
        routineUpserted = true;
      }

      await refreshProjectsAndSessions();
      if (primaryGroupSessionId) {
        await selectSession(primaryGroupSessionId);
      }

      const summaryParts = [
        isZh ? `${bundle.bots.length} 位跨模型研发 Bot` : `${bundle.bots.length} Dev Bots`,
      ];
      if (createdGroupCount > 0) {
        summaryParts.push(isZh ? `${createdGroupCount} 个群聊` : `${createdGroupCount} groups`);
      }
      if (workflowUpserted) {
        summaryParts.push(isZh ? "1 条持续修复工作流" : "1 review-fix workflow");
      }
      if (routineUpserted) {
        summaryParts.push(isZh ? "1 条每日巡检 Routine" : "1 daily routine");
      }
      if (removedSessionCount > 0) {
        summaryParts.push(
          isZh ? `已清理 ${removedSessionCount} 个旧会话` : `cleaned ${removedSessionCount} old`,
        );
      }

      showToast(
        isZh
          ? `研发自主战队部署完成：${summaryParts.join(" · ")}`
          : `Dev squad deployed: ${summaryParts.join(" · ")}`,
        "success",
      );
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setDeploying(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? "一键部署软件研发自主排雷战队" : "Deploy Autonomous Dev Squad"}
      className="fixed inset-0 z-50 flex items-center justify-center p-5"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={onClose}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        ref={dialogRef}
        className="relative z-10 flex max-h-[calc(100vh-44px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--ds-shadow-popover)]"
      >
        <div className="flex h-13 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] text-[var(--status-accent)]">
              <Rocket className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                {isZh ? "一键部署软件研发自主排雷战队" : "Deploy Autonomous Dev Squad"}
              </div>
              <div className="truncate text-[11px] text-[var(--text-muted)]">
                {isZh
                  ? "跨模型对抗 + 确定性测试门禁 + 4 轮自动修复收敛，一句话持续排雷无需介入"
                  : "Cross-model friction + deterministic gates + bounded 4-round auto-fix loop"}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5">
          {/* Company Blueprint Template Selector + JSON Import/Export */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                {isZh ? "选择 AI 公司/战队蓝图模板" : "Choose Company Blueprint"}
              </span>
              <div className="flex items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={(e) => void handleImportBlueprintFile(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Upload className="h-3 w-3" />
                  <span>{isZh ? "导入蓝图 JSON" : "Import JSON"}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportBlueprint}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Download className="h-3 w-3" />
                  <span>{isZh ? "导出蓝图 JSON" : "Export JSON"}</span>
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {COMPANY_BLUEPRINT_CATALOG.map((bp) => {
                const active = !importedBlueprint && selectedBlueprintId === bp.id;
                return (
                  <button
                    key={bp.id}
                    type="button"
                    onClick={() => {
                      setImportedBlueprint(null);
                      setSelectedBlueprintId(bp.id);
                    }}
                    className={`rounded-lg border p-2.5 text-left transition-colors ${
                      active
                        ? "border-[var(--status-accent-border)] bg-[var(--status-accent-soft)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {isZh ? bp.nameZh : bp.nameEn}
                    </div>
                    <div className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-[var(--text-muted)]">
                      {isZh ? bp.taglineZh : bp.taglineEn}
                    </div>
                  </button>
                );
              })}
            </div>
            {importedBlueprint && (
              <div className="mt-2 flex items-center justify-between rounded-lg border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-2.5 py-1.5 text-[11px] text-[var(--status-accent)]">
                <span>
                  {isZh
                    ? `当前使用自定义导入蓝图：${importedBlueprint.name}（${importedBlueprint.bundle.bots.length} 位 Bot）`
                    : `Using imported blueprint: ${importedBlueprint.name}`}
                </span>
                <button
                  type="button"
                  onClick={() => setImportedBlueprint(null)}
                  className="underline hover:opacity-80"
                >
                  {isZh ? "恢复内置模板" : "Reset"}
                </button>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
            <label
              htmlFor="dev-squad-project"
              className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]"
            >
              <FolderGit2 className="h-3.5 w-3.5 text-[var(--status-accent)]" />
              <span>{isZh ? "目标绑定项目仓库" : "Target Project Workspace"}</span>
            </label>
            <select
              id="dev-squad-project"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            >
              <option value="">
                {isZh ? "不绑定项目（仅纯 Bot 评审模式，无法直接改代码）" : "Unbound (Read-only)"}
              </option>
              {activeProjects.map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {proj.name} — {proj.rootPath}
                </option>
              ))}
            </select>
            {!selectedProject && (
              <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-[var(--status-warning)]">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {isZh
                    ? "提示：未绑定项目时群聊与工作流无法读写本地代码，建议先在左侧添加项目仓库。"
                    : "Bind a project workspace so Bots can inspect files and run tests."}
                </span>
              </div>
            )}
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[var(--text-primary)]">
              <span className="flex items-center gap-1.5">
                <Bot className="h-3.5 w-3.5 text-[var(--status-accent)]" />
                <span>
                  {isZh
                    ? `5 位跨模型研发专职 Bot（保留默认「我的助理」）`
                    : "5 Specialized Cross-Model Dev Bots (Preserves Default Assistant)"}
                </span>
              </span>
              <span className="text-[10.5px] font-normal text-[var(--text-muted)]">
                {isZh ? "只读侦察 / 自动修复 / 独立门禁权限分离" : "Least-privilege role split"}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {previewBundle.bots.map((bot) => {
                const isReadOnly = bot.sandboxPolicy === "read-only";
                const isWorktree = bot.sandboxPolicy === "worktree";
                const badgeLabel = isReadOnly
                  ? "read-only"
                  : isWorktree
                    ? "worktree"
                    : (bot.maxPermissionMode ?? "auto");
                return (
                  <div
                    key={bot.id}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {bot.name}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        {bot.allowBuiltinMcp === false && (
                          <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-px font-mono text-[9px] text-[var(--text-muted)]">
                            min-tools
                          </span>
                        )}
                        <span
                          className={`rounded-full border px-1.5 py-px font-mono text-[9.5px] ${
                            isReadOnly
                              ? "border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                              : "border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] text-[var(--status-accent)]"
                          }`}
                        >
                          {badgeLabel}
                        </span>
                      </div>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
                      {bot.description}
                    </p>
                    <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[10px] text-[var(--text-secondary)]">
                      <span className="truncate">
                        {bot.modelId
                          ? `Model: ${bot.modelId}`
                          : isZh
                            ? "Model: 跟随全局默认"
                            : "Model: Default"}
                      </span>
                      {bot.knowledgePaths.length > 0 && (
                        <span className="shrink-0 text-[var(--status-success)]">
                          KB:{bot.knowledgePaths.length}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-xs">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={replaceExisting}
                onChange={(e) => setReplaceExisting(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-[var(--status-accent)]"
              />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-[var(--text-primary)]">
                  {isZh
                    ? `清理旧的非默认测试 Bot（${removableBotCount} 个）与旧群聊（${removableGroupCount} 个）`
                    : `Replace ${removableBotCount} custom Bots & ${removableGroupCount} old groups`}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {isZh
                    ? "始终保留默认「我的助理」与正在运行中的会话，不删除远端 Hindsight 长期记忆。"
                    : "Always keeps default Assistant and active running sessions."}
                </div>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={createGroups}
                onChange={(e) => setCreateGroups(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-[var(--status-accent)]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <Users className="h-3.5 w-3.5 text-[var(--status-accent)]" />
                  <span>
                    {isZh
                      ? "创建 2 个绑定项目的研发群聊（自主排雷战队 4 轮自动 + 安全盲审委员会）"
                      : "Create 2 project-bound dev group rooms"}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {isZh
                    ? "排雷战队启用 auto 权限 + 4 轮 roundtable，在群里发一句话即可自动扫雷、修复并验收。"
                    : "Bugfix squad runs with auto permissions + 4-round roundtable."}
                </div>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={createWorkflow}
                onChange={(e) => setCreateWorkflow(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-[var(--status-accent)]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <GitBranch className="h-3.5 w-3.5 text-[var(--status-accent)]" />
                  <span>
                    {isZh
                      ? "创建 4 节点 DAG 持续修复工作流（含失败重试与 LGTM 提前收敛）"
                      : "Create 4-node review-fix DAG Visual Workflow"}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {isZh
                    ? "Bug 猎手 → 研发决策官 → 全栈主程（重试 2 次）⇄ 验收门禁官（最多 4 轮，LGTM 即停）。"
                    : "Bug Hunter -> Arbiter -> Fixer (2 retries) <-> QA Gatekeeper (max 4 rounds)."}
                </div>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={createRoutine}
                onChange={(e) => setCreateRoutine(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-[var(--status-accent)]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <CalendarClock className="h-3.5 w-3.5 text-[var(--status-accent)]" />
                  <span>
                    {isZh
                      ? "创建每日 03:00 无人值守巡检 Routine（默认暂停，随时开启）"
                      : "Create daily 03:00 autonomous inspection Routine (paused by default)"}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {isZh
                    ? "无 Bug 时回复 NO_REPLY 零打扰；有实质修复时写入动态收件箱并推送简报。"
                    : "Silent NO_REPLY when healthy; reports only verified fixes."}
                </div>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={mountAgentsKnowledge}
                onChange={(e) => setMountAgentsKnowledge(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-[var(--status-accent)]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <BookOpen className="h-3.5 w-3.5 text-[var(--status-accent)]" />
                  <span>
                    {isZh
                      ? "自动为 5 位研发 Bot 挂载项目 AGENTS.md 规范知识库"
                      : "Auto-mount project AGENTS.md knowledge base for all 5 dev Bots"}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {isZh
                    ? "直接通过本地 RAG 注入仓库红线与构建命令，减少每轮重复探索 Token 消耗。"
                    : "Injects repository guidelines via local KB retrieval."}
                </div>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={fixerUseWorktree}
                onChange={(e) => setFixerUseWorktree(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-[var(--status-accent)]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <GitBranch className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span>
                    {isZh
                      ? "全栈主程启用独立 Git Worktree 沙箱（Devin 隔离分支范式，可选）"
                      : "Isolate Full-Stack Fixer in dedicated Git Worktree (optional)"}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {isZh
                    ? "开启后全栈主程在独立 Worktree 分支修改并验证，不直接改动主工作区。"
                    : "Edits happen in an isolated worktree branch instead of main workspace."}
                </div>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={enableTaintGuard}
                onChange={(e) => setEnableTaintGuard(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-[var(--status-accent)]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--status-success)]" />
                  <span>
                    {isZh
                      ? "同步开启外读污点护栏（OWASP ASI06 · 已豁免内部记忆与委派）"
                      : "Enable External Taint Guard (OWASP ASI06 · internal tools exempt)"}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {isZh
                    ? "日常开发命令与记忆检索零弹窗，仅在读取外部网页/第三方 MCP 后拦截高危执行。"
                    : "Zero prompts for normal dev/memory tools; protects against external injection."}
                </div>
              </div>
            </label>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--border-subtle)] px-5 py-3">
          <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
            <span>
              {isZh
                ? "所有变更经由内置安全通道原子写入，部署后立即生效"
                : "Applied atomically via built-in IPC"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={deploying}
              className="rounded-lg px-3 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={deploying}
              onClick={() => void handleDeploy()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {deploying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Rocket className="h-3.5 w-3.5" />
              )}
              <span>
                {deploying
                  ? isZh
                    ? "正在部署…"
                    : "Deploying…"
                  : isZh
                    ? "立即一键部署"
                    : "Deploy Squad Now"}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
