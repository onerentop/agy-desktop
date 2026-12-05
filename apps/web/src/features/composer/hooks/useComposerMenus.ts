import type { CustomSubagent, ModelOption, Session, SkillEntry } from "@agy-desktop/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAppStore } from "../../../stores/appStore.ts";
import {
  AT_SEARCH_DEBOUNCE_MS,
  type AtMatchItem,
  computeSlashMatches,
  computeSyncAtMatches,
  EMPTY_AT_MATCHES,
  extractActiveAtQuery,
  mergeSlashCommands,
  type OpenPopover,
  type SlashMatchItem,
} from "../composerUtils.ts";

interface UseComposerMenusParams {
  session: Session;
  projectPath: string | null;
  lockedByPendingPlan: boolean;
  text: string;
  availableCommands: ReadonlyArray<{ name: string; description?: string }>;
  skills: ReadonlyArray<SkillEntry>;
  subagents: ReadonlyArray<CustomSubagent>;
  models: ReadonlyArray<ModelOption>;
  clipboardHistory: ReadonlyArray<string>;
  setText: (next: string | ((prev: string) => string)) => void;
  addSessionChip: (refSessionId: string, refBlockId?: string, overrideTitle?: string) => boolean;
  focusTextarea: () => void;
}

export function useComposerMenus({
  session,
  projectPath,
  lockedByPendingPlan,
  text,
  availableCommands,
  skills,
  subagents,
  models,
  clipboardHistory,
  setText,
  addSessionChip,
  focusTextarea,
}: UseComposerMenusParams) {
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [clipboardQuery, setClipboardQuery] = useState("");
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [atFileMatches, setAtFileMatches] = useState<AtMatchItem[]>(EMPTY_AT_MATCHES);
  const [fileIndex, setFileIndex] = useState(0);
  const [fileDismissed, setFileDismissed] = useState(false);

  const handleClosePopover = useCallback(() => {
    setOpenPopover(null);
  }, []);

  const clearAtFileMatches = useCallback(() => {
    setAtFileMatches(EMPTY_AT_MATCHES);
  }, []);

  const resetMenusForSession = useCallback(() => {
    setOpenPopover(null);
    setSlashDismissed(false);
    setFileDismissed(false);
    setAtFileMatches(EMPTY_AT_MATCHES);
    setClipboardQuery("");
  }, []);

  const resetSuggestionsOnInputChange = useCallback(() => {
    setSlashDismissed(false);
    setSlashIndex(0);
    setFileDismissed(false);
    setFileIndex(0);
  }, []);

  // Close custom popovers on outside click / Escape
  useEffect(() => {
    if (!openPopover) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest("[data-composer-popover]")) return;
      setOpenPopover(null);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        setOpenPopover(null);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [openPopover]);

  // Merge builtin commands with ACP discovered commands
  const mergedCommands = useMemo(() => mergeSlashCommands(availableCommands), [availableCommands]);

  // Derive `/` slash commands + enabled skills synchronously during render
  const slashMatches = useMemo<SlashMatchItem[]>(
    () =>
      computeSlashMatches({
        lockedByPendingPlan,
        slashDismissed,
        text,
        mergedCommands,
        skills,
      }),
    [lockedByPendingPlan, slashDismissed, text, mergedCommands, skills],
  );

  const activeSlashIndex =
    slashMatches.length > 0 ? Math.min(slashIndex, slashMatches.length - 1) : 0;

  // Detect `@` mention query synchronously
  const activeAtQuery = useMemo(
    () =>
      extractActiveAtQuery({
        lockedByPendingPlan,
        fileDismissed,
        hasSlashMatches: slashMatches.length > 0,
        text,
      }),
    [lockedByPendingPlan, fileDismissed, slashMatches.length, text],
  );

  // Derive synchronous `@` matches (subagents + sessions)
  const syncAtMatches = useMemo<AtMatchItem[]>(
    () =>
      computeSyncAtMatches({
        activeAtQuery,
        subagents,
        models,
        sessions: useAppStore.getState().sessions,
        currentSessionId: session.id,
        currentProjectId: session.projectId,
      }),
    [activeAtQuery, subagents, models, session.id, session.projectId],
  );

  // Debounced workspace file/folder search IPC for `@` mentions with stale-request cancellation
  useEffect(() => {
    if (activeAtQuery === null || !projectPath) {
      setAtFileMatches((prev) => (prev.length === 0 ? prev : EMPTY_AT_MATCHES));
      return;
    }

    let active = true;
    const timer = window.setTimeout(() => {
      void Promise.all([
        window.agyDesktop.files.searchDirs(projectPath, activeAtQuery, 6).catch(() => []),
        window.agyDesktop.files.searchNames(projectPath, activeAtQuery, 10).catch(() => []),
      ]).then(([dirs, files]) => {
        if (!active) return;
        const folderHits: AtMatchItem[] = dirs.map((relDir) => ({
          value: relDir,
          label: relDir,
          group: "folders" as const,
        }));
        const fileHits: AtMatchItem[] = files.map((relPath) => ({
          value: relPath,
          label: relPath,
          group: "files" as const,
        }));
        setAtFileMatches([...folderHits, ...fileHits]);
        setFileIndex(0);
      });
    }, AT_SEARCH_DEBOUNCE_MS);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [activeAtQuery, projectPath]);

  const atMatches = useMemo<AtMatchItem[]>(() => {
    if (activeAtQuery === null) return EMPTY_AT_MATCHES;
    if (atFileMatches.length === 0) return syncAtMatches;
    if (syncAtMatches.length === 0) return atFileMatches;
    return [...syncAtMatches, ...atFileMatches];
  }, [activeAtQuery, syncAtMatches, atFileMatches]);

  const activeFileIndex = atMatches.length > 0 ? Math.min(fileIndex, atMatches.length - 1) : 0;

  const filteredClipboard = useMemo(() => {
    const q = clipboardQuery.trim().toLowerCase();
    if (!q) return clipboardHistory;
    return clipboardHistory.filter((item) => item.toLowerCase().includes(q));
  }, [clipboardHistory, clipboardQuery]);

  const selectSlashMatch = useCallback(
    (cmd: SlashMatchItem, shouldFocus = false) => {
      setText(`/${cmd.name} `);
      setSlashIndex(0);
      if (shouldFocus) focusTextarea();
    },
    [setText, focusTextarea],
  );

  const selectAtMatch = useCallback(
    (entry: AtMatchItem, shouldFocus = false) => {
      if (entry.group === "sessions" && entry.sessionId) {
        setText((prev) => prev.replace(/@([^\s@]*)$/, ""));
        addSessionChip(entry.sessionId, undefined, entry.label);
      } else {
        setText((prev) => prev.replace(/@([^\s@]*)$/, `@${entry.value} `));
      }
      setFileIndex(0);
      setAtFileMatches(EMPTY_AT_MATCHES);
      if (shouldFocus) focusTextarea();
    },
    [setText, addSessionChip, focusTextarea],
  );

  const handleSuggestionKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
      // 1. Slash command popover keyboard navigation
      if (slashMatches.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSlashIndex((i) => (Math.min(i, slashMatches.length - 1) + 1) % slashMatches.length);
          return true;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSlashIndex(
            (i) =>
              (Math.min(i, slashMatches.length - 1) - 1 + slashMatches.length) %
              slashMatches.length,
          );
          return true;
        }
        if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          const picked = slashMatches[activeSlashIndex];
          if (picked) {
            selectSlashMatch(picked);
          }
          return true;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setSlashDismissed(true);
          return true;
        }
      }

      // 2. @ subagent & file mention popover keyboard navigation
      if (atMatches.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setFileIndex((i) => (Math.min(i, atMatches.length - 1) + 1) % atMatches.length);
          return true;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setFileIndex(
            (i) => (Math.min(i, atMatches.length - 1) - 1 + atMatches.length) % atMatches.length,
          );
          return true;
        }
        if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          const picked = atMatches[activeFileIndex];
          if (picked) {
            selectAtMatch(picked);
          }
          return true;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setFileDismissed(true);
          return true;
        }
      }

      return false;
    },
    [slashMatches, activeSlashIndex, selectSlashMatch, atMatches, activeFileIndex, selectAtMatch],
  );

  return {
    openPopover,
    setOpenPopover,
    handleClosePopover,
    clipboardQuery,
    setClipboardQuery,
    filteredClipboard,
    slashMatches,
    activeSlashIndex,
    setSlashIndex,
    setSlashDismissed,
    atMatches,
    activeFileIndex,
    setFileIndex,
    clearAtFileMatches,
    resetMenusForSession,
    resetSuggestionsOnInputChange,
    selectSlashMatch,
    selectAtMatch,
    handleSuggestionKeyDown,
  };
}
