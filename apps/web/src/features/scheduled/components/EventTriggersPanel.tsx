import type {
  BotEventTrigger,
  BotEventTriggerKind,
  MemoryBotProfile,
  Project,
} from "@agy-desktop/shared";
import {
  Check,
  Copy,
  Eye,
  FolderOpen,
  KeyRound,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Webhook,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../../stores/appStore.ts";
import { copyTextToClipboard } from "../../projects/index.ts";

interface EventTriggersPanelProps {
  bots: readonly MemoryBotProfile[];
  projects: readonly Project[];
}

export function EventTriggersPanel({ bots, projects }: EventTriggersPanelProps) {
  const { i18n } = useTranslation();
  const isZh = (i18n.resolvedLanguage ?? i18n.language ?? "zh-CN").toLowerCase().startsWith("zh");
  const showToast = useAppStore((s) => s.showToast);

  const [triggers, setTriggers] = useState<BotEventTrigger[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creatingNew, setCreatingNew] = useState(false);

  const [name, setName] = useState("");
  const [kind, setKind] = useState<BotEventTriggerKind>("webhook");
  const [botId, setBotId] = useState(bots[0]?.id ?? "default");
  const [projectId, setProjectId] = useState<string>("");
  const [promptTemplate, setPromptTemplate] = useState("");
  const [watchPath, setWatchPath] = useState("");
  const [watchPattern, setWatchPattern] = useState(".md,.json,.log");
  const [cooldownSec, setCooldownSec] = useState(30);
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [firingId, setFiringId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [revealedSecret, setRevealedSecret] = useState<{
    triggerId: string;
    secret: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [lanBaseUrl, setLanBaseUrl] = useState<string>("http://127.0.0.1:4899");

  const loadTriggers = useCallback(async () => {
    setLoading(true);
    try {
      const [list, lanStatus] = await Promise.all([
        window.agyDesktop.eventTriggers.list(),
        window.agyDesktop.lanWebUi.getStatus().catch(() => null),
      ]);
      setTriggers(list);
      if (lanStatus?.urls?.[0]) {
        setLanBaseUrl(lanStatus.urls[0].replace(/\/+$/, ""));
      } else if (lanStatus?.port) {
        setLanBaseUrl(`http://127.0.0.1:${lanStatus.port}`);
      }
      setSelectedId((prev) => {
        if (prev && list.some((t: BotEventTrigger) => t.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadTriggers();
  }, [loadTriggers]);

  const selectedTrigger = useMemo(
    () => (creatingNew ? null : (triggers.find((t) => t.id === selectedId) ?? null)),
    [creatingNew, triggers, selectedId],
  );

  useEffect(() => {
    if (!selectedTrigger) return;
    setName(selectedTrigger.name);
    setKind(selectedTrigger.kind);
    setBotId(selectedTrigger.botId);
    setProjectId(selectedTrigger.projectId ?? "");
    setPromptTemplate(selectedTrigger.promptTemplate);
    setWatchPath(selectedTrigger.watchPath ?? "");
    setWatchPattern(selectedTrigger.watchPattern ?? "");
    setCooldownSec(selectedTrigger.cooldownSec ?? 30);
    setEnabled(selectedTrigger.enabled);
    setConfirmDelete(false);
  }, [selectedTrigger]);

  const startNew = (initialKind: BotEventTriggerKind = "webhook") => {
    setCreatingNew(true);
    setSelectedId(null);
    setConfirmDelete(false);
    setRevealedSecret(null);
    setName("");
    setKind(initialKind);
    setBotId(bots[0]?.id ?? "default");
    setProjectId("");
    setPromptTemplate(
      initialKind === "webhook"
        ? isZh
          ? "收到外部 Webhook 事件，请分析负载并仅在需要人工处理时给出简短行动建议（正常事件请回复 NO_REPLY）：\n{{payload}}"
          : "Analyze the incoming webhook payload. Reply ONLY with `NO_REPLY` if routine, otherwise summarize action items:\n{{payload}}"
        : isZh
          ? "检测到本地文件变更：{{file}}\n请检查变更内容；若无异常请仅回复 NO_REPLY，有风险请给出处理建议。"
          : "Local file changed: {{file}}\nInspect the change. Reply `NO_REPLY` if benign, otherwise summarize findings.",
    );
    setWatchPath("");
    setWatchPattern(".md,.json,.log");
    setCooldownSec(30);
    setEnabled(true);
  };

  const handleSave = async (rotateSecret = false) => {
    if (!name.trim() || !promptTemplate.trim()) {
      showToast(isZh ? "请填写名称与提示词模板" : "Name and prompt template are required", "error");
      return;
    }
    if (kind === "file_watch" && !watchPath.trim()) {
      showToast(isZh ? "请选择或填写本地监控路径" : "Watch path is required", "error");
      return;
    }
    setSaving(true);
    try {
      const res = await window.agyDesktop.eventTriggers.upsert({
        ...(selectedTrigger ? { id: selectedTrigger.id } : {}),
        name: name.trim(),
        kind,
        botId,
        projectId: projectId || null,
        promptTemplate: promptTemplate.trim(),
        watchPath: kind === "file_watch" ? watchPath.trim() : "",
        watchPattern: kind === "file_watch" ? watchPattern.trim() : "",
        cooldownSec: Math.max(1, Math.min(86400, Number(cooldownSec) || 30)),
        enabled,
        ...(rotateSecret && kind === "webhook"
          ? { webhookSecret: `agy_wh_${crypto.randomUUID().replace(/-/g, "")}` }
          : {}),
      });
      setCreatingNew(false);
      await loadTriggers();
      setSelectedId(res.trigger.id);
      if (res.plainSecret) {
        setRevealedSecret({ triggerId: res.trigger.id, secret: res.plainSecret });
      }
      showToast(
        rotateSecret
          ? isZh
            ? "Webhook 密钥已轮换，请及时复制保存"
            : "Webhook secret rotated"
          : isZh
            ? "事件触发器已保存"
            : "Event trigger saved",
        "success",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (trigger: BotEventTrigger) => {
    try {
      await window.agyDesktop.eventTriggers.upsert({
        id: trigger.id,
        name: trigger.name,
        kind: trigger.kind,
        botId: trigger.botId,
        projectId: trigger.projectId ?? null,
        promptTemplate: trigger.promptTemplate,
        watchPath: trigger.watchPath ?? "",
        watchPattern: trigger.watchPattern ?? "",
        cooldownSec: trigger.cooldownSec,
        enabled: !trigger.enabled,
      });
      await loadTriggers();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleTestFire = async (triggerId: string) => {
    setFiringId(triggerId);
    try {
      const res = await window.agyDesktop.eventTriggers.testFire({ id: triggerId });
      await loadTriggers();
      if (!res.ok) {
        showToast(res.error || "Trigger execution failed", "error");
      } else if (res.status === "silent") {
        showToast(
          isZh
            ? "测试完成：Bot 返回 NO_REPLY（已静默抑制通知）"
            : "Test completed: NO_REPLY (silent)",
          "info",
        );
      } else {
        showToast(isZh ? "测试触发成功，已生成结论与通知" : "Test trigger succeeded", "success");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setFiringId(null);
    }
  };

  const handleDelete = async () => {
    if (!selectedTrigger) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    try {
      await window.agyDesktop.eventTriggers.delete(selectedTrigger.id);
      setConfirmDelete(false);
      setRevealedSecret(null);
      await loadTriggers();
      showToast(isZh ? "事件触发器已删除" : "Event trigger deleted", "info");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
      showToast(isZh ? "已复制到剪贴板" : "Copied to clipboard", "success");
    }
  };

  const activeWebhookUrl = selectedTrigger
    ? `${lanBaseUrl}/api/webhooks/bot/${selectedTrigger.id}`
    : null;
  const activeSecret =
    selectedTrigger && revealedSecret?.triggerId === selectedTrigger.id
      ? revealedSecret.secret
      : null;

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* Left list */}
      <div className="flex w-80 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3.5 py-2.5">
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            {isZh ? `事件触发器 (${triggers.length})` : `Event Triggers (${triggers.length})`}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void loadTriggers()}
              title={isZh ? "刷新" : "Refresh"}
              className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => startNew("webhook")}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-neutral)] px-2 py-1 text-[11px] font-medium text-[var(--accent-contrast)] hover:opacity-90"
            >
              <Plus className="h-3 w-3" />
              <span>{isZh ? "新建" : "New"}</span>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {loading && triggers.length === 0 ? (
            <div className="flex items-center justify-center py-10 text-xs text-[var(--text-muted)]">
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              <span>{isZh ? "加载中…" : "Loading…"}</span>
            </div>
          ) : triggers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-center">
              <p className="text-xs font-medium text-[var(--text-primary)]">
                {isZh ? "尚未配置事件触发器" : "No event triggers yet"}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                {isZh
                  ? "支持 GitHub / Sentry / 业务 Webhook 推送，或监控本地文件夹变更自动唤醒指定 Bot。"
                  : "Wake a Bot automatically from external webhooks or local file changes."}
              </p>
              <div className="mt-3 flex justify-center gap-2">
                <button
                  type="button"
                  onClick={() => startNew("webhook")}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <Webhook className="h-3 w-3" />
                  <span>Webhook</span>
                </button>
                <button
                  type="button"
                  onClick={() => startNew("file_watch")}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <Eye className="h-3 w-3" />
                  <span>{isZh ? "文件监控" : "File Watch"}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {triggers.map((trig) => {
                const isSelected = !creatingNew && trig.id === selectedId;
                const bot = bots.find((b) => b.id === trig.botId);
                return (
                  <div
                    key={trig.id}
                    className={`rounded-xl border px-3 py-2.5 transition-colors ${
                      isSelected
                        ? "border-[var(--border-strong)] bg-[var(--bg-active)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setCreatingNew(false);
                          setSelectedId(trig.id);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        {trig.kind === "webhook" ? (
                          <Webhook className="h-3.5 w-3.5 shrink-0 text-[var(--status-accent)]" />
                        ) : (
                          <Eye className="h-3.5 w-3.5 shrink-0 text-[var(--status-running)]" />
                        )}
                        <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                          {trig.name}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleEnabled(trig)}
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                          trig.enabled
                            ? "bg-[var(--status-success)]/15 text-[var(--status-success)]"
                            : "bg-[var(--bg-hover)] text-[var(--text-muted)]"
                        }`}
                      >
                        {trig.enabled ? (isZh ? "启用" : "ON") : isZh ? "停用" : "OFF"}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingNew(false);
                        setSelectedId(trig.id);
                      }}
                      className="mt-1 flex w-full items-center justify-between text-left text-[10.5px] text-[var(--text-muted)]"
                    >
                      <span className="truncate">
                        {bot?.name ?? trig.botId} ·{" "}
                        {trig.kind === "webhook" ? "Webhook" : isZh ? "文件监控" : "File Watch"}
                      </span>
                      <span>
                        {trig.triggerCount ?? 0} {isZh ? "次" : "runs"}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right editor */}
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto p-5">
        {!creatingNew && !selectedTrigger ? (
          <div className="flex flex-1 flex-col items-center justify-center text-center text-xs text-[var(--text-muted)]">
            <Webhook className="mb-2 h-8 w-8 opacity-40" />
            <p>
              {isZh
                ? "从左侧选择一个触发器，或点击「新建」开始配置。"
                : "Select or create an event trigger."}
            </p>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                {creatingNew
                  ? isZh
                    ? "新建事件触发器"
                    : "New Event Trigger"
                  : selectedTrigger?.name}
              </h2>
              {selectedTrigger && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={firingId === selectedTrigger.id}
                    onClick={() => void handleTestFire(selectedTrigger.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                  >
                    {firingId === selectedTrigger.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5 text-[var(--status-success)]" />
                    )}
                    <span>{isZh ? "模拟测试" : "Test Fire"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete()}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--status-error)] hover:bg-[var(--status-error)]/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>
                      {confirmDelete ? (isZh ? "确认删除" : "Confirm") : isZh ? "删除" : "Delete"}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {selectedTrigger && selectedTrigger.kind === "webhook" && activeWebhookUrl && (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                    {isZh ? "Webhook 调用端点 (POST)" : "Webhook Endpoint (POST)"}
                  </span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave(true)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <KeyRound className="h-3 w-3" />
                    <span>{isZh ? "轮换密钥" : "Rotate Secret"}</span>
                  </button>
                </div>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <code className="min-w-0 flex-1 truncate rounded-lg bg-[var(--bg-canvas)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)]">
                    {activeWebhookUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopy("url", activeWebhookUrl)}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  >
                    {copiedKey === "url" ? (
                      <Check className="h-3 w-3 text-[var(--status-success)]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{isZh ? "复制" : "Copy"}</span>
                  </button>
                </div>
                <p className="mt-1.5 text-[10.5px] text-[var(--text-muted)]">
                  {isZh
                    ? "支持 Header `X-AGY-Webhook-Secret: <secret>`、`Authorization: Bearer <secret>` 或 `X-Hub-Signature-256: sha256=<hmac>`。"
                    : "Supports `X-AGY-Webhook-Secret`, `Authorization: Bearer`, or `X-Hub-Signature-256` HMAC-SHA256."}
                </p>

                {activeSecret && (
                  <div className="mt-2.5 rounded-lg border border-[var(--status-warning)]/40 bg-[var(--status-warning)]/10 p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[var(--text-primary)]">
                        {isZh ? "一次性明文密钥（关闭后不再显示）" : "One-time Secret (copy now)"}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy("secret", activeSecret)}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-primary)]"
                      >
                        {copiedKey === "secret" ? (
                          <Check className="h-3 w-3 text-[var(--status-success)]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{isZh ? "复制密钥" : "Copy Secret"}</span>
                      </button>
                    </div>
                    <code className="mt-1 block break-all font-mono text-[11px] text-[var(--text-primary)]">
                      {activeSecret}
                    </code>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="event-trigger-name"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  {isZh ? "触发器名称" : "Trigger Name"}
                </label>
                <input
                  id="event-trigger-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={
                    isZh ? "如：Sentry 告警巡检 / 日报目录监听" : "e.g. CI Alert / Docs Watcher"
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
              </div>

              <div>
                <label
                  htmlFor="event-trigger-kind"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  {isZh ? "触发类型" : "Trigger Kind"}
                </label>
                <select
                  id="event-trigger-kind"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as BotEventTriggerKind)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                >
                  <option value="webhook">Webhook (HTTP POST)</option>
                  <option value="file_watch">
                    {isZh ? "本地文件变更监控 (File Watch)" : "Local File Watch"}
                  </option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="event-trigger-bot"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  {isZh ? "执行 Bot" : "Target Bot"}
                </label>
                <select
                  id="event-trigger-bot"
                  value={botId}
                  onChange={(e) => setBotId(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                >
                  {bots.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="event-trigger-project"
                  className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  {isZh ? "关联项目（可选）" : "Project (Optional)"}
                </label>
                <select
                  id="event-trigger-project"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                >
                  <option value="">
                    {isZh ? "无（通用非代码 Bot 会话）" : "None (General Bot Session)"}
                  </option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {kind === "file_watch" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label
                      htmlFor="event-trigger-watch-path"
                      className="text-xs font-medium text-[var(--text-secondary)]"
                    >
                      {isZh ? "监控目录或文件路径" : "Watch Path"}
                    </label>
                    <button
                      type="button"
                      onClick={async () => {
                        const dir = await window.agyDesktop.projects
                          .pickDirectory()
                          .catch(() => null);
                        if (dir) setWatchPath(dir);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-[var(--status-accent)] hover:underline"
                    >
                      <FolderOpen className="h-3 w-3" />
                      <span>{isZh ? "选择目录" : "Pick Folder"}</span>
                    </button>
                  </div>
                  <input
                    id="event-trigger-watch-path"
                    type="text"
                    value={watchPath}
                    onChange={(e) => setWatchPath(e.target.value)}
                    placeholder="D:\workspace\inbox"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="event-trigger-watch-pattern"
                    className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    {isZh
                      ? "文件名过滤（逗号分隔，留空监控全部）"
                      : "File Pattern (comma-separated)"}
                  </label>
                  <input
                    id="event-trigger-watch-pattern"
                    type="text"
                    value={watchPattern}
                    onChange={(e) => setWatchPattern(e.target.value)}
                    placeholder=".md,.json,.log"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  />
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="event-trigger-prompt"
                className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
              >
                {isZh
                  ? "Prompt 模板（可用变量：{{payload}}、{{file}}、{{event}}、{{timestamp}}）"
                  : "Prompt Template ({{payload}}, {{file}}, {{event}}, {{timestamp}})"}
              </label>
              <textarea
                id="event-trigger-prompt"
                rows={4}
                value={promptTemplate}
                onChange={(e) => setPromptTemplate(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-4">
                <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <span>{isZh ? "冷却时间（秒）" : "Cooldown (sec)"}</span>
                  <input
                    type="number"
                    min={1}
                    max={86400}
                    value={cooldownSec}
                    onChange={(e) => setCooldownSec(Number(e.target.value) || 30)}
                    className="w-20 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--text-primary)]"
                  />
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-[var(--status-accent)]"
                  />
                  <span>{isZh ? "启用触发器" : "Enabled"}</span>
                </label>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave(false)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-4 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{isZh ? "保存触发器" : "Save Trigger"}</span>
              </button>
            </div>

            {selectedTrigger?.lastSummary && (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>
                    {isZh ? "最近执行状态：" : "Last Status: "}
                    <strong className="text-[var(--text-primary)]">
                      {selectedTrigger.lastStatus ?? "—"}
                    </strong>
                  </span>
                  {selectedTrigger.lastTriggeredAt && (
                    <span>{new Date(selectedTrigger.lastTriggeredAt).toLocaleString()}</span>
                  )}
                </div>
                <p className="mt-1.5 whitespace-pre-wrap text-[var(--text-secondary)]">
                  {selectedTrigger.lastSummary}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
