import type { McpElicitationRequest } from "@agy-desktop/shared";
import { ExternalLink, ShieldQuestion, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../stores/appStore.ts";

interface SchemaPropertyDef {
  type?: string;
  title?: string;
  description?: string;
  enum?: unknown[];
  default?: unknown;
}

function extractSchemaFields(schema: Record<string, unknown> | undefined): {
  fields: Array<{ key: string; def: SchemaPropertyDef; required: boolean }>;
} {
  if (!schema || typeof schema !== "object") return { fields: [] };
  const props = schema.properties;
  if (!props || typeof props !== "object") return { fields: [] };
  const requiredSet = new Set<string>(
    Array.isArray(schema.required)
      ? schema.required.filter((x): x is string => typeof x === "string")
      : [],
  );
  const fields: Array<{ key: string; def: SchemaPropertyDef; required: boolean }> = [];
  for (const [key, rawDef] of Object.entries(props as Record<string, unknown>)) {
    if (!rawDef || typeof rawDef !== "object") continue;
    fields.push({
      key,
      def: rawDef as SchemaPropertyDef,
      required: requiredSet.has(key),
    });
  }
  return { fields };
}

function isSafeHttpUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function McpElicitationModal() {
  const { i18n } = useTranslation();
  const isZh = i18n.language.startsWith("zh");
  const showToast = useAppStore((s) => s.showToast);

  const [queue, setQueue] = useState<McpElicitationRequest[]>([]);
  const [formValues, setFormValues] = useState<Record<string, unknown>>({});
  const [submitting, setSubmitting] = useState(false);

  const activeRequest = queue[0] ?? null;

  useEffect(() => {
    const unsub = window.agyDesktop.mcp.onElicitation?.((req) => {
      setQueue((prev) => {
        if (prev.some((item) => item.requestId === req.requestId)) return prev;
        return [...prev, req];
      });
    });
    return () => {
      unsub?.();
    };
  }, []);

  const { fields } = useMemo(
    () => extractSchemaFields(activeRequest?.schema),
    [activeRequest?.schema],
  );

  useEffect(() => {
    if (!activeRequest) {
      setFormValues({});
      return;
    }
    const defaults: Record<string, unknown> = {};
    for (const f of fields) {
      if (f.def.default !== undefined) {
        defaults[f.key] = f.def.default;
      } else if (f.def.type === "boolean") {
        defaults[f.key] = false;
      } else {
        defaults[f.key] = "";
      }
    }
    setFormValues(defaults);
  }, [activeRequest, fields]);

  if (!activeRequest) return null;

  const respond = async (action: "accept" | "decline" | "cancel") => {
    if (submitting) return;
    setSubmitting(true);
    try {
      let content: Record<string, unknown> | undefined;
      if (action === "accept" && activeRequest.mode === "form") {
        const coerced: Record<string, unknown> = {};
        for (const f of fields) {
          const raw = formValues[f.key];
          if (f.def.type === "boolean") {
            coerced[f.key] = Boolean(raw);
          } else if (f.def.type === "number" || f.def.type === "integer") {
            const num = Number(raw);
            if (f.required && !Number.isFinite(num)) {
              showToast(
                isZh ? `请填写有效的数值字段：${f.def.title ?? f.key}` : `Invalid number: ${f.key}`,
                "error",
              );
              setSubmitting(false);
              return;
            }
            if (Number.isFinite(num)) {
              coerced[f.key] = f.def.type === "integer" ? Math.round(num) : num;
            }
          } else {
            const str = typeof raw === "string" ? raw : String(raw ?? "");
            if (f.required && !str.trim()) {
              showToast(
                isZh ? `请填写必填字段：${f.def.title ?? f.key}` : `Required field: ${f.key}`,
                "error",
              );
              setSubmitting(false);
              return;
            }
            if (str !== "" || f.required) {
              coerced[f.key] = str;
            }
          }
        }
        content = coerced;
      }
      await window.agyDesktop.mcp.respondElicitation?.({
        requestId: activeRequest.requestId,
        action,
        ...(content ? { content } : {}),
      });
      setQueue((prev) => prev.filter((item) => item.requestId !== activeRequest.requestId));
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const safeUrl = isSafeHttpUrl(activeRequest.url) ? activeRequest.url : undefined;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? "MCP 交互确认" : "MCP Elicitation"}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        aria-hidden="true"
        onClick={() => void respond("cancel")}
        className="fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--ds-shadow-popover)]">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <ShieldQuestion className="h-4 w-4 shrink-0 text-[var(--status-info)]" />
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                {isZh ? "MCP 服务请求补充信息" : "MCP Server Elicitation"}
              </div>
              <div className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                {activeRequest.serverName} · {activeRequest.mode.toUpperCase()}
                {queue.length > 1 ? ` (+${queue.length - 1})` : ""}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void respond("cancel")}
            aria-label={isZh ? "取消" : "Cancel"}
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto px-4 py-3.5 text-xs">
          <p className="leading-relaxed text-[var(--text-primary)]">{activeRequest.message}</p>

          {activeRequest.mode === "url" ? (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div className="mb-1 text-[11px] font-medium text-[var(--text-secondary)]">
                {isZh ? "目标外部链接" : "Target URL"}
              </div>
              {safeUrl ? (
                <a
                  href={safeUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 break-all font-mono text-[11px] text-[var(--status-info)] underline hover:opacity-80"
                >
                  <span>{safeUrl}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              ) : (
                <div className="text-[11px] text-[var(--status-error)]">
                  {isZh ? "无效或不受信任的链接协议" : "Invalid or untrusted URL scheme"}
                </div>
              )}
            </div>
          ) : fields.length > 0 ? (
            <div className="flex flex-col gap-2.5">
              {fields.map((f) => {
                const labelText = f.def.title || f.key;
                const val = formValues[f.key];
                if (f.def.type === "boolean") {
                  return (
                    <label
                      key={f.key}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--text-primary)]">{labelText}</div>
                        {f.def.description && (
                          <div className="text-[10.5px] text-[var(--text-muted)]">
                            {f.def.description}
                          </div>
                        )}
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(val)}
                        onChange={(e) =>
                          setFormValues((prev) => ({ ...prev, [f.key]: e.target.checked }))
                        }
                        className="h-4 w-4 shrink-0 rounded accent-[var(--accent-neutral)]"
                      />
                    </label>
                  );
                }

                if (Array.isArray(f.def.enum) && f.def.enum.length > 0) {
                  return (
                    <label key={f.key} className="flex flex-col gap-1">
                      <span className="font-medium text-[var(--text-secondary)]">
                        {labelText}
                        {f.required && <span className="ml-0.5 text-[var(--status-error)]">*</span>}
                      </span>
                      <select
                        value={String(val ?? "")}
                        onChange={(e) =>
                          setFormValues((prev) => ({ ...prev, [f.key]: e.target.value }))
                        }
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                      >
                        <option value="">{isZh ? "请选择…" : "Select…"}</option>
                        {f.def.enum.map((opt) => (
                          <option key={String(opt)} value={String(opt)}>
                            {String(opt)}
                          </option>
                        ))}
                      </select>
                      {f.def.description && (
                        <span className="text-[10.5px] text-[var(--text-muted)]">
                          {f.def.description}
                        </span>
                      )}
                    </label>
                  );
                }

                return (
                  <label key={f.key} className="flex flex-col gap-1">
                    <span className="font-medium text-[var(--text-secondary)]">
                      {labelText}
                      {f.required && <span className="ml-0.5 text-[var(--status-error)]">*</span>}
                    </span>
                    <input
                      type={f.def.type === "number" || f.def.type === "integer" ? "number" : "text"}
                      value={String(val ?? "")}
                      onChange={(e) =>
                        setFormValues((prev) => ({ ...prev, [f.key]: e.target.value }))
                      }
                      placeholder={f.def.description || labelText}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                  </label>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void respond("decline")}
            className="rounded-lg border border-[var(--status-error)]/35 px-3 py-1.5 text-xs text-[var(--status-error)] hover:bg-[var(--status-error-soft)] disabled:opacity-40"
          >
            {isZh ? "拒绝" : "Decline"}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void respond("cancel")}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
          >
            {isZh ? "取消" : "Cancel"}
          </button>
          <button
            type="button"
            disabled={submitting || (activeRequest.mode === "url" && !safeUrl)}
            onClick={() => void respond("accept")}
            className="rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
          >
            {activeRequest.mode === "url"
              ? isZh
                ? "确认已完成"
                : "Confirm"
              : isZh
                ? "提交"
                : "Submit"}
          </button>
        </div>
      </div>
    </div>
  );
}
