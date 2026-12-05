import type { AgentBackendStatus, resolveBackendModelCatalog } from "@agy-desktop/shared";
import { Eye, EyeOff, Plus, RefreshCw, Search, Star, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useAppStore } from "../../../stores/appStore.ts";
import { buildBackendBaseConfig } from "./providerInstanceUtils.ts";

type CatalogModel = ReturnType<typeof resolveBackendModelCatalog>[number];

interface ProviderModelsSectionProps {
  status: AgentBackendStatus;
  labelDraft: string;
  allModels: CatalogModel[];
}

export function ProviderModelsSection({
  status,
  labelDraft,
  allModels,
}: ProviderModelsSectionProps) {
  const saveBackend = useAppStore((s) => s.saveBackend);
  const refreshBackendModels = useAppStore((s) => s.refreshBackendModels);
  const toggleFavoriteBackendModel = useAppStore((s) => s.toggleFavoriteBackendModel);
  const toggleHiddenBackendModel = useAppStore((s) => s.toggleHiddenBackendModel);
  const showToast = useAppStore((s) => s.showToast);

  const [modelSearch, setModelSearch] = useState("");
  const [customModelDraft, setCustomModelDraft] = useState("");
  const [syncingModels, setSyncingModels] = useState(false);

  const favoriteSet = useMemo(() => new Set(status.favoriteModels ?? []), [status.favoriteModels]);
  const hiddenSet = useMemo(() => new Set(status.hiddenModels ?? []), [status.hiddenModels]);
  const customSet = useMemo(() => new Set(status.customModels ?? []), [status.customModels]);

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return allModels;
    return allModels.filter(
      (m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q),
    );
  }, [allModels, modelSearch]);

  const handleAddCustomModel = async () => {
    const nextModel = customModelDraft.trim();
    if (!nextModel) return;
    const prevCustom = status.customModels ?? [];
    if (prevCustom.includes(nextModel)) {
      setCustomModelDraft("");
      return;
    }
    await saveBackend({
      ...buildBackendBaseConfig(status, labelDraft),
      customModels: [...prevCustom, nextModel],
    });
    setCustomModelDraft("");
    showToast(`已添加自定义模型 ${nextModel}`, "success");
  };

  const handleRemoveCustomModel = async (modelId: string) => {
    const nextCustom = (status.customModels ?? []).filter((m) => m !== modelId);
    await saveBackend({
      ...buildBackendBaseConfig(status, labelDraft),
      customModels: nextCustom,
    });
  };

  return (
    <section className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold text-[var(--text-primary)]">
            模型目录与偏好 ({allModels.length})
          </h4>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            可收藏置顶常用模型、隐藏不需要的模型或添加自定义模型 ID。
          </p>
        </div>
        <button
          type="button"
          disabled={!status.available || syncingModels}
          onClick={() => {
            setSyncingModels(true);
            void refreshBackendModels(status.id)
              .then((res) => {
                if (res.ok) {
                  showToast(`已同步 ${res.count} 个模型`, "success");
                } else {
                  showToast(res.error ?? "同步模型失败", "error");
                }
              })
              .finally(() => setSyncingModels(false));
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
        >
          <RefreshCw className={`h-3 w-3 ${syncingModels ? "animate-spin" : ""}`} />
          <span>{syncingModels ? "同步中..." : "同步实时模型"}</span>
        </button>
      </div>

      <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
        <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        <input
          type="text"
          value={modelSearch}
          onChange={(e) => setModelSearch(e.target.value)}
          placeholder="筛选模型名称或 ID..."
          className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
        />
      </div>

      <div className="max-h-60 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        {filteredModels.length === 0 ? (
          <div className="p-4 text-center text-xs text-[var(--text-muted)]">
            暂无模型，点击「同步实时模型」或下方添加自定义模型
          </div>
        ) : (
          filteredModels.map((m) => {
            const isFav = favoriteSet.has(m.id);
            const isHidden = hiddenSet.has(m.id);
            const isCustom = customSet.has(m.id);
            return (
              <div key={m.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`truncate font-medium ${
                        isHidden
                          ? "text-[var(--text-muted)] line-through"
                          : "text-[var(--text-primary)]"
                      }`}
                    >
                      {m.name}
                    </span>
                    {m.thoughtLevels.length > 0 && (
                      <span className="rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                        推理 {m.thoughtLevels.length} 档
                      </span>
                    )}
                    {isCustom && (
                      <span className="rounded bg-[var(--accent-neutral)]/15 px-1.5 py-0.5 text-[10px] text-[var(--accent-neutral)]">
                        自定义
                      </span>
                    )}
                  </div>
                  <div className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                    {m.id}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    title={isFav ? "取消收藏" : "收藏置顶"}
                    onClick={() => void toggleFavoriteBackendModel(status.id, m.id)}
                    className={`rounded-md p-1 transition-colors hover:bg-[var(--bg-hover)] ${
                      isFav ? "text-[var(--status-warning)]" : "text-[var(--text-muted)]"
                    }`}
                  >
                    <Star className={`h-3.5 w-3.5 ${isFav ? "fill-current" : ""}`} />
                  </button>
                  <button
                    type="button"
                    title={isHidden ? "在选择器中显示" : "在选择器中隐藏"}
                    onClick={() => void toggleHiddenBackendModel(status.id, m.id)}
                    className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    {isHidden ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                  {isCustom && (
                    <button
                      type="button"
                      title="移除自定义模型"
                      onClick={() => void handleRemoveCustomModel(m.id)}
                      className="rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="flex items-center gap-2">
        <input
          type="text"
          value={customModelDraft}
          onChange={(e) => setCustomModelDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void handleAddCustomModel();
            }
          }}
          placeholder="添加自定义模型 ID（例如：claude-opus-4-6）"
          className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
        />
        <button
          type="button"
          disabled={!customModelDraft.trim()}
          onClick={() => void handleAddCustomModel()}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>添加模型</span>
        </button>
      </div>
    </section>
  );
}
