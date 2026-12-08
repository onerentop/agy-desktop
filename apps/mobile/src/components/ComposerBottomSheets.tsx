import {
  buildSelectableModelCatalog,
  type CliModelLabel,
  CUSTOM_ORCHESTRATOR_MODEL_ID,
  getSupportedEffortsForModel,
  isAnyOrchestratorModel,
  isCloudOrchestratorModel,
  isCustomOrchestratorModel,
  type ModelOption,
  type OrchestratorSettings,
  type PermissionMode,
  resolveEffectiveOrchestratorPair,
  type SessionMode,
  type SessionOrchestratorOverride,
} from "@agy-desktop/shared";
import {
  Camera,
  Check,
  FileText,
  Image as ImageIcon,
  Lock,
  Search,
  Shield,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useEscapeToClose } from "../hooks/useEscapeToClose.ts";

const MODE_OPTIONS: Array<{ value: SessionMode; label: string; desc: string }> = [
  { value: "agent", label: "Agent", desc: "自主分析、编辑文件并执行命令" },
  { value: "plan", label: "Plan", desc: "先产出完整实施计划，审批后再动手" },
  { value: "goal", label: "Goal", desc: "面向目标持续推进，直到达成验收" },
];

const PERMISSION_OPTIONS: Array<{ value: PermissionMode; label: string; desc: string }> = [
  { value: "ask", label: "Ask", desc: "每次关键操作前向手机发起审批" },
  { value: "accept-edits", label: "Accept Edits", desc: "自动允许改文件，命令仍需审批" },
  { value: "auto", label: "Auto", desc: "自动放行常规操作，高风险仍拦截" },
  { value: "full-access", label: "Full Access", desc: "完全放行（需桌面端开启远程授权）" },
];

export function AttachmentPickerSheet({
  open,
  onClose,
  onPickGallery,
  onPickCamera,
  onPickDocument,
}: {
  open: boolean;
  onClose: () => void;
  onPickGallery: () => void;
  onPickCamera: () => void;
  onPickDocument: () => void;
}) {
  useEscapeToClose(open, onClose);
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <button
        type="button"
        aria-label="关闭附件菜单"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="添加附件"
        className="safe-pb relative z-10 w-full rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 pb-4 pt-2.5 shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-subtle)]" />
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[15px] font-bold text-[var(--text-primary)]">添加附件</span>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onPickGallery();
            }}
            className="flex flex-col items-center gap-2 rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-4 transition enabled:active:scale-[0.96]"
          >
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
              <ImageIcon className="h-5 w-5" />
            </span>
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">相册图片</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onPickCamera();
            }}
            className="flex flex-col items-center gap-2 rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-4 transition enabled:active:scale-[0.96]"
          >
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--status-success-soft)] text-[var(--status-success-fg)]">
              <Camera className="h-5 w-5" />
            </span>
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">拍照上传</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onPickDocument();
            }}
            className="flex flex-col items-center gap-2 rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-4 transition enabled:active:scale-[0.96]"
          >
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)]">
              <FileText className="h-5 w-5" />
            </span>
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
              代码/文件
            </span>
          </button>
        </div>

        <p className="mt-3 text-center text-[11px] text-[var(--text-muted)]">
          大图自动压缩至高清 1600px，支持局域网与云端中继直传（单次最多 6 个）
        </p>
      </div>
    </div>
  );
}

export function ModePermissionSheet({
  open,
  mode,
  permissionMode,
  allowRemoteFullAccess,
  onClose,
  onChangeMode,
  onChangePermission,
}: {
  open: boolean;
  mode: SessionMode;
  permissionMode: PermissionMode;
  allowRemoteFullAccess: boolean;
  onClose: () => void;
  onChangeMode: (next: SessionMode) => void;
  onChangePermission: (next: PermissionMode) => void;
}) {
  useEscapeToClose(open, onClose);
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <button
        type="button"
        aria-label="关闭模式与权限面板"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="会话模式与权限"
        className="safe-pb relative z-10 max-h-[82vh] w-full overflow-hidden rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[var(--border-subtle)]" />
        <div className="hairline-b flex items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[var(--accent-brand)]" />
            <span className="text-[15px] font-bold text-[var(--text-primary)]">模式与权限</span>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[calc(82vh-68px)] space-y-4 overflow-y-auto overscroll-contain px-4 py-3.5">
          <div>
            <div className="mb-2 text-[11.5px] font-semibold text-[var(--text-muted)]">
              协作模式
            </div>
            <div className="grid grid-cols-3 gap-2">
              {MODE_OPTIONS.map((item) => {
                const selected = mode === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => onChangeMode(item.value)}
                    className={`flex flex-col items-start gap-1 rounded-[14px] border p-2.5 text-left transition enabled:active:scale-[0.96] ${
                      selected
                        ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <span
                      className={`text-[13px] font-bold ${
                        selected ? "text-[var(--accent-brand)]" : "text-[var(--text-primary)]"
                      }`}
                    >
                      {item.label}
                    </span>
                    <span className="text-[10.5px] leading-snug text-[var(--text-muted)]">
                      {item.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-[11.5px] font-semibold text-[var(--text-muted)]">
              <span>执行权限</span>
              {!allowRemoteFullAccess ? (
                <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--status-warning-fg)]">
                  <Lock className="h-3 w-3" />
                  <span>Full Access 受桌面保护</span>
                </span>
              ) : null}
            </div>
            <div className="flex flex-col gap-1.5">
              {PERMISSION_OPTIONS.map((item) => {
                const selected = permissionMode === item.value;
                const locked = item.value === "full-access" && !allowRemoteFullAccess;
                return (
                  <button
                    key={item.value}
                    type="button"
                    disabled={locked}
                    onClick={() => onChangePermission(item.value)}
                    className={`flex items-center justify-between gap-2 rounded-[13px] border px-3 py-2.5 text-left transition enabled:active:scale-[0.96] disabled:opacity-45 ${
                      selected
                        ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-[13px] font-semibold ${
                            selected ? "text-[var(--accent-brand)]" : "text-[var(--text-primary)]"
                          }`}
                        >
                          {item.label}
                        </span>
                        {locked ? <Lock className="h-3 w-3 text-[var(--text-muted)]" /> : null}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">{item.desc}</div>
                    </div>
                    {selected ? (
                      <Check className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ModelPickerSheet({
  open,
  models,
  selectedModelId,
  selectedThoughtLevel,
  supportsCustomOrchestrator = false,
  orchestratorSettings = null,
  sessionOrchestratorOverride = null,
  cliModelLabels = [],
  onClose,
  onSelectModel,
  onSelectThoughtLevel,
  onUpdateOrchestratorSettings,
}: {
  open: boolean;
  models: ModelOption[];
  selectedModelId: string;
  selectedThoughtLevel: string;
  supportsCustomOrchestrator?: boolean;
  orchestratorSettings?: OrchestratorSettings | null;
  sessionOrchestratorOverride?: SessionOrchestratorOverride | null;
  cliModelLabels?: CliModelLabel[];
  onClose: () => void;
  onSelectModel: (modelId: string, defaultThoughtLevel?: string | null) => void;
  onSelectThoughtLevel: (level: string) => void;
  onUpdateOrchestratorSettings?: (patch: {
    orchestratorSettings?: Partial<OrchestratorSettings>;
    resetSessionOverride?: boolean;
  }) => void | Promise<void>;
}) {
  const [search, setSearch] = useState("");

  const selectableModels = useMemo(
    () =>
      supportsCustomOrchestrator
        ? buildSelectableModelCatalog(
            models,
            orchestratorSettings,
            sessionOrchestratorOverride,
            cliModelLabels,
          )
        : models,
    [
      supportsCustomOrchestrator,
      models,
      orchestratorSettings,
      sessionOrchestratorOverride,
      cliModelLabels,
    ],
  );

  const activeModel = useMemo(
    () => selectableModels.find((m) => m.id === selectedModelId) ?? selectableModels[0] ?? null,
    [selectableModels, selectedModelId],
  );
  const isCustomOrch = supportsCustomOrchestrator && isCustomOrchestratorModel(activeModel);
  const isCloudOrch = isCloudOrchestratorModel(activeModel);
  const isOrchestratorModel = isCustomOrch || isCloudOrch;
  const thoughtLevels = isOrchestratorModel ? [] : (activeModel?.thoughtLevels ?? []);

  const effectivePair = useMemo(
    () =>
      resolveEffectiveOrchestratorPair({
        models,
        settings: orchestratorSettings,
        sessionOverride: sessionOrchestratorOverride,
        cliLabels: cliModelLabels,
      }),
    [models, orchestratorSettings, sessionOrchestratorOverride, cliModelLabels],
  );

  const orchComboOptions = useMemo(() => {
    const opts: Array<{
      key: string;
      modelId: string;
      thoughtLevel: string | null;
      label: string;
    }> = [];
    for (const m of models) {
      if (isAnyOrchestratorModel(m)) continue;
      const efforts = getSupportedEffortsForModel(m, cliModelLabels);
      if (efforts.length === 0) {
        opts.push({
          key: `${m.id}::`,
          modelId: m.id,
          thoughtLevel: null,
          label: m.name,
        });
      } else {
        for (const eff of efforts) {
          opts.push({
            key: `${m.id}::${eff.value}`,
            modelId: m.id,
            thoughtLevel: eff.value,
            label: `${m.name} (${eff.label})`,
          });
        }
      }
    }
    return opts;
  }, [models, cliModelLabels]);

  const plannerComboKey = effectivePair
    ? `${effectivePair.planner.modelId}::${effectivePair.planner.thoughtLevel ?? ""}`
    : "";
  const executorComboKey = effectivePair
    ? `${effectivePair.executor.modelId}::${effectivePair.executor.thoughtLevel ?? ""}`
    : "";

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return selectableModels;
    return selectableModels.filter(
      (m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q),
    );
  }, [selectableModels, search]);

  useEscapeToClose(open, onClose);
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <button
        type="button"
        aria-label="关闭模型选择面板"
        onClick={onClose}
        className="animate-fade-in absolute inset-0 z-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="选择模型与思考深度"
        className="safe-pb relative z-10 max-h-[82vh] w-full overflow-hidden rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[var(--border-subtle)]" />
        <div className="hairline-b flex items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-[var(--accent-brand)]" />
            <span className="text-[15px] font-bold text-[var(--text-primary)]">模型与思考深度</span>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] transition enabled:active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[calc(82vh-68px)] space-y-3.5 overflow-y-auto overscroll-contain px-4 py-3.5">
          {isCustomOrch && effectivePair ? (
            <div className="space-y-2.5 rounded-[14px] border border-[var(--border-accent)] bg-[var(--bg-subtle)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-bold text-[var(--text-primary)]">
                  Orchestrator 双模型编排
                </span>
                {onUpdateOrchestratorSettings ? (
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateOrchestratorSettings({
                        orchestratorSettings: {
                          plannerModelId: null,
                          plannerThoughtLevel: null,
                          executorModelId: null,
                          executorThoughtLevel: null,
                        },
                        resetSessionOverride: true,
                      })
                    }
                    className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition enabled:active:scale-[0.96]"
                  >
                    恢复默认
                  </button>
                ) : null}
              </div>

              {orchComboOptions.length > 0 ? (
                <div className="space-y-2">
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-semibold text-[var(--text-muted)]">
                      Orchestrator 模型（Planner）
                    </span>
                    <select
                      aria-label="Orchestrator 模型（Planner）"
                      autoComplete="off"
                      value={plannerComboKey}
                      disabled={!onUpdateOrchestratorSettings}
                      onChange={(e) => {
                        const hit = orchComboOptions.find((o) => o.key === e.target.value);
                        if (!hit || !onUpdateOrchestratorSettings) return;
                        void onUpdateOrchestratorSettings({
                          orchestratorSettings: {
                            plannerModelId: hit.modelId,
                            plannerThoughtLevel: hit.thoughtLevel,
                          },
                          resetSessionOverride: true,
                        });
                      }}
                      className="h-10 w-full rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[16px] font-medium text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
                    >
                      {orchComboOptions.map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-[11px] font-semibold text-[var(--text-muted)]">
                      Executor 模型
                    </span>
                    <select
                      aria-label="Executor 模型"
                      autoComplete="off"
                      value={executorComboKey}
                      disabled={!onUpdateOrchestratorSettings}
                      onChange={(e) => {
                        const hit = orchComboOptions.find((o) => o.key === e.target.value);
                        if (!hit || !onUpdateOrchestratorSettings) return;
                        void onUpdateOrchestratorSettings({
                          orchestratorSettings: {
                            executorModelId: hit.modelId,
                            executorThoughtLevel: hit.thoughtLevel,
                          },
                        });
                      }}
                      className="h-10 w-full rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[16px] font-medium text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
                    >
                      {orchComboOptions.map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ) : null}

              <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                {effectivePair.isSingleModelDegenerate
                  ? "Planner 与 Executor 相同，将自动退化为单模型直通。"
                  : `规划阶段仅只读分析（${effectivePair.planner.label}），就绪后切换 Executor（${effectivePair.executor.label}）执行。`}
              </p>
            </div>
          ) : isCloudOrch ? (
            <div className="space-y-2 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2.5 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              <p>
                云端自动编排模型由 Antigravity 服务端自动调度路由与思考深度，无需单独配置思考等级。
              </p>
              {supportsCustomOrchestrator ? (
                <button
                  type="button"
                  onClick={() => onSelectModel(CUSTOM_ORCHESTRATOR_MODEL_ID, null)}
                  className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--accent-brand)] transition enabled:active:scale-[0.96]"
                >
                  切换至可配置双模型 Orchestrator →
                </button>
              ) : null}
            </div>
          ) : thoughtLevels.length > 0 ? (
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--text-muted)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                <span>思考深度</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {thoughtLevels.map((lvl) => {
                  const active = (selectedThoughtLevel || thoughtLevels[0]?.value) === lvl.value;
                  return (
                    <button
                      key={lvl.value}
                      type="button"
                      onClick={() => onSelectThoughtLevel(lvl.value)}
                      className={`rounded-full border px-3 py-1 text-[12px] font-semibold transition enabled:active:scale-[0.96] ${
                        active
                          ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                          : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {lvl.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {selectableModels.length > 5 ? (
            <div className="flex h-10 items-center gap-2 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <input
                type="search"
                aria-label="筛选模型"
                autoComplete="off"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="筛选模型…"
                className="min-w-0 flex-1 rounded-[6px] bg-transparent text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-brand)]"
              />
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            {filteredModels.length === 0 ? (
              <div className="py-6 text-center text-[12px] text-[var(--text-muted)]">
                暂无可选模型
              </div>
            ) : (
              filteredModels.map((m) => {
                const selected = (selectedModelId || activeModel?.id || "") === m.id;
                const itemIsCustomOrch = isCustomOrchestratorModel(m);
                const itemIsCloudOrch = isCloudOrchestratorModel(m);
                const itemIsOrch = isAnyOrchestratorModel(m);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      let nextThought: string | null | undefined;
                      if (itemIsOrch) {
                        nextThought = null;
                      } else if (m.thoughtLevels && m.thoughtLevels.length > 0) {
                        const compatible =
                          Boolean(selectedThoughtLevel) &&
                          m.thoughtLevels.some((lvl) => lvl.value === selectedThoughtLevel);
                        nextThought = compatible ? undefined : (m.thoughtLevels[0]?.value ?? null);
                      }
                      onSelectModel(m.id, nextThought);
                      if (!itemIsCustomOrch) {
                        onClose();
                      }
                    }}
                    className={`flex items-center justify-between gap-2 rounded-[13px] border px-3 py-2.5 text-left transition enabled:active:scale-[0.96] ${
                      selected
                        ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`truncate text-[13px] font-semibold ${
                            selected ? "text-[var(--accent-brand)]" : "text-[var(--text-primary)]"
                          }`}
                        >
                          {m.name}
                        </span>
                        {itemIsCustomOrch ? (
                          <span className="shrink-0 rounded-full bg-[var(--accent-brand-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-brand)]">
                            双模型编排
                          </span>
                        ) : itemIsCloudOrch ? (
                          <span className="shrink-0 rounded-full bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                            云端预设
                          </span>
                        ) : null}
                      </div>
                      {m.description ? (
                        <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                          {m.description}
                        </div>
                      ) : null}
                    </div>
                    {selected ? (
                      <Check className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
