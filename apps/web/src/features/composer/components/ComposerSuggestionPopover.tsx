import { Folder, MessageSquare } from "lucide-react";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import type { AtMatchItem, SlashMatchItem } from "../composerUtils.ts";

export interface ComposerSuggestionPopoverProps {
  slashMatches: SlashMatchItem[];
  activeSlashIndex: number;
  onHoverSlashIndex: (index: number) => void;
  onSelectSlashMatch: (cmd: SlashMatchItem) => void;
  atMatches: AtMatchItem[];
  activeFileIndex: number;
  onHoverFileIndex: (index: number) => void;
  onSelectAtMatch: (entry: AtMatchItem) => void;
}

export const ComposerSuggestionPopover = memo(function ComposerSuggestionPopover({
  slashMatches,
  activeSlashIndex,
  onHoverSlashIndex,
  onSelectSlashMatch,
  atMatches,
  activeFileIndex,
  onHoverFileIndex,
  onSelectAtMatch,
}: ComposerSuggestionPopoverProps) {
  const { t } = useTranslation();

  return (
    <>
      {/* Slash Command & Skills Popover */}
      {slashMatches.length > 0 && (
        <div className="absolute bottom-full left-0 z-30 mb-2 max-h-72 w-80 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md">
          {(["commands", "skills"] as const).map((groupKey) => {
            const items = slashMatches
              .map((cmd, idx) => ({ cmd, idx }))
              .filter((entry) => entry.cmd.group === groupKey);
            if (items.length === 0) return null;
            return (
              <div key={groupKey} className="mb-1 last:mb-0">
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {groupKey === "commands" ? t("paletteCommands") : t("skillSlashGroup")}
                </div>
                {items.map(({ cmd, idx }) => (
                  <button
                    key={cmd.name}
                    type="button"
                    onMouseEnter={() => onHoverSlashIndex(idx)}
                    onClick={() => onSelectSlashMatch(cmd)}
                    className={`flex w-full flex-col items-start rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                      idx === activeSlashIndex
                        ? "bg-[var(--bg-active)]"
                        : "hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span className="font-mono font-medium text-[var(--text-primary)]">
                      /{cmd.name}
                    </span>
                    {cmd.description && (
                      <span className="line-clamp-1 text-[11px] text-[var(--text-muted)]">
                        {cmd.description}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {/* @ Subagent, Session, Folder & File Mention Popover */}
      {atMatches.length > 0 && (
        <div className="absolute bottom-full left-0 z-30 mb-2 max-h-64 w-96 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] p-1 shadow-[var(--ds-shadow-popover)] backdrop-blur-md">
          {(["subagents", "sessions", "folders", "files"] as const).map((groupKey) => {
            const items = atMatches
              .map((entry, idx) => ({ entry, idx }))
              .filter((x) => x.entry.group === groupKey);
            if (items.length === 0) return null;
            return (
              <div key={groupKey} className="mb-1 last:mb-0">
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {groupKey === "subagents"
                    ? t("subagentAtGroup")
                    : groupKey === "sessions"
                      ? t("composerAtSessionsGroup")
                      : groupKey === "folders"
                        ? t("atFoldersGroup")
                        : t("files")}
                </div>
                {items.map(({ entry, idx }) => (
                  <button
                    key={`${entry.group}:${entry.value}`}
                    type="button"
                    onMouseEnter={() => onHoverFileIndex(idx)}
                    onClick={() => onSelectAtMatch(entry)}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] transition-colors ${
                      idx === activeFileIndex
                        ? "bg-[var(--bg-active)]"
                        : "hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-1.5 truncate font-mono">
                      {groupKey === "folders" && <Folder className="h-3 w-3 shrink-0 opacity-70" />}
                      {groupKey === "sessions" && (
                        <MessageSquare className="h-3 w-3 shrink-0 text-[var(--prism-1)]" />
                      )}
                      <span className="truncate">{entry.label}</span>
                    </span>
                    {entry.description && (
                      <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                        {entry.description}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
});
