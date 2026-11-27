import type { Project, RemoteHost, Session } from "@agy-desktop/shared";
import { GitBranch, Server, Shield, Sparkles } from "lucide-react";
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

  const top = Math.min(Math.max(54, anchorRect.top), window.innerHeight - 170);
  const left = Math.min(anchorRect.right + 10, window.innerWidth - 286);

  return (
    <div
      style={{ top, left }}
      className="pointer-events-none fixed z-50 w-68 rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-3 text-xs shadow-[var(--ds-shadow-popover)] backdrop-blur-md"
    >
      <div className="line-clamp-2 font-medium text-[var(--text-primary)]">{session.title}</div>

      <div className="mt-2 flex flex-wrap gap-1.5 text-[10.5px]">
        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-secondary)]">
          <Sparkles className="h-3 w-3" />
          {session.mode}
        </span>
        <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-secondary)]">
          <Shield className="h-3 w-3" />
          {session.permissionMode}
        </span>
        {session.worktreeBranch && (
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[var(--text-secondary)]">
            <GitBranch className="h-3 w-3" />
            {session.worktreeBranch}
          </span>
        )}
        {remoteHost && (
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--status-running)]/40 bg-[var(--status-running)]/10 px-1.5 py-0.5 text-[var(--status-running)]">
            <Server className="h-3 w-3" />
            {t("sshBadgePrefix")} · {remoteHost.name}
          </span>
        )}
      </div>

      {project && (
        <div className="mt-2 truncate font-mono text-[10.5px] text-[var(--text-muted)]">
          {project.remotePath ? `${project.name} (${project.remotePath})` : project.rootPath}
        </div>
      )}

      <div className="mt-2 flex items-center justify-between border-t border-[var(--border-subtle)] pt-1.5 text-[10.5px] text-[var(--text-muted)]">
        <span>
          {t("hoverCardUpdated")}: {new Date(session.updatedAt).toLocaleString()}
        </span>
      </div>
    </div>
  );
}
