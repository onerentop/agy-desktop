import type { AgentBackendStatus, ExternalAcpSessionEntry } from "@agy-desktop/shared";
import { Check, FolderOpen, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ThemedSelect } from "../../../components/ThemedSelect.tsx";
import { useAppStore } from "../../../stores/appStore.ts";

interface ProviderExternalSessionsSectionProps {
  status: AgentBackendStatus;
}

export function ProviderExternalSessionsSection({ status }: ProviderExternalSessionsSectionProps) {
  const projects = useAppStore((s) => s.projects);
  const listExternalBackendSessions = useAppStore((s) => s.listExternalBackendSessions);
  const importExternalBackendSession = useAppStore((s) => s.importExternalBackendSession);
  const deleteExternalBackendSession = useAppStore((s) => s.deleteExternalBackendSession);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const showToast = useAppStore((s) => s.showToast);

  const [selectedProjectId, setSelectedProjectId] = useState<string>(projects[0]?.id ?? "");
  const [externalSessions, setExternalSessions] = useState<ExternalAcpSessionEntry[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [sessionsLoadedOnce, setSessionsLoadedOnce] = useState(false);

  const prevStatusIdRef = useRef(status.id);
  const externalSessionsReqSeqRef = useRef(0);
  const activeStatusIdRef = useRef(status.id);
  activeStatusIdRef.current = status.id;

  useEffect(() => {
    if (prevStatusIdRef.current !== status.id) {
      prevStatusIdRef.current = status.id;
      setExternalSessions([]);
      setSessionsLoadedOnce(false);
    }
  }, [status.id]);

  // Auto-select first project once projects finish loading asynchronously
  useEffect(() => {
    const firstProject = projects[0];
    if (!selectedProjectId && firstProject) {
      setSelectedProjectId(firstProject.id);
    }
  }, [selectedProjectId, projects]);

  const handleLoadExternalSessions = async () => {
    const reqSeq = ++externalSessionsReqSeqRef.current;
    const requestedBackendId = status.id;
    const project = projects.find((p) => p.id === selectedProjectId);
    setLoadingSessions(true);
    try {
      const res = await listExternalBackendSessions({
        backendId: requestedBackendId,
        cwd: project?.rootPath ?? null,
      });
      if (
        externalSessionsReqSeqRef.current !== reqSeq ||
        activeStatusIdRef.current !== requestedBackendId
      ) {
        return;
      }
      setExternalSessions(res.sessions);
      setSessionsLoadedOnce(true);
    } catch (err) {
      if (
        externalSessionsReqSeqRef.current === reqSeq &&
        activeStatusIdRef.current === requestedBackendId
      ) {
        showToast(err instanceof Error ? err.message : String(err), "error");
      }
    } finally {
      if (externalSessionsReqSeqRef.current === reqSeq) {
        setLoadingSessions(false);
      }
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold text-[var(--text-primary)]">
            外部 ACP 会话管理 (session/list)
          </h4>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            列出该 CLI 在目标工作区的历史会话，一键导入并恢复上下文或清理外部记录。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {projects.length > 0 && (
            <div className="w-44">
              <ThemedSelect
                value={selectedProjectId}
                onChange={setSelectedProjectId}
                options={projects.map((p) => ({ value: p.id, label: p.name }))}
              />
            </div>
          )}
          <button
            type="button"
            disabled={loadingSessions}
            onClick={() => void handleLoadExternalSessions()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>{loadingSessions ? "查询中..." : "列出外部会话"}</span>
          </button>
        </div>
      </div>

      {sessionsLoadedOnce && (
        <div className="max-h-52 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          {externalSessions.length === 0 ? (
            <div className="p-4 text-center text-xs text-[var(--text-muted)]">
              未发现可导入的外部 ACP 会话（或该 Agent 暂不支持 session/list）
            </div>
          ) : (
            externalSessions.map((ext) => {
              const proj = projects.find((p) => p.id === selectedProjectId);
              return (
                <div
                  key={ext.sessionId}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {ext.title || ext.sessionId}
                      </span>
                      {ext.importedSessionId && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10px] text-[var(--status-success)]">
                          <Check className="h-2.5 w-2.5" />
                          <span>已导入</span>
                        </span>
                      )}
                    </div>
                    <div className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                      {ext.sessionId}
                      {ext.updatedAt ? ` · ${ext.updatedAt}` : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await importExternalBackendSession({
                          backendId: status.id,
                          projectId: proj?.id ?? null,
                          cwd: ext.cwd ?? proj?.rootPath ?? null,
                          externalSessionId: ext.sessionId,
                          title: ext.title,
                          openSession: true,
                        });
                        if (res.ok) {
                          showToast(
                            res.alreadyImported ? "已打开之前导入的会话" : "已导入并打开 ACP 会话",
                            "success",
                          );
                          closeSettings();
                        } else {
                          showToast(res.error ?? "导入失败", "error");
                        }
                      }}
                      className="rounded-md bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)]"
                    >
                      {ext.importedSessionId ? "打开" : "导入会话"}
                    </button>
                    {status.nativeSessions?.canDelete !== false && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await deleteExternalBackendSession({
                            backendId: status.id,
                            cwd: ext.cwd ?? proj?.rootPath ?? null,
                            externalSessionId: ext.sessionId,
                          });
                          if (res.ok) {
                            setExternalSessions((prev) =>
                              prev.filter((item) => item.sessionId !== ext.sessionId),
                            );
                            showToast("已删除外部会话", "info");
                          } else {
                            showToast(res.error ?? "删除失败", "error");
                          }
                        }}
                        className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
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
      )}
    </section>
  );
}
