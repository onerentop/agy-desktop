import {
  DEFAULT_LONG_TERM_MEMORY_CONFIG,
  type Project,
  resolveProjectBankId,
} from "@agy-desktop/shared";
import { CloudUpload } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";
import { HindsightBankWorkbench } from "./HindsightBankWorkbench.tsx";

interface ProjectHindsightPanelProps {
  project: Project;
  pinnedLocalContents?: ReadonlySet<string>;
  onPinToLocal?: (input: { text: string; titleHint?: string }) => Promise<void> | void;
}

export function ProjectHindsightPanel({
  project,
  pinnedLocalContents,
  onPinToLocal,
}: ProjectHindsightPanelProps) {
  const { t } = useTranslation();
  const ltmConfig = useAppStore((s) => s.config.longTermMemory);
  const updateProject = useAppStore((s) => s.updateProject);
  const openSettings = useAppStore((s) => s.openSettings);
  const openMemoryModal = useAppStore((s) => s.openMemoryModal);
  const showToast = useAppStore((s) => s.showToast);

  const cfg = ltmConfig ?? DEFAULT_LONG_TERM_MEMORY_CONFIG;
  const globalReady = cfg.enabled && cfg.provider === "hindsight" && cfg.baseUrl.trim().length > 0;
  const effectiveBankId = resolveProjectBankId(project, cfg.bankPrefix || "agy");

  const [bankDraft, setBankDraft] = useState(project.longTermMemoryBankId ?? "");
  const [syncingLocal, setSyncingLocal] = useState(false);

  useEffect(() => {
    setBankDraft(project.longTermMemoryBankId ?? "");
  }, [project.longTermMemoryBankId]);

  const handleSaveBankId = async () => {
    const trimmed = bankDraft.trim();
    await updateProject({
      id: project.id,
      longTermMemoryBankId: trimmed || null,
    });
    showToast(t("ltmSavedToast"), "success");
  };

  const handleSyncLocal = async () => {
    setSyncingLocal(true);
    try {
      const res = await window.agyDesktop.longTermMemory.syncProjectMemories(project.id);
      if (res.ok) {
        showToast(t("ltmSyncLocalDone", { count: res.syncedCount, bank: res.bankId }), "success");
      } else {
        showToast(res.error || t("ltmSyncFailed"), "error");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSyncingLocal(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {/* L2 Project Switch Card */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={Boolean(project.longTermMemoryEnabled)}
              onChange={(e) =>
                void updateProject({
                  id: project.id,
                  longTermMemoryEnabled: e.target.checked,
                })
              }
              className="h-4 w-4 rounded accent-[var(--status-accent)]"
            />
            <span>{t("ltmProjectEnableLabel")}</span>
          </label>
          <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
            Bank: {effectiveBankId}
          </span>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={bankDraft}
            onChange={(e) => setBankDraft(e.target.value)}
            placeholder={t("ltmProjectBankPlaceholder", { fallback: effectiveBankId })}
            aria-label={t("ltmProjectBankPlaceholder", { fallback: effectiveBankId })}
            className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
          />
          <button
            type="button"
            onClick={() => void handleSaveBankId()}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
          >
            {t("save")}
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={Boolean(project.shareBotMemory)}
              onChange={(e) =>
                void updateProject({
                  id: project.id,
                  shareBotMemory: e.target.checked,
                })
              }
              className="h-3.5 w-3.5 rounded accent-[var(--status-accent)]"
            />
            <span>{t("ltmProjectShareBotLabel")}</span>
          </label>

          {globalReady && (
            <button
              type="button"
              disabled={syncingLocal}
              onClick={() => void handleSyncLocal()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <CloudUpload className="h-3.5 w-3.5" />
              <span>{t("ltmSyncLocalBtn")}</span>
            </button>
          )}
        </div>
      </div>

      <HindsightBankWorkbench
        key={effectiveBankId}
        bankId={effectiveBankId}
        globalReady={globalReady}
        scope="project"
        scopeTag={`project:${project.id}`}
        pinnedLocalContents={pinnedLocalContents}
        onPinToLocal={onPinToLocal}
        onOpenSettings={() => {
          openMemoryModal(null);
          openSettings("long-term-memory");
        }}
      />
    </div>
  );
}
