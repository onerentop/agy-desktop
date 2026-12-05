import { ArrowLeft, Bot, Puzzle, RefreshCw, Server, Wrench } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { type ExtensionsTab, useAppStore } from "../../stores/appStore.ts";
import { SubagentsSection } from "../settings/index.ts";
import { McpTab } from "./components/McpTab.tsx";
import { PluginsTab } from "./components/PluginsTab.tsx";
import { SkillsTab } from "./components/SkillsTab.tsx";

function SubagentsTab() {
  return <SubagentsSection compact />;
}

export function ExtensionsCenter() {
  const { t } = useTranslation();
  const extensionsTab = useAppStore((s) => s.extensionsTab);
  const setExtensionsTab = useAppStore((s) => s.setExtensionsTab);
  const closeExtensions = useAppStore((s) => s.closeExtensions);
  const refreshExtensions = useAppStore((s) => s.refreshExtensions);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const allProjects = useAppStore((s) => s.allProjects);

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;
  const activeProject = activeSession?.projectId
    ? (allProjects.find((p) => p.id === activeSession.projectId) ?? null)
    : null;

  useEffect(() => {
    void refreshExtensions();
  }, [refreshExtensions]);

  const tabs: Array<{ id: ExtensionsTab; labelKey: string; icon: typeof Server }> = [
    { id: "mcp", labelKey: "extTabMcp", icon: Server },
    { id: "skills", labelKey: "extTabSkills", icon: Wrench },
    { id: "subagents", labelKey: "extTabSubagents", icon: Bot },
    { id: "plugins", labelKey: "extTabPlugins", icon: Puzzle },
  ];

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-6 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={closeExtensions}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t("backToChat")}</span>
          </button>
          <h1 className="text-sm font-semibold text-[var(--text-primary)]">{t("extensions")}</h1>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-1">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = extensionsTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setExtensionsTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    isActive
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{t(tab.labelKey)}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => void refreshExtensions()}
            title={t("refresh")}
            aria-label={t("refresh")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto w-full max-w-[980px]">
          {extensionsTab === "mcp" && <McpTab activeProjectId={activeProject?.id ?? null} />}
          {extensionsTab === "skills" && (
            <SkillsTab activeProjectPath={activeProject?.rootPath ?? null} />
          )}
          {extensionsTab === "subagents" && <SubagentsTab />}
          {extensionsTab === "plugins" && <PluginsTab />}
        </div>
      </div>
    </div>
  );
}
