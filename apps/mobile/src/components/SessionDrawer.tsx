import type { Project, Session } from "@agy-desktop/shared";
import { FolderGit2, Plus, RefreshCw, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useMobileStore } from "../stores/mobileStore.ts";
import { formatRelativeTime } from "../utils/format.ts";
import { showToast } from "./ToastHost.tsx";

interface SessionDrawerProps {
  open: boolean;
  onClose: () => void;
  onSelectSession: (sessionId: string) => void;
  onOpenNewSession: () => void;
}

export function SessionDrawer({
  open,
  onClose,
  onSelectSession,
  onOpenNewSession,
}: SessionDrawerProps) {
  const projects = useMobileStore((s) => s.projects);
  const sessions = useMobileStore((s) => s.sessions);
  const activeSessionId = useMobileStore((s) => s.activeSessionId);
  const transcriptRunning = useMobileStore((s) => s.transcript.isRunning);
  const approvals = useMobileStore((s) => s.approvals);
  const hosts = useMobileStore((s) => s.hosts);
  const activeHostId = useMobileStore((s) => s.activeHostId);
  const syncing = useMobileStore((s) => s.syncing);
  const syncAll = useMobileStore((s) => s.syncAll);

  const [query, setQuery] = useState("");
  const activeHost = hosts.find((h) => h.id === activeHostId) ?? null;

  const approvalCountsBySession = useMemo(() => {
    const map = new Map<string, number>();
    const bump = (sid: string) => map.set(sid, (map.get(sid) ?? 0) + 1);
    for (const p of approvals.permissions) bump(p.sessionId);
    for (const a of approvals.asks) bump(a.sessionId);
    for (const pl of approvals.plans) {
      if (pl.status === "pending") bump(pl.sessionId);
    }
    return map;
  }, [approvals]);

  const { groupedSessions, totalCount, visibleCount } = useMemo(() => {
    const projectMap = new Map<string, Project>();
    for (const p of projects) projectMap.set(p.id, p);

    const normalizedQuery = query.trim().toLowerCase();
    const groups = new Map<string, { id: string; title: string; items: Session[] }>();
    let total = 0;
    let visible = 0;

    for (const s of sessions) {
      if (s.archived) continue;
      total += 1;

      const proj = s.projectId ? projectMap.get(s.projectId) : undefined;
      const groupTitle = proj?.name ?? "通用会话";

      if (normalizedQuery) {
        const titleMatch = (s.title || "未命名会话").toLowerCase().includes(normalizedQuery);
        const projectMatch = groupTitle.toLowerCase().includes(normalizedQuery);
        if (!titleMatch && !projectMatch) continue;
      }

      visible += 1;
      const key = s.projectId ?? "__general__";
      const existing = groups.get(key);
      if (existing) {
        existing.items.push(s);
      } else {
        groups.set(key, {
          id: key,
          title: groupTitle,
          items: [s],
        });
      }
    }

    return {
      groupedSessions: Array.from(groups.values()),
      totalCount: total,
      visibleCount: visible,
    };
  }, [projects, sessions, query]);

  return (
    <>
      {open ? (
        <button
          type="button"
          aria-label="关闭会话抽屉"
          onClick={onClose}
          className="animate-fade-in fixed inset-0 z-30 bg-[var(--bg-scrim)] backdrop-blur-[3px] lg:hidden"
        />
      ) : null}

      <aside
        aria-label="项目与会话列表"
        className={`safe-pt safe-pb hairline-r drawer-spring fixed inset-y-0 left-0 z-40 flex w-[min(84vw,308px)] flex-col bg-[var(--bg-sidebar)] shadow-[var(--shadow-float)] lg:static lg:z-auto lg:w-[276px] lg:shrink-0 lg:translate-x-0 lg:shadow-none ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between gap-2 px-3.5 pb-2.5 pt-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--accent-brand)] text-[13px] font-bold text-white shadow-[var(--shadow-cta)]">
              A
            </span>
            <div className="min-w-0">
              <div className="truncate text-[14.5px] font-bold leading-tight tracking-[-0.015em] text-[var(--text-primary)]">
                AGY Remote
              </div>
              <div className="truncate text-[11px] leading-tight text-[var(--text-muted)]">
                {activeHost?.name ?? "未绑定主机"}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => {
                void syncAll().then(() => {
                  const err = useMobileStore.getState().connectionError;
                  if (err) {
                    showToast(err, "error");
                  } else {
                    showToast("会话列表已刷新", "success");
                  }
                });
              }}
              disabled={syncing}
              aria-label="刷新会话列表"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-45"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="收起抽屉"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="px-3 pb-2.5">
          <div className="flex h-9 items-center gap-2 rounded-[11px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 transition-colors focus-within:border-[var(--accent-brand)] focus-within:bg-[var(--bg-surface)]">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`搜索 ${totalCount > 0 ? `${totalCount} 个` : ""}会话…`}
              aria-label="搜索会话"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="清空搜索"
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--bg-active)] text-[var(--text-secondary)] active:opacity-75"
              >
                <X className="h-3 w-3" />
              </button>
            ) : null}
          </div>
        </div>

        <div className="no-scrollbar flex-1 overflow-y-auto px-2.5 pb-3 pt-1">
          {groupedSessions.length === 0 ? (
            <div className="px-3 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
              {query.trim()
                ? `未找到包含「${query.trim()}」的会话`
                : "暂无远程会话，点击下方按钮创建新任务。"}
            </div>
          ) : (
            <div className="space-y-4">
              {query.trim() ? (
                <div className="px-2 text-[11px] text-[var(--text-muted)]">
                  匹配 {visibleCount} / {totalCount} 个会话
                </div>
              ) : null}

              {groupedSessions.map((group) => (
                <div key={group.id}>
                  <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] font-semibold tracking-[0.02em] text-[var(--text-muted)]">
                    <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                      <FolderGit2 className="h-3 w-3 shrink-0 text-[var(--accent-brand)]" />
                      <span className="truncate">{group.title}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[10.5px]">{group.items.length}</span>
                  </div>

                  <div className="space-y-1">
                    {group.items.map((sess) => {
                      const isActive = sess.id === activeSessionId;
                      const pendingCount = approvalCountsBySession.get(sess.id) ?? 0;
                      const isRunning =
                        (isActive && transcriptRunning) || sess.workerStatus === "running";

                      return (
                        <button
                          key={sess.id}
                          type="button"
                          onClick={() => {
                            onSelectSession(sess.id);
                            onClose();
                          }}
                          className={`relative flex w-full flex-col items-stretch gap-0.5 rounded-[12px] py-2 pl-3 pr-2.5 text-left transition-colors ${
                            isActive
                              ? "bg-[var(--accent-brand-soft)]"
                              : "bg-transparent hover:bg-[var(--bg-hover)] active:bg-[var(--bg-active)]"
                          }`}
                        >
                          {isActive ? (
                            <span
                              aria-hidden="true"
                              className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-[var(--accent-brand)]"
                            />
                          ) : null}

                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              {isRunning ? (
                                <span
                                  title="运行中"
                                  aria-hidden="true"
                                  className="animate-agy-breathe h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-running)]"
                                />
                              ) : null}
                              <span
                                className={`truncate text-[13.5px] leading-snug ${
                                  isActive
                                    ? "font-bold text-[var(--accent-brand-text)]"
                                    : "font-medium text-[var(--text-primary)]"
                                }`}
                              >
                                {sess.title || "未命名会话"}
                              </span>
                            </div>

                            {pendingCount > 0 ? (
                              <span className="flex h-[17px] min-w-[17px] shrink-0 items-center justify-center rounded-full bg-[var(--accent-brand)] px-1 text-[10px] font-bold leading-none text-white">
                                {pendingCount > 99 ? "99+" : pendingCount}
                              </span>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-1.5 text-[11px] leading-tight text-[var(--text-muted)]">
                            <span className="uppercase">{sess.mode}</span>
                            <span className="opacity-45">·</span>
                            <span className="truncate">{sess.permissionMode}</span>
                            <span className="opacity-45">·</span>
                            <span className="shrink-0">{formatRelativeTime(sess.updatedAt)}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="hairline-t space-y-2 px-3 py-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenNewSession();
            }}
            className="btn-cobalt inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-[12px] text-[13px] font-semibold transition active:scale-[0.985]"
          >
            <Plus className="h-4 w-4 stroke-[2.3]" />
            <span>新建会话</span>
          </button>

          {activeHost?.baseUrl ? (
            <div className="truncate text-center font-mono text-[10.5px] text-[var(--text-muted)]">
              {activeHost.baseUrl}
            </div>
          ) : null}
        </div>
      </aside>
    </>
  );
}
