import type { Project, RemoteHost, Session } from "@agy-desktop/shared";
import { Clock, FolderGit2, GitBranch, Server, Shield, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

export function SessionHoverCard({
  session,
  project,
  remoteHost,
  anchorRect,
}: {
  session: Session;
  project: Project | null;
  remoteHost: RemoteHost | null;
  anchorRect: DOMRect;
}) {
  const { t } = useTranslation();

  const top = Math.min(Math.max(54, anchorRect.top), window.innerHeight - 196);
  const left = Math.min(anchorRect.right + 10, window.innerWidth - 300);

  return (
    <div
      style={{ top, left }}
      className="pointer-events-none fixed z-50 w-72 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-3 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="line-clamp-2 text-[12.5px] font-semibold leading-snug text-[var(--text-primary)]">
          {session.title}
        </div>
        <span className="shrink-0 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
          #{session.id.slice(0, 6)}
        </span>
      </div>

      <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10.5px]">
        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-secondary)]">
          <Sparkles className="h-3 w-3 opacity-75" />
          <span>{session.mode}</span>
        </span>
        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-secondary)]">
          <Shield className="h-3 w-3 opacity-75" />
          <span>{session.permissionMode}</span>
        </span>
        {session.worktreeBranch && (
          <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[var(--text-secondary)]">
            <GitBranch className="h-3 w-3 shrink-0 opacity-75" />
            <span className="truncate">{session.worktreeBranch}</span>
          </span>
        )}
        {remoteHost && (
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--status-running)]/35 bg-[var(--status-running)]/10 px-1.5 py-0.5 text-[var(--status-running)]">
            <Server className="h-3 w-3 shrink-0" />
            <span className="truncate">
              {t("sshBadgePrefix")} · {remoteHost.name}
            </span>
          </span>
        )}
      </div>

      {project && (
        <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--bg-surface)]/70 px-2 py-1.5">
          <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <div className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-[var(--text-secondary)]">
            {project.remotePath ? `${project.name} (${project.remotePath})` : project.rootPath}
          </div>
        </div>
      )}

      <div className="mt-2.5 flex items-center gap-1.5 border-t border-[var(--border-subtle)]/70 pt-2 text-[10.5px] text-[var(--text-muted)]">
        <Clock className="h-3 w-3 shrink-0 opacity-75" />
        <span className="truncate">
          {t("hoverCardUpdated")}: {new Date(session.updatedAt).toLocaleString()}
        </span>
      </div>
    </div>
  );
}
