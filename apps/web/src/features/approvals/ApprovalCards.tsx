import type {
  PendingAskRequest,
  PendingPermissionRequest,
  PermissionMode,
  PermissionRuleEffect,
  PermissionRuleScope,
  PlanApproval,
} from "@agy-desktop/shared";
import {
  Ban,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  FolderGit2,
  HelpCircle,
  PenLine,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MarkdownRenderer } from "../../components/MarkdownRenderer.tsx";
import { ThemedSelect } from "../../components/ThemedSelect.tsx";
import { useAppStore } from "../../stores/appStore.ts";
import { parseAskOptionLabel } from "./askOptionUtils.ts";
import { deriveSuggestedPermissionRule } from "./permissionRuleDraft.ts";

function deriveRiskLevel(toolKind: string): "high" | "medium" | "low" {
  const k = toolKind.toLowerCase();
  if (k === "execute" || k === "delete") return "high";
  if (k === "edit" || k === "write" || k === "move") return "medium";
  return "low";
}

export function PermissionCard({
  queue,
  workspaceName,
  projectId,
  onRespond,
}: {
  queue: PendingPermissionRequest[];
  workspaceName: string | null;
  projectId?: string | null;
  onRespond: (
    requestId: string,
    decision: "allow_once" | "allow_session" | "deny",
    optionId?: string,
  ) => void;
}) {
  const { t } = useTranslation();
  const showToast = useAppStore((s) => s.showToast);
  const current = queue[0];
  const [paramsExpanded, setParamsExpanded] = useState(false);
  const [ruleDraftMode, setRuleDraftMode] = useState<PermissionRuleEffect | null>(null);
  const [ruleScope, setRuleScope] = useState<PermissionRuleScope>(projectId ? "project" : "global");
  const [rulePattern, setRulePattern] = useState("");
  const [savingRule, setSavingRule] = useState(false);
  const mountedRef = useRef(true);
  const activeReqIdRef = useRef<string | undefined>(current?.requestId);
  const currentReqId = current?.requestId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    activeReqIdRef.current = currentReqId;
    if (currentReqId !== undefined) {
      setParamsExpanded(false);
      setRuleDraftMode(null);
      setSavingRule(false);
      setRuleScope(projectId ? "project" : "global");
    }
  }, [currentReqId, projectId]);

  if (!current) return null;

  const suggestedRule = deriveSuggestedPermissionRule(current);

  const openRuleDraft = (effect: "allow" | "deny") => {
    if (ruleDraftMode === effect) {
      setRuleDraftMode(null);
      return;
    }
    setRuleDraftMode(effect);
    setRulePattern(suggestedRule.pattern);
    setRuleScope(projectId ? "project" : "global");
  };

  const handleSaveRuleAndRespond = async () => {
    if (!ruleDraftMode || savingRule) return;
    const trimmedPattern = rulePattern.trim();
    if (!trimmedPattern) return;
    const effectiveScope: PermissionRuleScope =
      ruleScope === "project" && projectId ? "project" : "global";
    const reqIdAtStart = current.requestId;
    setSavingRule(true);
    try {
      await window.agyDesktop.permissions.upsertRule({
        scope: effectiveScope,
        projectId: effectiveScope === "project" ? (projectId ?? null) : null,
        effect: ruleDraftMode,
        toolKind: suggestedRule.toolKind,
        pattern: trimmedPattern,
        description: suggestedRule.description,
        enabled: true,
        priority: ruleDraftMode === "deny" ? 20 : 80,
      });
      if (!mountedRef.current || activeReqIdRef.current !== reqIdAtStart) return;
      showToast(
        ruleDraftMode === "allow"
          ? t("permRuleSavedAllowToast", { pattern: trimmedPattern })
          : t("permRuleSavedDenyToast", { pattern: trimmedPattern }),
        "success",
      );
      setRuleDraftMode(null);
      onRespond(reqIdAtStart, ruleDraftMode === "allow" ? "allow_once" : "deny");
    } catch (err) {
      if (!mountedRef.current || activeReqIdRef.current !== reqIdAtStart) return;
      const msg = err instanceof Error ? err.message : String(err);
      showToast(msg, "error");
    } finally {
      if (mountedRef.current && activeReqIdRef.current === reqIdAtStart) {
        setSavingRule(false);
      }
    }
  };

  const rawPreview = current.rawInput ? JSON.stringify(current.rawInput, null, 2) : null;
  const isLongPreview = Boolean(
    rawPreview && (rawPreview.length > 280 || rawPreview.split("\n").length > 6),
  );
  const risk = deriveRiskLevel(current.toolKind);

  const riskBadgeClass =
    risk === "high"
      ? "border-[var(--status-error)]/30 bg-[var(--status-error)]/10 text-[var(--status-error)]"
      : risk === "medium"
        ? "border-[var(--status-warning)]/30 bg-[var(--status-warning)]/10 text-[var(--status-warning)]"
        : "border-[var(--border-subtle)] bg-[var(--ds-tile)] text-[var(--text-secondary)]";

  const securityWarning = current.options.find((opt) => opt.warning)?.warning;
  const hasBody = Boolean(rawPreview || securityWarning || ruleDraftMode);
  const ruleScopeOptions = projectId
    ? [
        { value: "project", label: t("secRulesScopeProject") },
        { value: "global", label: t("secRulesScopeGlobal") },
      ]
    : [{ value: "global", label: t("secRulesScopeGlobal") }];

  return (
    <section
      aria-live="polite"
      aria-label={`${t("approvalRequired")}: ${current.toolTitle}`}
      className="mx-auto mb-2 w-full max-w-[760px] overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--ds-bg-composer)] shadow-[var(--ds-shadow-popover)]"
    >
      {/* Header */}
      <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 px-4 pt-3.5 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-approval)]/10 px-2.5 py-0.5 text-[11px] font-medium text-[var(--status-approval)]">
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>{t("approvalRequired")}</span>
            </span>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${riskBadgeClass}`}
            >
              {risk === "high" ? t("riskHigh") : risk === "medium" ? t("riskMedium") : t("riskLow")}
            </span>
            <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
              {current.toolKind}
            </span>
          </div>
          {queue.length > 1 && (
            <span className="rounded-full bg-[var(--status-approval)]/15 px-2.5 py-0.5 text-[11px] font-medium text-[var(--status-approval)]">
              {t("queueRemaining", { count: queue.length - 1 })}
            </span>
          )}
        </div>

        <div className="selectable-content mt-2 text-[14px] font-semibold leading-snug text-[var(--text-primary)]">
          {current.toolTitle}
        </div>

        {(workspaceName || current.reason) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--text-secondary)]">
            {workspaceName && (
              <span className="inline-flex items-center gap-1">
                <FolderGit2 className="h-3.5 w-3.5 opacity-70" />
                <span>
                  {t("workspaceLabel")}:{" "}
                  <strong className="font-medium text-[var(--text-primary)]">
                    {workspaceName}
                  </strong>
                </span>
              </span>
            )}
            {current.reason && (
              <span>
                {t("reasonLabel")}:{" "}
                <span className="text-[var(--text-primary)]">{current.reason}</span>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Body */}
      {hasBody && (
        <div className="flex flex-col gap-2.5 px-4 py-3">
          {rawPreview && (
            <div>
              {isLongPreview && (
                <button
                  type="button"
                  onClick={() => setParamsExpanded((e) => !e)}
                  className="mb-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {paramsExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  <span>{paramsExpanded ? t("hideDetails") : t("showDetails")}</span>
                </button>
              )}
              {(!isLongPreview || paramsExpanded) && (
                <pre className="selectable-content max-h-40 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3 font-mono text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                  {rawPreview}
                </pre>
              )}
            </div>
          )}

          {securityWarning && (
            <div className="rounded-xl border border-[var(--status-warning)]/35 bg-[var(--status-warning)]/10 px-3 py-2 text-[12px] text-[var(--status-warning)]">
              {securityWarning}
            </div>
          )}

          {ruleDraftMode && (
            <div className="flex flex-col gap-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--ds-tile)]/70 p-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-[var(--text-primary)]">
                  {ruleDraftMode === "allow"
                    ? t("permRuleInlineAllowTitle")
                    : t("permRuleInlineDenyTitle")}
                </span>
                <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-secondary)]">
                  {suggestedRule.toolKind}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  aria-label={t("secRulesPatternPlaceholder")}
                  autoComplete="off"
                  value={rulePattern}
                  onChange={(e) => setRulePattern(e.target.value)}
                  placeholder={t("secRulesPatternPlaceholder")}
                  className="min-w-[180px] flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text-primary)] outline-none focus-visible:border-[var(--accent-neutral)] focus-visible:ring-2 focus-visible:ring-[var(--accent-neutral)]/25"
                />
                <ThemedSelect
                  ariaLabel={t("secRulesScopeGlobal")}
                  value={ruleScope}
                  options={ruleScopeOptions}
                  onChange={(next) => setRuleScope(next as PermissionRuleScope)}
                  triggerClassName="rounded-md px-2.5 py-1.5 text-[11.5px]"
                />
                <button
                  type="button"
                  disabled={savingRule || !rulePattern.trim()}
                  onClick={() => void handleSaveRuleAndRespond()}
                  className={`rounded-md px-3 py-1.5 text-[11.5px] font-medium transition-opacity disabled:opacity-50 ${
                    ruleDraftMode === "deny"
                      ? "bg-[var(--status-error)] text-[var(--status-contrast)] hover:opacity-90"
                      : "bg-[var(--accent-neutral)] text-[var(--accent-contrast)] hover:opacity-90"
                  }`}
                >
                  {savingRule
                    ? t("loading")
                    : ruleDraftMode === "allow"
                      ? t("permRuleConfirmAllow")
                      : t("permRuleConfirmDeny")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--ds-tile)]/45 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => openRuleDraft("allow")}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
              ruleDraftMode === "allow"
                ? "border-[var(--status-success)]/60 bg-[var(--status-success)]/15 text-[var(--status-success)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            }`}
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            <span>{t("permRememberAllowBtn")}</span>
          </button>
          <button
            type="button"
            onClick={() => openRuleDraft("deny")}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
              ruleDraftMode === "deny"
                ? "border-[var(--status-error)]/60 bg-[var(--status-error)]/15 text-[var(--status-error)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--status-error)]/40 hover:text-[var(--status-error)]"
            }`}
          >
            <Ban className="h-3.5 w-3.5" />
            <span>{t("permRememberDenyBtn")}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onRespond(current.requestId, "deny")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--status-error)]/30 bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--status-error)] transition-colors hover:bg-[var(--status-error)]/10"
          >
            <X className="h-3.5 w-3.5" />
            <span>{t("deny")}</span>
          </button>
          <button
            type="button"
            onClick={() => onRespond(current.requestId, "allow_session")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--ds-tile)]"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{t("allowSession")}</span>
          </button>
          <button
            type="button"
            onClick={() => onRespond(current.requestId, "allow_once")}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90"
          >
            <Check className="h-3.5 w-3.5" />
            <span>{t("allowOnce")}</span>
          </button>
        </div>
      </div>
    </section>
  );
}

export function AskToolCard({
  queue,
  onRespond,
}: {
  queue: PendingAskRequest[];
  onRespond: (requestId: string, optionIds: string[], customAnswer?: string) => void;
}) {
  const { t } = useTranslation();
  const current = queue[0];
  const draft = useAppStore((s) =>
    current ? s.askDraftsByRequestId[current.requestId] : undefined,
  );
  const setAskDraft = useAppStore((s) => s.setAskDraft);
  const customInputRef = useRef<HTMLInputElement>(null);

  const useCustom = draft?.useCustom ?? (current ? current.options.length === 0 : false);
  useEffect(() => {
    if (useCustom) {
      customInputRef.current?.focus();
    }
  }, [useCustom]);

  useEffect(() => {
    if (!current) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        onRespond(current.requestId, []);
        return;
      }

      if (!useCustom && e.key >= "1" && e.key <= "9") {
        const idx = Number.parseInt(e.key, 10) - 1;
        const opt = current.options[idx];
        if (!opt) return;
        e.preventDefault();
        if (current.multiSelect) {
          const prev = draft?.selected ?? [];
          const next = prev.includes(opt.optionId)
            ? prev.filter((id) => id !== opt.optionId)
            : [...prev, opt.optionId];
          setAskDraft(current.requestId, { selected: next });
        } else {
          onRespond(current.requestId, [opt.optionId]);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [current, draft?.selected, onRespond, setAskDraft, useCustom]);

  if (!current) return null;

  const selected = draft?.selected ?? [];
  const customText = draft?.customText ?? "";

  const toggleOption = (optionId: string) => {
    if (current.multiSelect) {
      const next = selected.includes(optionId)
        ? selected.filter((id) => id !== optionId)
        : [...selected, optionId];
      setAskDraft(current.requestId, { selected: next });
    } else {
      onRespond(current.requestId, [optionId]);
    }
  };

  const trimmedCustom = customText.trim();
  const canSubmit = current.multiSelect
    ? selected.length > 0 || (useCustom && trimmedCustom.length > 0)
    : useCustom
      ? trimmedCustom.length > 0
      : selected.length > 0;

  const submitAnswer = () => {
    if (!canSubmit) return;
    if (current.multiSelect) {
      onRespond(
        current.requestId,
        selected,
        useCustom && trimmedCustom ? trimmedCustom : undefined,
      );
    } else if (useCustom) {
      onRespond(current.requestId, [], trimmedCustom);
    } else {
      onRespond(current.requestId, selected);
    }
  };

  const shortcutMax = Math.min(current.options.length, 9);
  const selectedTotal = selected.length + (useCustom && trimmedCustom.length > 0 ? 1 : 0);

  return (
    <section
      aria-live="polite"
      aria-label={`${current.multiSelect ? t("askCardEyebrowMulti") : t("askCardEyebrowSingle")}: ${current.title}`}
      className="mx-auto mb-2 w-full max-w-[760px] overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--ds-bg-composer)] shadow-[var(--ds-shadow-popover)]"
    >
      {/* Header */}
      <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 px-4 pt-3.5 pb-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-approval)]/10 px-2.5 py-0.5 text-[11px] font-medium text-[var(--status-approval)]">
            <HelpCircle className="h-3.5 w-3.5" />
            <span>
              {current.multiSelect ? t("askCardEyebrowMulti") : t("askCardEyebrowSingle")}
            </span>
          </span>
          {queue.length > 1 && (
            <span className="rounded-full bg-[var(--status-approval)]/15 px-2 py-0.5 text-[11px] font-medium text-[var(--status-approval)]">
              {t("queueRemaining", { count: queue.length - 1 })}
            </span>
          )}
        </div>

        <div className="selectable-content mt-2 text-[14px] font-semibold leading-snug text-[var(--text-primary)]">
          {current.title}
        </div>
        {current.prompt !== current.title && (
          <p className="selectable-content mt-1 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
            {current.prompt}
          </p>
        )}
      </div>

      {/* Options */}
      <div className="flex max-h-[min(340px,38dvh)] flex-col gap-2 overflow-y-auto px-4 py-3">
        {current.options.map((opt, idx) => {
          const isPicked = current.multiSelect
            ? selected.includes(opt.optionId)
            : !useCustom && selected.includes(opt.optionId);
          const parsed = parseAskOptionLabel(opt.label);
          return (
            <button
              key={opt.optionId}
              type="button"
              aria-pressed={isPicked}
              onClick={() => toggleOption(opt.optionId)}
              className={`group flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                isPicked
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] text-[var(--text-primary)]"
                  : parsed.recommended
                    ? "border-[var(--status-approval)]/30 bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--ds-tile)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--ds-tile)]"
              }`}
            >
              {current.multiSelect ? (
                <span
                  aria-hidden="true"
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-md border transition-colors ${
                    isPicked
                      ? "border-[var(--accent-neutral)] bg-[var(--accent-neutral)] text-[var(--accent-contrast)]"
                      : "border-[var(--border-strong)] bg-transparent group-hover:border-[var(--text-secondary)]"
                  }`}
                >
                  {isPicked && <Check className="h-3 w-3 stroke-[2.5]" />}
                </span>
              ) : (
                <span
                  aria-hidden="true"
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border font-mono text-[11px] font-medium transition-colors ${
                    isPicked
                      ? "border-[var(--accent-neutral)] bg-[var(--accent-neutral)] text-[var(--accent-contrast)]"
                      : parsed.recommended
                        ? "border-[var(--status-approval)]/40 bg-[var(--status-approval)]/10 text-[var(--status-approval)]"
                        : "border-[var(--border-subtle)] bg-[var(--ds-tile)] text-[var(--text-muted)] group-hover:border-[var(--border-strong)] group-hover:text-[var(--text-primary)]"
                  }`}
                >
                  {idx < 9 ? idx + 1 : "•"}
                </span>
              )}

              <span className="flex min-w-0 flex-1 flex-col items-start">
                <span className="flex w-full items-center gap-2">
                  <span className="text-[13px] font-medium leading-snug text-[var(--text-primary)]">
                    {parsed.text}
                  </span>
                  {parsed.recommended && (
                    <span className="shrink-0 rounded-full border border-[var(--status-success)]/30 bg-[var(--status-success)]/10 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[var(--status-success)]">
                      {t("askRecommendedBadge")}
                    </span>
                  )}
                </span>
                {opt.description && (
                  <span className="mt-0.5 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                    {opt.description}
                  </span>
                )}
              </span>

              {!current.multiSelect && (
                <span aria-hidden="true" className="shrink-0 text-[var(--text-muted)]">
                  {isPicked ? (
                    <Check className="h-4 w-4 text-[var(--text-primary)]" />
                  ) : (
                    <ChevronRight className="h-4 w-4 opacity-0 transition-[transform,opacity] group-hover:translate-x-0.5 group-hover:opacity-100" />
                  )}
                </span>
              )}
            </button>
          );
        })}

        {/* Custom answer option */}
        <div
          className={`rounded-xl border px-3.5 py-2.5 transition-colors ${
            useCustom
              ? "border-solid border-[var(--accent-neutral)]/50 bg-[var(--ds-tile)]/70"
              : "border-dashed border-[var(--border-subtle)] bg-transparent hover:border-[var(--border-strong)] hover:bg-[var(--ds-tile)]/60"
          }`}
        >
          <button
            type="button"
            aria-pressed={useCustom}
            onClick={() =>
              setAskDraft(
                current.requestId,
                current.multiSelect
                  ? { useCustom: !useCustom }
                  : { useCustom: !useCustom, selected: [] },
              )
            }
            className="flex w-full items-center gap-2.5 text-left text-[13px] font-medium text-[var(--text-primary)]"
          >
            {current.multiSelect ? (
              <span
                aria-hidden="true"
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-md border transition-colors ${
                  useCustom
                    ? "border-[var(--accent-neutral)] bg-[var(--accent-neutral)] text-[var(--accent-contrast)]"
                    : "border-[var(--border-strong)] bg-transparent"
                }`}
              >
                {useCustom && <Check className="h-3 w-3 stroke-[2.5]" />}
              </span>
            ) : (
              <PenLine className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
            )}
            <span
              className={useCustom ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]"}
            >
              {t("askCustomOption")}
            </span>
          </button>
          {useCustom && (
            <input
              ref={customInputRef}
              type="text"
              value={customText}
              onChange={(e) => setAskDraft(current.requestId, { customText: e.target.value })}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Enter" && canSubmit) {
                  e.preventDefault();
                  submitAnswer();
                }
              }}
              placeholder={t("askCustomPlaceholder")}
              className="mt-2.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-neutral)]"
            />
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--ds-tile)]/45 px-4 py-2.5">
        <span className="text-[11px] text-[var(--text-muted)]">
          {current.multiSelect
            ? t("askShortcutHintMulti", { count: selectedTotal })
            : shortcutMax > 0
              ? t("askShortcutHintSingle", { max: shortcutMax })
              : ""}
        </span>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onRespond(current.requestId, [])}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            {t("askDecline")}
          </button>

          {(current.multiSelect || useCustom) && (
            <button
              type="button"
              disabled={!canSubmit}
              onClick={submitAnswer}
              className="rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {t("askSubmit")}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

export function PlanApprovalBar({
  approval,
  defaultPermissionMode,
  onResolve,
}: {
  approval: PlanApproval;
  defaultPermissionMode: PermissionMode;
  onResolve: (
    approvalId: string,
    decision: "approved" | "rejected",
    permissionMode?: PermissionMode,
  ) => void;
}) {
  const { t } = useTranslation();
  const [execPerm, setExecPerm] = useState<PermissionMode>(defaultPermissionMode);
  const [showPlan, setShowPlan] = useState(false);

  useEffect(() => {
    if (approval.id) {
      setExecPerm(defaultPermissionMode);
    }
  }, [defaultPermissionMode, approval.id]);

  const execStateLabel =
    approval.executionState === "queued"
      ? t("planExecQueued")
      : approval.executionState === "running"
        ? t("planExecRunning")
        : approval.executionState === "completed"
          ? t("planExecCompleted")
          : approval.executionState === "interrupted"
            ? t("planExecInterrupted")
            : null;

  if (approval.status !== "pending") {
    const statusLabel =
      approval.status === "approved"
        ? t("planApproved")
        : approval.status === "rejected"
          ? t("planRejected")
          : t("planInterrupted");
    return (
      <div className="my-2 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] text-xs text-[var(--text-secondary)]">
        <button
          type="button"
          onClick={() => setShowPlan((v) => !v)}
          className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {showPlan ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            )}
            <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[var(--text-primary)]">
              {t("planVersionBadge", { version: approval.version ?? 1 })}
            </span>
            <span className="truncate">
              {t("modePlan")}:{" "}
              <strong className="text-[var(--text-primary)]">{approval.title}</strong>
            </span>
            {approval.artifactSha256 && (
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {t("planArtifactHash", { hash: approval.artifactSha256.slice(0, 8) })}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {execStateLabel && (
              <span
                className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                  approval.executionState === "completed"
                    ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                    : approval.executionState === "running" || approval.executionState === "queued"
                      ? "bg-[var(--status-running)]/15 text-[var(--status-running)]"
                      : "bg-[var(--status-warning)]/15 text-[var(--status-warning)]"
                }`}
              >
                {execStateLabel}
              </span>
            )}
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                approval.status === "approved"
                  ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                  : approval.status === "rejected"
                    ? "bg-[var(--status-error)]/15 text-[var(--status-error)]"
                    : "bg-[var(--status-warning)]/15 text-[var(--status-warning)]"
              }`}
            >
              {statusLabel}
            </span>
          </div>
        </button>
        {showPlan && (
          <div className="max-h-72 overflow-y-auto border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4 py-3 text-[13px]">
            {approval.artifactRelPath && (
              <div className="mb-2 font-mono text-[10.5px] text-[var(--text-muted)]">
                {approval.artifactRelPath}
              </div>
            )}
            <MarkdownRenderer content={approval.planMarkdown} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto mb-2 w-full max-w-[760px] overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--ds-bg-composer)] shadow-[var(--ds-shadow-popover)]">
      {/* Header */}
      <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 px-4 pt-3.5 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-approval)]/10 px-2.5 py-0.5 text-[11px] font-medium text-[var(--status-approval)]">
              <FileText className="h-3.5 w-3.5" />
              <span>{t("planReady")}</span>
            </span>
            <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--ds-tile)] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[var(--text-primary)]">
              {t("planVersionBadge", { version: approval.version ?? 1 })}
            </span>
            {approval.artifactSha256 && (
              <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                {t("planArtifactHash", { hash: approval.artifactSha256.slice(0, 8) })}
              </span>
            )}
          </div>
          {approval.planMarkdown && (
            <button
              type="button"
              onClick={() => setShowPlan((s) => !s)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              {showPlan ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>{showPlan ? t("planHideContent") : t("planViewContent")}</span>
            </button>
          )}
        </div>

        {approval.title && (
          <div className="selectable-content mt-2 text-[14px] font-semibold leading-snug text-[var(--text-primary)]">
            {approval.title}
          </div>
        )}
      </div>

      {/* Body */}
      {showPlan && approval.planMarkdown && (
        <div className="px-4 py-3">
          <div className="max-h-[min(360px,42dvh)] overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3.5">
            <MarkdownRenderer content={approval.planMarkdown} />
          </div>
        </div>
      )}

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--border-subtle)] bg-[var(--ds-tile)]/45 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium text-[var(--text-muted)]">
            {t("planExecMode")}
          </span>
          <div
            role="radiogroup"
            aria-label={t("planExecMode")}
            className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]"
          >
            {(
              [
                ["ask", "permAsk"],
                ["accept-edits", "permAcceptEdits"],
                ["auto", "permAuto"],
                ["full-access", "permFullAccess"],
              ] as Array<[PermissionMode, string]>
            ).map(([perm, key]) => (
              // biome-ignore lint/a11y/useSemanticElements: styled segmented control; a button with role="radio" + aria-checked is the WAI-ARIA radio-group pattern for custom controls
              <button
                key={perm}
                type="button"
                role="radio"
                aria-checked={execPerm === perm}
                onClick={() => setExecPerm(perm)}
                className={`rounded-[5px] px-2 py-1 transition-colors ${
                  execPerm === perm
                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {t(key)}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onResolve(approval.id, "rejected")}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            {t("rejectPlan")}
          </button>
          <button
            type="button"
            onClick={() => onResolve(approval.id, "approved", execPerm)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] transition-opacity hover:opacity-90"
          >
            <Check className="h-3.5 w-3.5" />
            <span>{t("approvePlan")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function PlanHistoryPanel({ approvals }: { approvals: PlanApproval[] }) {
  const { t } = useTranslation();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  if (approvals.length === 0) return null;

  const selected =
    approvals.find((a) => a.id === selectedId) ?? approvals[approvals.length - 1] ?? null;

  const formatPlanStatus = (status: PlanApproval["status"]) =>
    status === "approved"
      ? t("planApproved")
      : status === "rejected"
        ? t("planRejected")
        : status === "interrupted"
          ? t("planInterrupted")
          : t("planPending");

  const formatExecState = (state: PlanApproval["executionState"]) =>
    state === "queued"
      ? t("planExecQueued")
      : state === "running"
        ? t("planExecRunning")
        : state === "completed"
          ? t("planExecCompleted")
          : state === "interrupted"
            ? t("planExecInterrupted")
            : null;

  return (
    <div className="text-xs">
      <div className="mb-2.5 flex flex-wrap gap-1.5">
        {approvals.map((item) => {
          const execLabel = formatExecState(item.executionState);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelectedId(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] ${
                selected?.id === item.id
                  ? "border-[var(--accent-neutral)] bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
              }`}
            >
              <span className="font-mono">
                {t("planVersionBadge", { version: item.version ?? 1 })}
              </span>
              <span>{formatPlanStatus(item.status)}</span>
              {execLabel && <span className="text-[10px] opacity-75">· {execLabel}</span>}
            </button>
          );
        })}
      </div>
      {selected && (
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
            <span className="font-mono">{selected.artifactRelPath ?? selected.title}</span>
            {selected.artifactSha256 && (
              <span className="font-mono">
                {t("planArtifactHash", { hash: selected.artifactSha256.slice(0, 12) })}
              </span>
            )}
          </div>
          <div className="max-h-64 overflow-y-auto">
            <MarkdownRenderer content={selected.planMarkdown} />
          </div>
        </div>
      )}
    </div>
  );
}

export function PlanHistoryDrawer({ approvals }: { approvals: PlanApproval[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  if (approvals.length <= 1) return null;

  return (
    <div className="my-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3.5 py-2 text-left font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
      >
        <span>{t("planHistoryTitle", { count: approvals.length })}</span>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>
      {open && (
        <div className="border-t border-[var(--border-subtle)] p-3">
          <PlanHistoryPanel approvals={approvals} />
        </div>
      )}
    </div>
  );
}
