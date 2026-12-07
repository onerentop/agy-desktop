import {
  type CreateMentalModelInput,
  type DeleteMentalModelInput,
  getRecommendedMentalModelTemplates,
  type LongTermMemoryMentalModel,
  type MentalModelRefreshMode,
  type MentalModelTrigger,
} from "@agy-desktop/shared";
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { showToast } from "../../components/ToastHost.tsx";

export interface MentalModelDraftSeed {
  id: number;
  name: string;
  sourceQuery: string;
}

interface MobileMentalModelsSectionProps {
  bankId: string;
  scope: "bot" | "project";
  entityId: string;
  allowRemoteFullAccess: boolean;
  models: LongTermMemoryMentalModel[];
  loading: boolean;
  draftSeed: MentalModelDraftSeed | null;
  onReload: () => Promise<void> | void;
  onModelDeleted: (modelId: string) => void;
  onCreate: (input: CreateMentalModelInput) => Promise<{
    ok: boolean;
    mentalModelId?: string | null;
    operationId?: string | null;
    error?: string;
  }>;
  onDelete: (input: DeleteMentalModelInput) => Promise<{ ok: boolean; error?: string }>;
  onRefresh: (input: {
    bankId: string;
    mentalModelId: string;
  }) => Promise<{ ok: boolean; operationId?: string | null; error?: string }>;
}

function formatTriggerLabel(trigger?: MentalModelTrigger | null): string | null {
  if (!trigger) return null;
  const parts: string[] = [];
  if (trigger.mode === "delta") parts.push("增量");
  else if (trigger.mode === "full") parts.push("全量");
  if (trigger.refreshCron) parts.push(`定时 ${trigger.refreshCron}`);
  else if (trigger.refreshAfterConsolidation) parts.push("巩固后自动刷新");
  else parts.push("手动");
  return parts.join(" · ");
}

export function MobileMentalModelsSection({
  bankId,
  scope,
  entityId,
  allowRemoteFullAccess,
  models,
  loading,
  draftSeed,
  onReload,
  onModelDeleted,
  onCreate,
  onDelete,
  onRefresh,
}: MobileMentalModelsSectionProps) {
  const [expandedModelIds, setExpandedModelIds] = useState<Record<string, boolean>>({});
  const [refreshingModelId, setRefreshingModelId] = useState<string | null>(null);
  const [addingModel, setAddingModel] = useState(false);
  const [newModelName, setNewModelName] = useState("");
  const [newModelQuery, setNewModelQuery] = useState("");
  const [newModelPolicy, setNewModelPolicy] = useState<"consolidation" | "daily" | "manual">(
    "consolidation",
  );
  const [newModelMode, setNewModelMode] = useState<MentalModelRefreshMode>("delta");
  const [savingModel, setSavingModel] = useState(false);
  const [initializingPresets, setInitializingPresets] = useState(false);
  const [confirmDeleteModelId, setConfirmDeleteModelId] = useState<string | null>(null);
  const [deletingModelId, setDeletingModelId] = useState<string | null>(null);

  const prevBankIdRef = useRef(bankId);

  useEffect(() => {
    if (prevBankIdRef.current === bankId) return;
    prevBankIdRef.current = bankId;
    setExpandedModelIds({});
    setAddingModel(false);
    setConfirmDeleteModelId(null);
  }, [bankId]);

  useEffect(() => {
    if (!draftSeed) return;
    setNewModelName(draftSeed.name);
    setNewModelQuery(draftSeed.sourceQuery);
    setAddingModel(true);
  }, [draftSeed]);

  const handleRefreshModel = async (modelId: string) => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    setRefreshingModelId(modelId);
    try {
      const res = await onRefresh({ bankId, mentalModelId: modelId });
      if (res.ok) {
        showToast("已触发远端心智模型异步刷新", "success");
      } else {
        showToast(res.error || "刷新失败", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setRefreshingModelId(null);
    }
  };

  const handleCreateMentalModel = async () => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    const name = newModelName.trim();
    const sourceQuery = newModelQuery.trim();
    if (!name || !sourceQuery) {
      showToast("请填写模型名称和综合查询指令", "warn");
      return;
    }
    setSavingModel(true);
    try {
      const trigger: MentalModelTrigger = {
        mode: newModelMode,
        refreshAfterConsolidation: newModelPolicy === "consolidation",
        refreshCron: newModelPolicy === "daily" ? "0 3 * * *" : null,
        excludeMentalModels: true,
      };
      const res = await onCreate({
        bankId,
        name,
        sourceQuery,
        tags: [`scope:${scope}`, "source:mobile_ui", `${scope}:${entityId}`],
        trigger,
      });
      if (res.ok) {
        setNewModelName("");
        setNewModelQuery("");
        setAddingModel(false);
        showToast("已创建心智模型，后台正在生成正文", "success");
        void onReload();
      } else {
        showToast(res.error || "创建心智模型失败", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingModel(false);
    }
  };

  const handleInitPresetModels = async () => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    const presets = getRecommendedMentalModelTemplates(scope, "zh-CN");
    const existingNames = new Set(models.map((m) => m.name.trim().toLowerCase()));
    const toCreate = presets.filter((p) => !existingNames.has(p.name.trim().toLowerCase()));
    if (toCreate.length === 0) {
      showToast("推荐心智模型已全部存在", "warn");
      return;
    }
    setInitializingPresets(true);
    try {
      let created = 0;
      let firstError: string | null = null;
      for (const preset of toCreate) {
        const res = await onCreate({
          bankId,
          name: preset.name,
          sourceQuery: preset.sourceQuery,
          tags: [`scope:${scope}`, "source:preset", `${scope}:${entityId}`],
          trigger: preset.trigger,
        });
        if (res.ok) {
          created += 1;
        } else if (!firstError) {
          firstError = res.error ?? null;
        }
      }
      if (created > 0) {
        showToast(`已创建 ${created} 份推荐心智模型，后台正在生成正文`, "success");
        void onReload();
      } else {
        showToast(firstError || "初始化推荐心智模型失败", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setInitializingPresets(false);
    }
  };

  const handleDeleteMentalModel = async (modelId: string) => {
    if (!allowRemoteFullAccess) {
      showToast("当前为只读模式，请在桌面端开启远程完整控制权限", "warn");
      return;
    }
    setDeletingModelId(modelId);
    try {
      const res = await onDelete({ bankId, mentalModelId: modelId });
      if (res.ok) {
        onModelDeleted(modelId);
        setConfirmDeleteModelId((prev) => (prev === modelId ? null : prev));
        showToast("已删除心智模型", "success");
      } else {
        showToast(res.error || "删除心智模型失败", "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setDeletingModelId(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={loading}
          onClick={() => void onReload()}
          aria-label="刷新心智模型列表"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[12px] font-medium text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>刷新列表</span>
        </button>
        <button
          type="button"
          onClick={() => setAddingModel((v) => !v)}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors enabled:active:scale-[0.96]"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>新建心智模型</span>
        </button>
      </div>

      {addingModel ? (
        <div className="space-y-2.5 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
          <div className="space-y-1">
            <label
              htmlFor="mobile-mm-name"
              className="block text-[11.5px] font-medium text-[var(--text-secondary)]"
            >
              模型名称
            </label>
            <input
              id="mobile-mm-name"
              type="text"
              value={newModelName}
              onChange={(e) => setNewModelName(e.target.value)}
              placeholder="例如：项目架构与工程红线 / 用户画像"
              className="w-full rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] text-[var(--text-primary)]"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="mobile-mm-query"
              className="block text-[11.5px] font-medium text-[var(--text-secondary)]"
            >
              综合查询指令（Source Query）
            </label>
            <textarea
              id="mobile-mm-query"
              rows={3}
              value={newModelQuery}
              onChange={(e) => setNewModelQuery(e.target.value)}
              placeholder="描述希望 Hindsight 持续归纳的问题与输出要求…"
              className="w-full rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] text-[var(--text-primary)]"
            />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="mobile-mm-policy"
                className="block text-[11.5px] font-medium text-[var(--text-secondary)]"
              >
                自动刷新策略
              </label>
              <select
                id="mobile-mm-policy"
                value={newModelPolicy}
                onChange={(e) =>
                  setNewModelPolicy(e.target.value as "consolidation" | "daily" | "manual")
                }
                className="w-full rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] text-[var(--text-primary)]"
              >
                <option value="consolidation">记忆巩固后自动刷新（推荐）</option>
                <option value="daily">每日定时刷新（有变更时运行）</option>
                <option value="manual">仅手动刷新</option>
              </select>
            </div>
            <div className="space-y-1">
              <label
                htmlFor="mobile-mm-mode"
                className="block text-[11.5px] font-medium text-[var(--text-secondary)]"
              >
                更新方式
              </label>
              <select
                id="mobile-mm-mode"
                value={newModelMode}
                onChange={(e) => setNewModelMode(e.target.value as MentalModelRefreshMode)}
                className="w-full rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[16px] text-[var(--text-primary)]"
              >
                <option value="delta">增量修补 (Delta)</option>
                <option value="full">全量重写 (Full)</option>
              </select>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setAddingModel(false)}
              className="min-h-[40px] rounded-[10px] px-3 text-[13px] text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingModel || !newModelName.trim() || !newModelQuery.trim()}
              onClick={() => void handleCreateMentalModel()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[10px] bg-[var(--accent-brand)] px-3.5 text-[13px] font-semibold text-[var(--text-on-accent)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
            >
              {savingModel ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              <span>创建并生成</span>
            </button>
          </div>
        </div>
      ) : null}

      {loading && models.length === 0 ? (
        <div className="flex items-center justify-center gap-2 py-10 text-[12.5px] text-[var(--text-muted)]">
          <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-brand)]" />
          <span>正在加载心智模型…</span>
        </div>
      ) : models.length === 0 ? (
        <div className="flex flex-col items-center gap-2.5 rounded-[14px] border border-dashed border-[var(--border-subtle)] px-4 py-7 text-center">
          <div className="text-[13px] font-medium text-[var(--text-primary)]">
            当前 Bank 尚未生成心智模型（Mental Models）
          </div>
          <p className="max-w-xs text-[12px] leading-relaxed text-[var(--text-muted)]">
            Hindsight 不会自动新建心智模型；定义主题查询后，远端会自动生成正文并持续刷新。
          </p>
          <button
            type="button"
            disabled={initializingPresets}
            onClick={() => void handleInitPresetModels()}
            className="mt-1 inline-flex min-h-[40px] items-center gap-1.5 rounded-[11px] bg-[var(--accent-brand)] px-4 text-[13px] font-semibold text-[var(--text-on-accent)] transition-colors enabled:active:scale-[0.96] disabled:opacity-50"
          >
            {initializingPresets ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            <span>{initializingPresets ? "正在创建推荐模型…" : "一键生成推荐心智模型"}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {models.map((mm) => {
            const expanded = Boolean(expandedModelIds[mm.id]);
            const refreshing = refreshingModelId === mm.id;
            const confirmingDelete = confirmDeleteModelId === mm.id;
            const deleting = deletingModelId === mm.id;
            const triggerLabel = formatTriggerLabel(mm.trigger);
            return (
              <div
                key={mm.id}
                className="rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedModelIds((prev) => ({
                        ...prev,
                        [mm.id]: !prev[mm.id],
                      }))
                    }
                    className="flex min-h-[40px] min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    {expanded ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                        {mm.name}
                      </div>
                      <div className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                        {mm.content.length.toLocaleString()} 字
                        {triggerLabel ? ` · ${triggerLabel}` : ""}
                        {mm.updatedAt ? ` · ${mm.updatedAt.slice(0, 10)}` : ""}
                      </div>
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={refreshing}
                      onClick={() => void handleRefreshModel(mm.id)}
                      aria-label={`刷新 ${mm.name}`}
                      className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
                    >
                      {refreshing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                      )}
                      <span>刷新</span>
                    </button>
                    {confirmingDelete ? (
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => void handleDeleteMentalModel(mm.id)}
                        className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-[9px] border border-[var(--status-danger-border)] bg-[var(--status-danger-soft)] px-2.5 text-[11.5px] font-medium text-[var(--status-danger-fg)] transition-colors enabled:active:scale-[0.96] disabled:opacity-45"
                      >
                        {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                        <span>确认删除</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteModelId(mm.id)}
                        aria-label={`删除 ${mm.name}`}
                        className="inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] transition-colors enabled:active:scale-[0.96]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {expanded ? (
                  <div className="mt-2.5 max-h-[42dvh] overflow-y-auto whitespace-pre-wrap break-words rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-[12.5px] leading-relaxed text-[var(--text-primary)]">
                    {mm.content || "Hindsight 后台正在异步生成正文，请稍后刷新查看…"}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
