import type {
  BotSandboxPolicy,
  McpServer,
  ModelOption,
  PermissionMode,
  SkillEntry,
} from "@agy-desktop/shared";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  FolderOpen,
  Loader2,
  Pin,
  Plug,
  Plus,
  Shield,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

export interface BotSecurityDraft {
  maxPermissionMode: PermissionMode | null;
  allowBuiltinMcp: boolean;
  sandboxPolicy: BotSandboxPolicy;
  pinnedNotes: string[];
  knowledgePaths: string[];
}

export const DEFAULT_BOT_SECURITY_DRAFT: BotSecurityDraft = {
  maxPermissionMode: null,
  allowBuiltinMcp: true,
  sandboxPolicy: "inherit",
  pinnedNotes: [],
  knowledgePaths: [],
};

export interface BotCapabilitiesFieldsProps {
  idPrefix: string;
  backendId: string | null;
  onBackendIdChange: (next: string | null) => void;
  modelId: string | null;
  onModelIdChange: (next: string | null) => void;
  enabledMcpServers: string[] | null;
  onEnabledMcpServersChange: (next: string[] | null) => void;
  enabledSkills: string[] | null;
  onEnabledSkillsChange: (next: string[] | null) => void;
  security?: BotSecurityDraft;
  onSecurityChange?: (next: BotSecurityDraft) => void;
}

const EMPTY_MODELS: ModelOption[] = [];

export function BotCapabilitiesFields({
  idPrefix,
  backendId,
  onBackendIdChange,
  modelId,
  onModelIdChange,
  enabledMcpServers,
  onEnabledMcpServersChange,
  enabledSkills,
  onEnabledSkillsChange,
  security,
  onSecurityChange,
}: BotCapabilitiesFieldsProps) {
  const { i18n } = useTranslation();
  const isZh = (i18n.resolvedLanguage ?? i18n.language ?? "zh-CN").toLowerCase().startsWith("zh");

  const backends = useAppStore((s) => s.backends);
  const backendModels = useAppStore((s) => s.backendModels);
  const models = useAppStore((s) => s.models);
  const cachedModels = useAppStore((s) => s.config.cachedModels);

  const hasCustomScope = enabledMcpServers !== null || enabledSkills !== null;
  const [scopeOpen, setScopeOpen] = useState(hasCustomScope);
  const hasCustomSecurity = Boolean(
    security &&
      (security.maxPermissionMode !== null ||
        !security.allowBuiltinMcp ||
        security.sandboxPolicy !== "inherit" ||
        security.pinnedNotes.length > 0 ||
        (security.knowledgePaths?.length ?? 0) > 0),
  );
  const [securityOpen, setSecurityOpen] = useState(hasCustomSecurity);
  const [knowledgeInput, setKnowledgeInput] = useState("");
  const [loadingTools, setLoadingTools] = useState(false);
  const [mcpList, setMcpList] = useState<McpServer[]>([]);
  const [skillList, setSkillList] = useState<SkillEntry[]>([]);
  const [toolsLoaded, setToolsLoaded] = useState(false);

  useEffect(() => {
    if (hasCustomScope) {
      setScopeOpen(true);
    }
  }, [hasCustomScope]);

  useEffect(() => {
    if (!scopeOpen || toolsLoaded) return;
    let active = true;
    setLoadingTools(true);
    void Promise.all([
      window.agyDesktop.mcp.list(undefined).catch(() => [] as McpServer[]),
      window.agyDesktop.skills.list(null).catch(() => [] as SkillEntry[]),
    ])
      .then(([mcps, skills]) => {
        if (!active) return;
        setMcpList(mcps);
        setSkillList(skills);
        setToolsLoaded(true);
      })
      .finally(() => {
        if (active) setLoadingTools(false);
      });
    return () => {
      active = false;
    };
  }, [scopeOpen, toolsLoaded]);

  const availableModels = useMemo<ModelOption[]>(() => {
    if (backendId) {
      const forBackend = backendModels[backendId];
      if (forBackend && forBackend.length > 0) return forBackend;
    }
    if (models.length > 0) return models;
    if (cachedModels.length > 0) return cachedModels;
    return EMPTY_MODELS;
  }, [backendId, backendModels, models, cachedModels]);

  const modelOptionMissing = useMemo(
    () => Boolean(modelId && !availableModels.some((m) => m.id === modelId)),
    [availableModels, modelId],
  );

  const uniqueMcpNames = useMemo(() => {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const srv of mcpList) {
      const n = srv.name.trim();
      if (!n) continue;
      const lower = n.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      names.push(n);
    }
    if (enabledMcpServers) {
      for (const n of enabledMcpServers) {
        const trimmed = n.trim();
        if (!trimmed) continue;
        const lower = trimmed.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          names.push(trimmed);
        }
      }
    }
    return names;
  }, [mcpList, enabledMcpServers]);

  const uniqueSkillNames = useMemo(() => {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const sk of skillList) {
      const n = sk.name.trim();
      if (!n) continue;
      const lower = n.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      names.push(n);
    }
    if (enabledSkills) {
      for (const n of enabledSkills) {
        const trimmed = n.trim();
        if (!trimmed) continue;
        const lower = trimmed.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          names.push(trimmed);
        }
      }
    }
    return names;
  }, [skillList, enabledSkills]);

  const handleBackendChange = (nextVal: string) => {
    const nextBackendId = nextVal || null;
    onBackendIdChange(nextBackendId);
    if (modelId && nextBackendId) {
      const nextCatalog = backendModels[nextBackendId];
      if (nextCatalog && nextCatalog.length > 0 && !nextCatalog.some((m) => m.id === modelId)) {
        onModelIdChange(null);
      }
    }
  };

  const toggleMcp = (name: string) => {
    if (enabledMcpServers === null) {
      onEnabledMcpServersChange([name]);
      return;
    }
    const lower = name.toLowerCase();
    const exists = enabledMcpServers.some((item) => item.toLowerCase() === lower);
    if (exists) {
      onEnabledMcpServersChange(enabledMcpServers.filter((item) => item.toLowerCase() !== lower));
    } else {
      onEnabledMcpServersChange([...enabledMcpServers, name]);
    }
  };

  const toggleSkill = (name: string) => {
    if (enabledSkills === null) {
      onEnabledSkillsChange([name]);
      return;
    }
    const lower = name.toLowerCase();
    const exists = enabledSkills.some((item) => item.toLowerCase() === lower);
    if (exists) {
      onEnabledSkillsChange(enabledSkills.filter((item) => item.toLowerCase() !== lower));
    } else {
      onEnabledSkillsChange([...enabledSkills, name]);
    }
  };

  const scopeBadgeText = useMemo(() => {
    const parts: string[] = [];
    if (enabledMcpServers !== null) {
      parts.push(`MCP ${enabledMcpServers.length}`);
    }
    if (enabledSkills !== null) {
      parts.push(`Skills ${enabledSkills.length}`);
    }
    return parts.join(" · ");
  }, [enabledMcpServers, enabledSkills]);

  return (
    <div className="flex flex-col gap-2.5">
      {/* Dedicated Engine & Model */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-primary)]">
          <Cpu className="h-3.5 w-3.5 text-[var(--status-accent)]" />
          <span>{isZh ? "专属引擎与模型（可选）" : "Dedicated Engine & Model (Optional)"}</span>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label
              htmlFor={`${idPrefix}-backend`}
              className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
            >
              {isZh ? "专属引擎 (Backend)" : "Engine (Backend)"}
            </label>
            <select
              id={`${idPrefix}-backend`}
              value={backendId ?? ""}
              onChange={(e) => handleBackendChange(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            >
              <option value="">{isZh ? "跟随全局默认" : "Follow global default"}</option>
              {backends.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
              {backendId && !backends.some((b) => b.id === backendId) && (
                <option value={backendId}>{backendId}</option>
              )}
            </select>
          </div>

          <div>
            <label
              htmlFor={`${idPrefix}-model`}
              className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
            >
              {isZh ? "专属模型 (Model)" : "Model"}
            </label>
            <select
              id={`${idPrefix}-model`}
              value={modelId ?? ""}
              onChange={(e) => onModelIdChange(e.target.value || null)}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            >
              <option value="">{isZh ? "跟随全局默认" : "Follow global default"}</option>
              {availableModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
              {modelOptionMissing && modelId && <option value={modelId}>{modelId}</option>}
            </select>
          </div>
        </div>
      </div>

      {/* Collapsible MCP & Skills Allowlist */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
        <button
          type="button"
          onClick={() => setScopeOpen((prev) => !prev)}
          aria-expanded={scopeOpen}
          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
        >
          <span className="inline-flex items-center gap-1.5">
            {scopeOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>
              {isZh
                ? "工具与技能范围（默认不限制）"
                : "Tools & Skills Scope (Unrestricted by default)"}
            </span>
          </span>
          {scopeBadgeText ? (
            <span className="rounded-full border border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] px-2 py-px text-[10px] font-medium text-[var(--status-accent)]">
              {scopeBadgeText}
            </span>
          ) : (
            <span className="text-[10px] text-[var(--text-muted)]">
              {isZh ? "全部允许" : "All allowed"}
            </span>
          )}
        </button>

        {scopeOpen && (
          <div className="flex flex-col gap-3 border-t border-[var(--border-subtle)] px-3 py-2.5">
            {loadingTools ? (
              <div className="flex items-center gap-1.5 py-2 text-[11px] text-[var(--text-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{isZh ? "正在加载 MCP 与技能列表…" : "Loading MCP servers & skills…"}</span>
              </div>
            ) : (
              <>
                {/* MCP Allowlist */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)]">
                      <Plug className="h-3 w-3 text-[var(--text-muted)]" />
                      <span>{isZh ? "MCP 服务器" : "MCP Servers"}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => onEnabledMcpServersChange(null)}
                      aria-pressed={enabledMcpServers === null}
                      className={`rounded-full border px-2 py-px text-[10.5px] font-medium transition-colors ${
                        enabledMcpServers === null
                          ? "border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] text-[var(--status-accent)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {isZh ? "全部允许（默认）" : "Allow all (default)"}
                    </button>
                  </div>
                  {uniqueMcpNames.length === 0 ? (
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {isZh ? "暂无已配置的用户 MCP 服务器" : "No user MCP servers configured"}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {uniqueMcpNames.map((name) => {
                        const selected = Boolean(
                          enabledMcpServers?.some(
                            (item) => item.toLowerCase() === name.toLowerCase(),
                          ),
                        );
                        return (
                          <button
                            key={name}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => toggleMcp(name)}
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                              selected
                                ? "border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] font-medium text-[var(--status-accent)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {selected && <Check className="h-3 w-3 shrink-0" />}
                            <span className="max-w-[160px] truncate">{name}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Skills Allowlist */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)]">
                      <Sparkles className="h-3 w-3 text-[var(--text-muted)]" />
                      <span>{isZh ? "技能 (Skills)" : "Skills"}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => onEnabledSkillsChange(null)}
                      aria-pressed={enabledSkills === null}
                      className={`rounded-full border px-2 py-px text-[10.5px] font-medium transition-colors ${
                        enabledSkills === null
                          ? "border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] text-[var(--status-accent)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {isZh ? "全部允许（默认）" : "Allow all (default)"}
                    </button>
                  </div>
                  {uniqueSkillNames.length === 0 ? (
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {isZh ? "暂无已安装的技能" : "No skills installed"}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {uniqueSkillNames.map((name) => {
                        const selected = Boolean(
                          enabledSkills?.some((item) => item.toLowerCase() === name.toLowerCase()),
                        );
                        return (
                          <button
                            key={name}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => toggleSkill(name)}
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                              selected
                                ? "border-[var(--status-accent-border)] bg-[var(--status-accent-soft)] font-medium text-[var(--status-accent)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {selected && <Check className="h-3 w-3 shrink-0" />}
                            <span className="max-w-[160px] truncate">{name}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
      {/* Collapsible Security Boundaries & Offline L1 Pinned Notes */}
      {security && onSecurityChange && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          <button
            type="button"
            onClick={() => setSecurityOpen((prev) => !prev)}
            aria-expanded={securityOpen}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
          >
            <span className="inline-flex items-center gap-1.5">
              {securityOpen ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
              )}
              <Shield className="h-3.5 w-3.5 shrink-0 text-[var(--status-accent)]" />
              <span>
                {isZh
                  ? "安全边界与离线 L1 置顶便签"
                  : "Security Boundaries & Offline L1 Pinned Notes"}
              </span>
            </span>
            <span className="text-[10px] text-[var(--text-muted)]">
              {security.sandboxPolicy === "read-only"
                ? isZh
                  ? "只读模式"
                  : "Read-only"
                : security.maxPermissionMode
                  ? `≤ ${security.maxPermissionMode}`
                  : security.pinnedNotes.length > 0
                    ? `L1 · ${security.pinnedNotes.length}`
                    : isZh
                      ? "默认"
                      : "Default"}
            </span>
          </button>

          {securityOpen && (
            <div className="flex flex-col gap-2.5 border-t border-[var(--border-subtle)] px-3 py-2.5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor={`${idPrefix}-max-perm`}
                    className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    {isZh ? "权限上限（不可越权）" : "Permission Ceiling"}
                  </label>
                  <select
                    id={`${idPrefix}-max-perm`}
                    value={security.maxPermissionMode ?? ""}
                    disabled={security.sandboxPolicy === "read-only"}
                    onChange={(e) =>
                      onSecurityChange({
                        ...security,
                        maxPermissionMode: (e.target.value || null) as PermissionMode | null,
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] disabled:opacity-55"
                  >
                    <option value="">{isZh ? "跟随会话（不限制）" : "Inherit session"}</option>
                    <option value="ask">{isZh ? "仅询问 (ask)" : "Ask only (ask)"}</option>
                    <option value="accept-edits">
                      {isZh ? "最高自动改文件 (accept-edits)" : "Up to accept-edits"}
                    </option>
                    <option value="auto">{isZh ? "最高自动执行 (auto)" : "Up to auto"}</option>
                    <option value="full-access">
                      {isZh ? "允许完全控制 (full-access)" : "Up to full-access"}
                    </option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor={`${idPrefix}-sandbox`}
                    className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    {isZh ? "工作区隔离策略" : "Workspace Sandbox Policy"}
                  </label>
                  <select
                    id={`${idPrefix}-sandbox`}
                    value={security.sandboxPolicy}
                    onChange={(e) =>
                      onSecurityChange({
                        ...security,
                        sandboxPolicy: e.target.value as BotSandboxPolicy,
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  >
                    <option value="inherit">{isZh ? "跟随项目默认" : "Inherit default"}</option>
                    <option value="read-only">
                      {isZh ? "只读顾问（强制权限上限 ask）" : "Read-only advisor (clamps to ask)"}
                    </option>
                    <option value="worktree">
                      {isZh ? "偏好隔离 Worktree 分支" : "Prefer isolated Worktree"}
                    </option>
                  </select>
                </div>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={security.allowBuiltinMcp}
                  onChange={(e) =>
                    onSecurityChange({ ...security, allowBuiltinMcp: e.target.checked })
                  }
                  className="h-3.5 w-3.5 rounded accent-[var(--status-accent)]"
                />
                <span>
                  {isZh
                    ? "允许访问内置 agy-browser（关闭后彻底隔离浏览器 / SSH / Computer Use）"
                    : "Allow built-in agy-browser MCP (disable to isolate browser / SSH / Computer Use)"}
                </span>
              </label>

              <div>
                <label
                  htmlFor={`${idPrefix}-pinned-notes`}
                  className="mb-1 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  <Pin className="h-3 w-3 text-[var(--text-muted)]" />
                  <span>
                    {isZh
                      ? "Bot 离线 L1 置顶便签（每行 1 条，远端 Hindsight 断网时依然 100% 注入）"
                      : "Bot Offline L1 Pinned Notes (1 per line, always injected even offline)"}
                  </span>
                </label>
                <textarea
                  id={`${idPrefix}-pinned-notes`}
                  rows={3}
                  value={security.pinnedNotes.join("\n")}
                  onChange={(e) =>
                    onSecurityChange({
                      ...security,
                      pinnedNotes: e.target.value
                        .split(/\r?\n/)
                        .map((line) => line.trim())
                        .filter(Boolean)
                        .slice(0, 12),
                    })
                  }
                  placeholder={
                    isZh
                      ? "例如：\n始终结论先行，代码路径保留原文\n禁止未经确认执行 git push 或删除文件"
                      : "e.g.\nAlways lead with conclusions\nNever run destructive commands without approval"
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label
                    htmlFor={`${idPrefix}-knowledge-input`}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    <BookOpen className="h-3 w-3 text-[var(--text-muted)]" />
                    <span>
                      {isZh
                        ? "专属本地知识库挂载（.md / .txt / .pdf / .json / .csv 按需检索引用）"
                        : "Mounted Local Knowledge Base (.md / .txt / .pdf / .json / .csv)"}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={async () => {
                      const picked = await window.agyDesktop.projects
                        .pickDirectory()
                        .catch(() => null);
                      if (!picked) return;
                      const current = security.knowledgePaths ?? [];
                      if (current.includes(picked) || current.length >= 16) return;
                      onSecurityChange({
                        ...security,
                        knowledgePaths: [...current, picked],
                      });
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>{isZh ? "选择目录" : "Pick Folder"}</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <input
                    id={`${idPrefix}-knowledge-input`}
                    type="text"
                    value={knowledgeInput}
                    onChange={(e) => setKnowledgeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        const trimmed = knowledgeInput.trim();
                        if (!trimmed) return;
                        const current = security.knowledgePaths ?? [];
                        if (!current.includes(trimmed) && current.length < 16) {
                          onSecurityChange({
                            ...security,
                            knowledgePaths: [...current, trimmed],
                          });
                        }
                        setKnowledgeInput("");
                      }
                    }}
                    placeholder={
                      isZh
                        ? "粘贴本地文件夹或文档路径后回车添加，如 D:\\docs\\product-specs"
                        : "Paste a local folder or file path and press Enter..."
                    }
                    className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = knowledgeInput.trim();
                      if (!trimmed) return;
                      const current = security.knowledgePaths ?? [];
                      if (!current.includes(trimmed) && current.length < 16) {
                        onSecurityChange({
                          ...security,
                          knowledgePaths: [...current, trimmed],
                        });
                      }
                      setKnowledgeInput("");
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{isZh ? "添加" : "Add"}</span>
                  </button>
                </div>

                {(security.knowledgePaths?.length ?? 0) > 0 && (
                  <div className="mt-1.5 flex flex-col gap-1">
                    {(security.knowledgePaths ?? []).map((kp) => (
                      <div
                        key={kp}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1"
                      >
                        <span className="truncate font-mono text-[10.5px] text-[var(--text-secondary)]">
                          {kp}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onSecurityChange({
                              ...security,
                              knowledgePaths: (security.knowledgePaths ?? []).filter(
                                (item) => item !== kp,
                              ),
                            })
                          }
                          aria-label={isZh ? "移除知识库路径" : "Remove knowledge path"}
                          className="shrink-0 rounded p-0.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
