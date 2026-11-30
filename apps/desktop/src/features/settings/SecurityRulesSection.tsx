import type {
  HooksConfigSnapshot,
  LifecycleHookEvent,
  LifecycleHookRuleConfig,
  PermissionEvaluationResult,
  PermissionMode,
  PermissionRule,
  PermissionRuleEffect,
  PermissionRuleScope,
  PermissionRuleToolKind,
  SessionMode,
} from "@agy-desktop/shared";
import {
  CheckCircle2,
  Edit3,
  FlaskConical,
  Lock,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Trash2,
  Webhook,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

interface PresetRuleDef {
  effect: PermissionRuleEffect;
  toolKind: PermissionRuleToolKind;
  pattern: string;
  priority: number;
  description: string;
}

interface SecurityPresetPack {
  id: string;
  labelKey: string;
  descKey: string;
  badgeEffect: PermissionRuleEffect;
  rules: PresetRuleDef[];
}

const SECURITY_PRESET_PACKS: SecurityPresetPack[] = [
  {
    id: "preset-block-secrets",
    labelKey: "secPresetBlockSecretsTitle",
    descKey: "secPresetBlockSecretsDesc",
    badgeEffect: "deny",
    rules: [
      {
        effect: "deny",
        toolKind: "read",
        pattern: "**/.env*",
        priority: 10,
        description: "Block reading .env credential files",
      },
      {
        effect: "deny",
        toolKind: "read",
        pattern: "**/*.pem",
        priority: 10,
        description: "Block reading PEM private key / certificate files",
      },
      {
        effect: "deny",
        toolKind: "read",
        pattern: "**/*.key",
        priority: 10,
        description: "Block reading .key private key files",
      },
      {
        effect: "deny",
        toolKind: "read",
        pattern: "**/id_rsa*",
        priority: 10,
        description: "Block reading SSH id_rsa key files",
      },
    ],
  },
  {
    id: "preset-block-destructive",
    labelKey: "secPresetBlockDestructiveTitle",
    descKey: "secPresetBlockDestructiveDesc",
    badgeEffect: "deny",
    rules: [
      {
        effect: "deny",
        toolKind: "execute",
        pattern: "rm -rf *",
        priority: 10,
        description: "Block destructive recursive deletion",
      },
      {
        effect: "deny",
        toolKind: "execute",
        pattern: "git push --force*",
        priority: 10,
        description: "Block destructive git force push",
      },
      {
        effect: "deny",
        toolKind: "execute",
        pattern: "git reset --hard*",
        priority: 10,
        description: "Block destructive git hard reset",
      },
    ],
  },
  {
    id: "preset-ask-git-push",
    labelKey: "secPresetAskGitPushTitle",
    descKey: "secPresetAskGitPushDesc",
    badgeEffect: "ask",
    rules: [
      {
        effect: "ask",
        toolKind: "execute",
        pattern: "git push*",
        priority: 30,
        description: "Always require confirmation before pushing to remote",
      },
    ],
  },
  {
    id: "preset-allow-safe-dev",
    labelKey: "secPresetAllowSafeDevTitle",
    descKey: "secPresetAllowSafeDevDesc",
    badgeEffect: "allow",
    rules: [
      {
        effect: "allow",
        toolKind: "execute",
        pattern: "pnpm test*",
        priority: 80,
        description: "Auto-approve pnpm test runs",
      },
      {
        effect: "allow",
        toolKind: "execute",
        pattern: "pnpm typecheck*",
        priority: 80,
        description: "Auto-approve pnpm typecheck runs",
      },
      {
        effect: "allow",
        toolKind: "execute",
        pattern: "cargo test*",
        priority: 80,
        description: "Auto-approve Rust cargo test runs",
      },
      {
        effect: "allow",
        toolKind: "execute",
        pattern: "git status*",
        priority: 80,
        description: "Auto-approve read-only git status",
      },
      {
        effect: "allow",
        toolKind: "execute",
        pattern: "git diff*",
        priority: 80,
        description: "Auto-approve read-only git diff",
      },
    ],
  },
];

const TOOL_KINDS: PermissionRuleToolKind[] = ["*", "read", "edit", "execute", "search", "other"];
const HOOK_EVENTS: LifecycleHookEvent[] = ["PreToolUse", "PostToolUse", "Stop"];

function effectBadgeClass(effect: string): string {
  if (effect === "deny") {
    return "border-[var(--status-error)]/40 bg-[var(--status-error)]/12 text-[var(--status-error)]";
  }
  if (effect === "ask") {
    return "border-[var(--status-warning)]/40 bg-[var(--status-warning)]/12 text-[var(--status-warning)]";
  }
  return "border-[var(--status-success)]/40 bg-[var(--status-success)]/12 text-[var(--status-success)]";
}

function defaultTitleForToolKind(kind: PermissionRuleToolKind): string {
  if (kind === "execute") return "run_command";
  if (kind === "read") return "read_file";
  if (kind === "edit") return "edit_file";
  if (kind === "search") return "search_files";
  return "tool_call";
}

export function SecurityRulesSection() {
  const { t } = useTranslation();
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const sessions = useAppStore((s) => s.sessions);
  const allProjects = useAppStore((s) => s.allProjects);
  const showToast = useAppStore((s) => s.showToast);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );
  const activeProject = useMemo(
    () =>
      activeSession?.projectId
        ? (allProjects.find((p) => p.id === activeSession.projectId) ?? null)
        : (allProjects[0] ?? null),
    [activeSession, allProjects],
  );
  const activeProjectId = activeProject?.id ?? null;
  const activeProjectPath = activeSession?.worktreePath ?? activeProject?.rootPath ?? null;

  const [subTab, setSubTab] = useState<"rules" | "hooks">("rules");

  // --- Permission Rules State ---
  const [rules, setRules] = useState<PermissionRule[]>([]);
  const [loadingRules, setLoadingRules] = useState(false);
  const [scopeFilter, setScopeFilter] = useState<"all" | "global" | "project">("all");
  const [applyingPresetId, setApplyingPresetId] = useState<string | null>(null);

  // Rule Editor State
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [draftScope, setDraftScope] = useState<PermissionRuleScope>("global");
  const [draftEffect, setDraftEffect] = useState<PermissionRuleEffect>("deny");
  const [draftToolKind, setDraftToolKind] = useState<PermissionRuleToolKind>("execute");
  const [draftPattern, setDraftPattern] = useState("");
  const [draftPriority, setDraftPriority] = useState(50);
  const [draftDescription, setDraftDescription] = useState("");
  const [savingRule, setSavingRule] = useState(false);

  // Dry Run Tester State
  const [simToolKind, setSimToolKind] = useState<PermissionRuleToolKind>("execute");
  const [simSample, setSimSample] = useState("pnpm test -- --run");
  const [simPermMode, setSimPermMode] = useState<PermissionMode>("ask");
  const [simSessionMode, setSimSessionMode] = useState<SessionMode>("agent");
  const [simResult, setSimResult] = useState<PermissionEvaluationResult | null>(null);
  const [simRunning, setSimRunning] = useState(false);

  // --- Lifecycle Hooks State ---
  const [hooksSnapshot, setHooksSnapshot] = useState<HooksConfigSnapshot | null>(null);
  const [hooksScope, setHooksScope] = useState<"global" | "project">("global");
  const [hooksDraft, setHooksDraft] = useState<LifecycleHookRuleConfig[]>([]);
  const [hooksDirty, setHooksDirty] = useState(false);
  const [loadingHooks, setLoadingHooks] = useState(false);
  const [savingHooks, setSavingHooks] = useState(false);
  const [trustingHooks, setTrustingHooks] = useState(false);

  const mountedRef = useRef(true);
  const rulesReqSeqRef = useRef(0);
  const simReqSeqRef = useRef(0);
  const hooksReqSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadRules = useCallback(async () => {
    const seq = ++rulesReqSeqRef.current;
    setLoadingRules(true);
    try {
      const list = await window.agyDesktop.permissions.listRules(activeProjectId);
      if (!mountedRef.current || seq !== rulesReqSeqRef.current) return;
      setRules(list);
    } catch (err) {
      if (!mountedRef.current || seq !== rulesReqSeqRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current && seq === rulesReqSeqRef.current) {
        setLoadingRules(false);
      }
    }
  }, [activeProjectId, showToast]);

  const loadHooks = useCallback(async () => {
    const seq = ++hooksReqSeqRef.current;
    setLoadingHooks(true);
    try {
      const snap = await window.agyDesktop.hooks.getSnapshot(activeProjectPath);
      if (!mountedRef.current || seq !== hooksReqSeqRef.current) return;
      setHooksSnapshot(snap);
      const nextList =
        hooksScope === "project" && snap.projectPath
          ? snap.projectConfig.hooks
          : snap.globalConfig.hooks;
      setHooksDraft(nextList.map((h) => ({ ...h })));
      setHooksDirty(false);
    } catch (err) {
      if (!mountedRef.current || seq !== hooksReqSeqRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current && seq === hooksReqSeqRef.current) {
        setLoadingHooks(false);
      }
    }
  }, [activeProjectPath, hooksScope, showToast]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  useEffect(() => {
    void loadHooks();
  }, [loadHooks]);

  useEffect(() => {
    if (!activeProjectPath && hooksScope === "project") {
      setHooksScope("global");
    }
  }, [activeProjectPath, hooksScope]);

  const filteredRules = useMemo(() => {
    if (scopeFilter === "all") return rules;
    return rules.filter((r) => r.scope === scopeFilter);
  }, [rules, scopeFilter]);

  const resetRuleForm = () => {
    setEditingRuleId(null);
    setDraftScope("global");
    setDraftEffect("deny");
    setDraftToolKind("execute");
    setDraftPattern("");
    setDraftPriority(50);
    setDraftDescription("");
  };

  const handleEditRule = (rule: PermissionRule) => {
    setEditingRuleId(rule.id);
    setDraftScope(rule.scope);
    setDraftEffect(rule.effect);
    setDraftToolKind(rule.toolKind);
    setDraftPattern(rule.pattern);
    setDraftPriority(rule.priority);
    setDraftDescription(rule.description ?? "");
  };

  const handleSaveRule = async () => {
    const trimmedPattern = draftPattern.trim();
    if (!trimmedPattern || savingRule) return;
    if (draftScope === "project" && !activeProjectId) {
      showToast(t("secRulesNeedActiveProject"), "error");
      return;
    }
    setSavingRule(true);
    try {
      await window.agyDesktop.permissions.upsertRule({
        id: editingRuleId ?? undefined,
        scope: draftScope,
        projectId: draftScope === "project" ? activeProjectId : null,
        effect: draftEffect,
        toolKind: draftToolKind,
        pattern: trimmedPattern,
        description: draftDescription.trim() || null,
        enabled: true,
        priority: Number.isFinite(draftPriority) ? Math.round(draftPriority) : 100,
      });
      if (!mountedRef.current) return;
      showToast(editingRuleId ? t("secRulesUpdatedToast") : t("secRulesCreatedToast"), "success");
      resetRuleForm();
      await loadRules();
    } catch (err) {
      if (!mountedRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current) {
        setSavingRule(false);
      }
    }
  };

  const handleToggleRule = async (rule: PermissionRule) => {
    try {
      await window.agyDesktop.permissions.toggleRule(rule.id, !rule.enabled);
      if (!mountedRef.current) return;
      await loadRules();
    } catch (err) {
      if (!mountedRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleDeleteRule = async (rule: PermissionRule) => {
    try {
      await window.agyDesktop.permissions.deleteRule(rule.id);
      if (!mountedRef.current) return;
      if (editingRuleId === rule.id) {
        resetRuleForm();
      }
      showToast(t("secRulesDeletedToast"), "info");
      await loadRules();
    } catch (err) {
      if (!mountedRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleApplyPreset = async (pack: SecurityPresetPack) => {
    if (applyingPresetId) return;
    setApplyingPresetId(pack.id);
    try {
      const existingKeys = new Set(
        rules
          .filter((r) => r.scope === "global")
          .map((r) => `${r.effect}::${r.toolKind}::${r.pattern.trim().toLowerCase()}`),
      );
      let added = 0;
      for (const item of pack.rules) {
        const key = `${item.effect}::${item.toolKind}::${item.pattern.trim().toLowerCase()}`;
        if (existingKeys.has(key)) continue;
        await window.agyDesktop.permissions.upsertRule({
          scope: "global",
          projectId: null,
          effect: item.effect,
          toolKind: item.toolKind,
          pattern: item.pattern,
          description: item.description,
          enabled: true,
          priority: item.priority,
        });
        existingKeys.add(key);
        added += 1;
      }
      if (!mountedRef.current) return;
      if (added > 0) {
        showToast(t("secPresetAppliedToast", { count: added }), "success");
        await loadRules();
      } else {
        showToast(t("secPresetAlreadyExistsToast"), "info");
      }
    } catch (err) {
      if (!mountedRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current) {
        setApplyingPresetId(null);
      }
    }
  };

  const handleRunDryRun = useCallback(async () => {
    const sample = simSample.trim();
    if (!sample) {
      setSimResult(null);
      return;
    }
    const seq = ++simReqSeqRef.current;
    setSimRunning(true);
    try {
      const rawInput: Record<string, unknown> =
        simToolKind === "execute"
          ? { CommandLine: sample }
          : { Path: sample };
      const res = await window.agyDesktop.permissions.dryRun({
        projectId: activeProjectId,
        sessionMode: simSessionMode,
        permissionMode: simPermMode,
        toolKind: simToolKind,
        toolTitle: defaultTitleForToolKind(simToolKind),
        rawInput,
      });
      if (!mountedRef.current || seq !== simReqSeqRef.current) return;
      setSimResult(res);
    } catch (err) {
      if (!mountedRef.current || seq !== simReqSeqRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current && seq === simReqSeqRef.current) {
        setSimRunning(false);
      }
    }
  }, [activeProjectId, simPermMode, simSample, simSessionMode, simToolKind, showToast]);

  // --- Hooks Editor Handlers ---
  const handleSwitchHooksScope = (nextScope: "global" | "project") => {
    if (nextScope === "project" && !activeProjectPath) return;
    setHooksScope(nextScope);
    if (hooksSnapshot) {
      const nextList =
        nextScope === "project"
          ? hooksSnapshot.projectConfig.hooks
          : hooksSnapshot.globalConfig.hooks;
      setHooksDraft(nextList.map((h) => ({ ...h })));
      setHooksDirty(false);
    }
  };

  const handleAddHookRow = (rule?: LifecycleHookRuleConfig) => {
    const next: LifecycleHookRuleConfig = rule
      ? { ...rule }
      : {
          id: `hook-${Date.now().toString(36)}`,
          event: "PreToolUse",
          matcher: "",
          command: "",
          timeoutMs: 10000,
          enabled: true,
          failClosed: false,
        };
    setHooksDraft((prev) => [...prev, next]);
    setHooksDirty(true);
  };

  const handleUpdateHookRow = (index: number, patch: Partial<LifecycleHookRuleConfig>) => {
    setHooksDraft((prev) => prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
    setHooksDirty(true);
  };

  const handleRemoveHookRow = (index: number) => {
    setHooksDraft((prev) => prev.filter((_, idx) => idx !== index));
    setHooksDirty(true);
  };

  const handleSaveHooks = async () => {
    if (savingHooks) return;
    const cleaned: LifecycleHookRuleConfig[] = [];
    for (const h of hooksDraft) {
      const cmd = h.command.trim();
      if (!cmd) {
        showToast(t("secHooksEmptyCommandErr"), "error");
        return;
      }
      cleaned.push({
        ...(h.id?.trim() ? { id: h.id.trim() } : {}),
        event: h.event,
        ...(h.matcher?.trim() ? { matcher: h.matcher.trim() } : {}),
        command: cmd,
        timeoutMs:
          typeof h.timeoutMs === "number" && Number.isFinite(h.timeoutMs)
            ? Math.max(500, Math.min(60000, Math.round(h.timeoutMs)))
            : 15000,
        enabled: h.enabled !== false,
        ...(h.event === "PreToolUse" && h.failClosed === true ? { failClosed: true } : {}),
      });
    }
    setSavingHooks(true);
    try {
      const snap = await window.agyDesktop.hooks.saveConfig({
        scope: hooksScope,
        projectPath: hooksScope === "project" ? activeProjectPath : null,
        config: { hooks: cleaned },
      });
      if (!mountedRef.current) return;
      setHooksSnapshot(snap);
      const savedList =
        hooksScope === "project" ? snap.projectConfig.hooks : snap.globalConfig.hooks;
      setHooksDraft(savedList.map((h) => ({ ...h })));
      setHooksDirty(false);
      showToast(t("secHooksSavedToast"), "success");
    } catch (err) {
      if (!mountedRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current) {
        setSavingHooks(false);
      }
    }
  };

  const handleTrustProjectHooks = async () => {
    if (!activeProjectPath || trustingHooks) return;
    setTrustingHooks(true);
    try {
      const snap = await window.agyDesktop.hooks.trustProject(activeProjectPath);
      if (!mountedRef.current) return;
      setHooksSnapshot(snap);
      showToast(t("secHooksTrustedToast"), "success");
    } catch (err) {
      if (!mountedRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current) {
        setTrustingHooks(false);
      }
    }
  };

  const handleRevokeProjectHooksTrust = async () => {
    if (!activeProjectPath || trustingHooks) return;
    setTrustingHooks(true);
    try {
      const snap = await window.agyDesktop.hooks.revokeProjectTrust(activeProjectPath);
      if (!mountedRef.current) return;
      setHooksSnapshot(snap);
      showToast(t("secHooksTrustRevokedToast"), "info");
    } catch (err) {
      if (!mountedRef.current) return;
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      if (mountedRef.current) {
        setTrustingHooks(false);
      }
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <Lock className="h-4 w-4 text-[var(--text-secondary)]" />
            <span>{t("secRulesTitle")}</span>
          </div>
          <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{t("secRulesSubtitle")}</p>
        </div>
        <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setSubTab("rules")}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
              subTab === "rules"
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            <span>{t("secTabRules")}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("hooks")}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
              subTab === "hooks"
                ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Webhook className="h-3.5 w-3.5" />
            <span>{t("secTabHooks")}</span>
          </button>
        </div>
      </div>

      {subTab === "rules" && (
        <>
          {/* Evaluation Order Banner */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-3.5 py-2.5 text-[11px] text-[var(--text-secondary)]">
            <span className="font-medium text-[var(--text-primary)]">
              {t("secRulesEvalOrderLabel")}:{" "}
            </span>
            <span className="font-mono">{t("secRulesEvalOrderChain")}</span>
          </div>

          {/* Built-in Preset Templates */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
              <Sparkles className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("secPresetsTitle")}</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {SECURITY_PRESET_PACKS.map((pack) => (
                <div
                  key={pack.id}
                  className="flex flex-col justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-medium text-[var(--text-primary)]">
                        {t(pack.labelKey)}
                      </span>
                      <span
                        className={`rounded-full border px-1.5 py-0.5 font-mono text-[9.5px] uppercase ${effectBadgeClass(pack.badgeEffect)}`}
                      >
                        {pack.badgeEffect}
                      </span>
                    </div>
                    <p className="mt-1 text-[10.5px] text-[var(--text-secondary)]">
                      {t(pack.descKey)}
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                      {pack.rules.map((r) => r.pattern).join(", ")}
                    </span>
                    <button
                      type="button"
                      disabled={applyingPresetId !== null}
                      onClick={() => void handleApplyPreset(pack)}
                      className="shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--ds-tile)] px-2 py-1 text-[10.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--ds-tile-hover)] disabled:opacity-50"
                    >
                      {applyingPresetId === pack.id ? t("loading") : t("secPresetApplyBtn")}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Create / Edit Rule Form */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--text-primary)]">
                {editingRuleId ? t("secRulesFormEditTitle") : t("secRulesFormNewTitle")}
              </span>
              {editingRuleId && (
                <button
                  type="button"
                  onClick={resetRuleForm}
                  className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  {t("cancel")}
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
              <label className="flex flex-col gap-1 text-[11px]">
                <span className="text-[var(--text-secondary)]">{t("secRulesFieldScope")}</span>
                <select
                  value={draftScope}
                  onChange={(e) => setDraftScope(e.target.value as PermissionRuleScope)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                >
                  <option value="global">{t("secRulesScopeGlobal")}</option>
                  {activeProjectId && (
                    <option value="project">
                      {t("secRulesScopeProject")} ({activeProject?.name})
                    </option>
                  )}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-[11px]">
                <span className="text-[var(--text-secondary)]">{t("secRulesFieldEffect")}</span>
                <select
                  value={draftEffect}
                  onChange={(e) => setDraftEffect(e.target.value as PermissionRuleEffect)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                >
                  <option value="deny">deny</option>
                  <option value="ask">ask</option>
                  <option value="allow">allow</option>
                </select>
              </label>

              <label className="flex flex-col gap-1 text-[11px]">
                <span className="text-[var(--text-secondary)]">{t("secRulesFieldToolKind")}</span>
                <select
                  value={draftToolKind}
                  onChange={(e) => setDraftToolKind(e.target.value as PermissionRuleToolKind)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                >
                  {TOOL_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-[11px]">
                <span className="text-[var(--text-secondary)]">{t("secRulesFieldPriority")}</span>
                <input
                  type="number"
                  value={draftPriority}
                  onChange={(e) => setDraftPriority(Number(e.target.value) || 0)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                />
              </label>
            </div>

            <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-[11px]">
                <span className="text-[var(--text-secondary)]">{t("secRulesFieldPattern")}</span>
                <input
                  type="text"
                  value={draftPattern}
                  onChange={(e) => setDraftPattern(e.target.value)}
                  placeholder={t("secRulesPatternPlaceholder")}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent-neutral)]"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px]">
                <span className="text-[var(--text-secondary)]">
                  {t("secRulesFieldDescription")}
                </span>
                <input
                  type="text"
                  value={draftDescription}
                  onChange={(e) => setDraftDescription(e.target.value)}
                  placeholder={t("secRulesDescPlaceholder")}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent-neutral)]"
                />
              </label>
            </div>

            <div className="mt-3 flex justify-end">
              <button
                type="button"
                disabled={savingRule || !draftPattern.trim()}
                onClick={() => void handleSaveRule()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{editingRuleId ? t("save") : t("secRulesAddBtn")}</span>
              </button>
            </div>
          </div>

          {/* Rules List */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
                <span>
                  {t("secRulesListTitle")} ({filteredRules.length})
                </span>
                {activeProject && (
                  <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-normal text-[var(--text-secondary)]">
                    {activeProject.name}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  value={scopeFilter}
                  onChange={(e) => setScopeFilter(e.target.value as "all" | "global" | "project")}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] outline-none"
                >
                  <option value="all">{t("secRulesFilterAll")}</option>
                  <option value="global">{t("secRulesScopeGlobal")}</option>
                  <option value="project">{t("secRulesScopeProject")}</option>
                </select>
                <button
                  type="button"
                  onClick={() => void loadRules()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingRules ? "animate-spin" : ""}`} />
                  <span>{t("refresh")}</span>
                </button>
              </div>
            </div>

            {filteredRules.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-5 text-center text-xs text-[var(--text-muted)]">
                {t("secRulesEmpty")}
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {filteredRules.map((rule) => (
                  <div
                    key={rule.id}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs ${
                      rule.enabled ? "" : "opacity-55"
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${effectBadgeClass(rule.effect)}`}
                      >
                        {rule.effect}
                      </span>
                      <span className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
                        {rule.toolKind}
                      </span>
                      <code className="break-all font-mono text-[11.5px] font-medium text-[var(--text-primary)]">
                        {rule.pattern}
                      </code>
                      <span className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                        {rule.scope === "project"
                          ? t("secRulesScopeProject")
                          : t("secRulesScopeGlobal")}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        #{rule.priority}
                      </span>
                      {rule.description && (
                        <span className="w-full text-[10.5px] text-[var(--text-secondary)]">
                          {rule.description}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={rule.enabled}
                        onClick={() => void handleToggleRule(rule)}
                        title={rule.enabled ? t("disable") : t("enable")}
                        className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                          rule.enabled ? "bg-[var(--accent-neutral)]" : "bg-[var(--border-strong)]"
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[var(--accent-contrast)] transition-transform ${
                            rule.enabled ? "translate-x-4.5" : "translate-x-0.5"
                          }`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEditRule(rule)}
                        title={t("edit")}
                        className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteRule(rule)}
                        title={t("delete")}
                        className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--status-error)]/10 hover:text-[var(--status-error)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Dry Run Simulator */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
              <FlaskConical className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              <span>{t("secDryRunTitle")}</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <select
                value={simToolKind}
                onChange={(e) => setSimToolKind(e.target.value as PermissionRuleToolKind)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
              >
                <option value="execute">execute</option>
                <option value="read">read</option>
                <option value="edit">edit</option>
                <option value="search">search</option>
                <option value="other">other</option>
              </select>
              <select
                value={simPermMode}
                onChange={(e) => setSimPermMode(e.target.value as PermissionMode)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              >
                <option value="ask">ask</option>
                <option value="accept-edits">accept-edits</option>
                <option value="auto">auto</option>
                <option value="full-access">full-access</option>
              </select>
              <select
                value={simSessionMode}
                onChange={(e) => setSimSessionMode(e.target.value as SessionMode)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
              >
                <option value="agent">agent</option>
                <option value="plan">plan</option>
                <option value="goal">goal</option>
              </select>
            </div>
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                value={simSample}
                onChange={(e) => setSimSample(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleRunDryRun();
                  }
                }}
                placeholder={t("secDryRunSamplePlaceholder")}
                className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent-neutral)]"
              />
              <button
                type="button"
                disabled={simRunning || !simSample.trim()}
                onClick={() => void handleRunDryRun()}
                className="shrink-0 rounded-lg bg-[var(--accent-neutral)] px-3 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
              >
                {simRunning ? t("loading") : t("secDryRunBtn")}
              </button>
            </div>

            {simResult && (
              <div className="mt-2.5 flex flex-col gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase ${effectBadgeClass(simResult.decision)}`}
                  >
                    {simResult.decision}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                    {simResult.toolKey}
                  </span>
                  {simResult.matchedRuleId && (
                    <span className="rounded bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)]">
                      {simResult.matchedRuleScope} · {simResult.matchedRulePattern}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">{simResult.reason}</div>
              </div>
            )}
          </div>
        </>
      )}

      {subTab === "hooks" && (
        <div className="flex flex-col gap-3.5">
          {/* Scope Selector & File Path */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => handleSwitchHooksScope("global")}
                  className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                    hooksScope === "global"
                      ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {t("secHooksGlobalScope")}
                </button>
                <button
                  type="button"
                  disabled={!activeProjectPath}
                  onClick={() => handleSwitchHooksScope("project")}
                  className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors disabled:opacity-45 ${
                    hooksScope === "project"
                      ? "bg-[var(--bg-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {t("secHooksProjectScope")}
                  {activeProject ? ` (${activeProject.name})` : ""}
                </button>
              </div>
              <button
                type="button"
                onClick={() => void loadHooks()}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <RefreshCw className={`h-3 w-3 ${loadingHooks ? "animate-spin" : ""}`} />
                <span>{t("refresh")}</span>
              </button>
            </div>

            <div className="mt-2 break-all font-mono text-[10.5px] text-[var(--text-muted)]">
              {hooksScope === "project"
                ? (hooksSnapshot?.projectHooksPath ?? t("secHooksNoActiveProject"))
                : (hooksSnapshot?.globalPath ?? "—")}
            </div>

            {/* Project Trust Banner (fail-closed) */}
            {hooksScope === "project" && hooksSnapshot?.projectPath && (
              <div
                className={`mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                  hooksSnapshot.projectTrusted
                    ? "border-[var(--status-success)]/35 bg-[var(--status-success)]/10 text-[var(--status-success)]"
                    : "border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 text-[var(--status-warning)]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  {hooksSnapshot.projectTrusted ? (
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                  ) : (
                    <ShieldOff className="h-4 w-4 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-medium">
                      {hooksSnapshot.projectTrusted
                        ? t("secHooksProjectTrustedLabel")
                        : t("secHooksProjectUntrustedLabel")}
                    </div>
                    {hooksSnapshot.projectSha256 && (
                      <div className="font-mono text-[10px] opacity-80">
                        SHA-256: {hooksSnapshot.projectSha256.slice(0, 16)}…
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {hooksSnapshot.projectTrusted ? (
                    <button
                      type="button"
                      disabled={trustingHooks}
                      onClick={() => void handleRevokeProjectHooksTrust()}
                      className="rounded-lg border border-current/40 px-2.5 py-1 text-[11px] font-medium hover:bg-black/10 disabled:opacity-50"
                    >
                      {t("secHooksRevokeTrustBtn")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={trustingHooks || !hooksSnapshot.projectExists || hooksDirty}
                      onClick={() => void handleTrustProjectHooks()}
                      title={hooksDirty ? t("secHooksSaveBeforeTrustHint") : undefined}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>{t("secHooksTrustProjectBtn")}</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Hook Templates */}
          {hooksSnapshot && hooksSnapshot.templates.length > 0 && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
              <div className="mb-2 text-xs font-medium text-[var(--text-primary)]">
                {t("secHooksTemplatesTitle")}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {hooksSnapshot.templates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => handleAddHookRow(tpl.rule)}
                    title={tpl.description}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
                  >
                    <Plus className="h-3 w-3 text-[var(--text-secondary)]" />
                    <span>{tpl.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Hook Rules List Editor */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-3.5">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--text-primary)]">
                {t("secHooksEntriesTitle")} ({hooksDraft.length})
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleAddHookRow()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{t("secHooksAddEntryBtn")}</span>
                </button>
                <button
                  type="button"
                  disabled={savingHooks || !hooksDirty}
                  onClick={() => void handleSaveHooks()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-3 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingHooks ? t("loading") : t("save")}</span>
                </button>
              </div>
            </div>

            {hooksDraft.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-5 text-center text-xs text-[var(--text-muted)]">
                {t("secHooksEmpty")}
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {hooksDraft.map((hook, idx) => (
                  <div
                    key={hook.id || `hook-row-${idx}`}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3"
                  >
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                      <select
                        value={hook.event}
                        onChange={(e) =>
                          handleUpdateHookRow(idx, {
                            event: e.target.value as LifecycleHookEvent,
                          })
                        }
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2 py-1 text-xs text-[var(--text-primary)] outline-none"
                      >
                        {HOOK_EVENTS.map((ev) => (
                          <option key={ev} value={ev}>
                            {ev}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={hook.id ?? ""}
                        onChange={(e) => handleUpdateHookRow(idx, { id: e.target.value })}
                        placeholder="Hook ID"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2 py-1 font-mono text-xs text-[var(--text-primary)] outline-none"
                      />
                      <input
                        type="text"
                        value={hook.matcher ?? ""}
                        onChange={(e) => handleUpdateHookRow(idx, { matcher: e.target.value })}
                        placeholder={t("secHooksMatcherPlaceholder")}
                        disabled={hook.event === "Stop"}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2 py-1 font-mono text-xs text-[var(--text-primary)] outline-none disabled:opacity-45"
                      />
                      <input
                        type="number"
                        min={500}
                        max={60000}
                        step={500}
                        value={hook.timeoutMs ?? 15000}
                        onChange={(e) =>
                          handleUpdateHookRow(idx, {
                            timeoutMs: Number(e.target.value) || 15000,
                          })
                        }
                        title="Timeout (ms)"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2 py-1 font-mono text-xs text-[var(--text-primary)] outline-none"
                      />
                    </div>
                    <div className="mt-2">
                      <input
                        type="text"
                        value={hook.command}
                        onChange={(e) => handleUpdateHookRow(idx, { command: e.target.value })}
                        placeholder={t("secHooksCommandPlaceholder")}
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent-neutral)]"
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--text-secondary)]">
                          <input
                            type="checkbox"
                            checked={hook.enabled !== false}
                            onChange={(e) =>
                              handleUpdateHookRow(idx, { enabled: e.target.checked })
                            }
                          />
                          <span>{t("secHooksEnabledLabel")}</span>
                        </label>
                        {hook.event === "PreToolUse" && (
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--text-secondary)]">
                            <input
                              type="checkbox"
                              checked={hook.failClosed === true}
                              onChange={(e) =>
                                handleUpdateHookRow(idx, { failClosed: e.target.checked })
                              }
                            />
                            <span>{t("secHooksFailClosedLabel")}</span>
                          </label>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveHookRow(idx)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>{t("delete")}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
