import {
  isCloudOrchestratorModel,
  type ModelOption,
  type PermissionMode,
  type SessionMode,
} from "@agy-desktop/shared";
import {
  Camera,
  Check,
  FileText,
  Image as ImageIcon,
  Lock,
  Search,
  Shield,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";

const MODE_OPTIONS: Array<{ value: SessionMode; label: string; desc: string }> = [
  { value: "agent", label: "Agent", desc: "自主分析、编辑文件并执行命令" },
  { value: "plan", label: "Plan", desc: "先产出完整实施计划，审批后再动手" },
  { value: "goal", label: "Goal", desc: "面向目标持续推进，直到达成验收" },
];

const PERMISSION_OPTIONS: Array<{ value: PermissionMode; label: string; desc: string }> = [
  { value: "ask", label: "Ask", desc: "每次关键操作前向手机发起审批" },
  { value: "accept-edits", label: "Accept Edits", desc: "自动允许改文件，命令仍需审批" },
  { value: "auto", label: "Auto", desc: "自动放行常规操作，高风险仍拦截" },
  { value: "full-access", label: "Full Access", desc: "完全放行（需桌面端开启远程授权）" },
];

export function AttachmentPickerSheet({
  open,
  onClose,
  onPickGallery,
  onPickCamera,
  onPickDocument,
}: {
  open: boolean;
  onClose: () => void;
  onPickGallery: () => void;
  onPickCamera: () => void;
  onPickDocument: () => void;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭附件菜单"
        onClick={onClose}
        className="animate-fade-in fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-label="添加附件"
        className="safe-pb relative z-10 w-full rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 pb-4 pt-2.5 shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-subtle)]" />
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[15px] font-bold text-[var(--text-primary)]">添加附件</span>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onPickGallery();
            }}
            className="flex flex-col items-center gap-2 rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-4 transition active:scale-95"
          >
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]">
              <ImageIcon className="h-5 w-5" />
            </span>
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">相册图片</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onPickCamera();
            }}
            className="flex flex-col items-center gap-2 rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-4 transition active:scale-95"
          >
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--status-success-soft)] text-[var(--status-success-fg)]">
              <Camera className="h-5 w-5" />
            </span>
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">拍照上传</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onPickDocument();
            }}
            className="flex flex-col items-center gap-2 rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-4 transition active:scale-95"
          >
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[var(--status-warning-soft)] text-[var(--status-warning-fg)]">
              <FileText className="h-5 w-5" />
            </span>
            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">代码/文件</span>
          </button>
        </div>

        <p className="mt-3 text-center text-[11px] text-[var(--text-muted)]">
          大图自动压缩至高清 1600px，支持局域网与云端中继直传（单次最多 6 个）
        </p>
      </div>
    </div>
  );
}

export function ModePermissionSheet({
  open,
  mode,
  permissionMode,
  allowRemoteFullAccess,
  onClose,
  onChangeMode,
  onChangePermission,
}: {
  open: boolean;
  mode: SessionMode;
  permissionMode: PermissionMode;
  allowRemoteFullAccess: boolean;
  onClose: () => void;
  onChangeMode: (next: SessionMode) => void;
  onChangePermission: (next: PermissionMode) => void;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭模式与权限面板"
        onClick={onClose}
        className="animate-fade-in fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-label="会话模式与权限"
        className="safe-pb relative z-10 max-h-[82vh] w-full overflow-hidden rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[var(--border-subtle)]" />
        <div className="hairline-b flex items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[var(--accent-brand)]" />
            <span className="text-[15px] font-bold text-[var(--text-primary)]">模式与权限</span>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[calc(82vh-68px)] space-y-4 overflow-y-auto px-4 py-3.5">
          <div>
            <div className="mb-2 text-[11.5px] font-semibold text-[var(--text-muted)]">
              协作模式
            </div>
            <div className="grid grid-cols-3 gap-2">
              {MODE_OPTIONS.map((item) => {
                const selected = mode === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => onChangeMode(item.value)}
                    className={`flex flex-col items-start gap-1 rounded-[14px] border p-2.5 text-left transition active:scale-[0.98] ${
                      selected
                        ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <span
                      className={`text-[13px] font-bold ${
                        selected ? "text-[var(--accent-brand)]" : "text-[var(--text-primary)]"
                      }`}
                    >
                      {item.label}
                    </span>
                    <span className="text-[10.5px] leading-snug text-[var(--text-muted)]">
                      {item.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-[11.5px] font-semibold text-[var(--text-muted)]">
              <span>执行权限</span>
              {!allowRemoteFullAccess ? (
                <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--status-warning-fg)]">
                  <Lock className="h-3 w-3" />
                  <span>Full Access 受桌面保护</span>
                </span>
              ) : null}
            </div>
            <div className="flex flex-col gap-1.5">
              {PERMISSION_OPTIONS.map((item) => {
                const selected = permissionMode === item.value;
                const locked = item.value === "full-access" && !allowRemoteFullAccess;
                return (
                  <button
                    key={item.value}
                    type="button"
                    disabled={locked}
                    onClick={() => onChangePermission(item.value)}
                    className={`flex items-center justify-between gap-2 rounded-[13px] border px-3 py-2.5 text-left transition active:scale-[0.99] disabled:opacity-45 ${
                      selected
                        ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-[13px] font-semibold ${
                            selected ? "text-[var(--accent-brand)]" : "text-[var(--text-primary)]"
                          }`}
                        >
                          {item.label}
                        </span>
                        {locked ? <Lock className="h-3 w-3 text-[var(--text-muted)]" /> : null}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">{item.desc}</div>
                    </div>
                    {selected ? (
                      <Check className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ModelPickerSheet({
  open,
  models,
  selectedModelId,
  selectedThoughtLevel,
  onClose,
  onSelectModel,
  onSelectThoughtLevel,
}: {
  open: boolean;
  models: ModelOption[];
  selectedModelId: string;
  selectedThoughtLevel: string;
  onClose: () => void;
  onSelectModel: (modelId: string, defaultThoughtLevel?: string | null) => void;
  onSelectThoughtLevel: (level: string) => void;
}) {
  const [search, setSearch] = useState("");

  const activeModel = useMemo(
    () => models.find((m) => m.id === selectedModelId) ?? models[0] ?? null,
    [models, selectedModelId],
  );
  const isOrchestratorModel = isCloudOrchestratorModel(activeModel);
  const thoughtLevels = isOrchestratorModel ? [] : (activeModel?.thoughtLevels ?? []);

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q),
    );
  }, [models, search]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭模型选择面板"
        onClick={onClose}
        className="animate-fade-in fixed inset-0 bg-[var(--bg-scrim)] backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-label="选择模型与思考深度"
        className="safe-pb relative z-10 max-h-[82vh] w-full overflow-hidden rounded-t-[24px] border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-float)]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-[var(--border-subtle)]" />
        <div className="hairline-b flex items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-[var(--accent-brand)]" />
            <span className="text-[15px] font-bold text-[var(--text-primary)]">
              模型与思考深度
            </span>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[calc(82vh-68px)] space-y-3.5 overflow-y-auto px-4 py-3.5">
          {isOrchestratorModel ? (
            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              云端自动编排模型由 Antigravity 服务端自动调度路由与思考深度，无需单独配置思考等级。
            </div>
          ) : thoughtLevels.length > 0 ? (
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--text-muted)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent-brand)]" />
                <span>思考深度</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {thoughtLevels.map((lvl) => {
                  const active = (selectedThoughtLevel || thoughtLevels[0]?.value) === lvl.value;
                  return (
                    <button
                      key={lvl.value}
                      type="button"
                      onClick={() => onSelectThoughtLevel(lvl.value)}
                      className={`rounded-full border px-3 py-1 text-[12px] font-semibold transition active:scale-95 ${
                        active
                          ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)] text-[var(--accent-brand)]"
                          : "border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {lvl.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {models.length > 5 ? (
            <div className="flex h-9 items-center gap-2 rounded-[11px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="筛选模型…"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
              />
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            {filteredModels.length === 0 ? (
              <div className="py-6 text-center text-[12px] text-[var(--text-muted)]">
                暂无可选模型
              </div>
            ) : (
              filteredModels.map((m) => {
                const selected = (selectedModelId || activeModel?.id || "") === m.id;
                const itemIsOrch = isCloudOrchestratorModel(m);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      let nextThought: string | null | undefined;
                      if (itemIsOrch) {
                        nextThought = null;
                      } else if (m.thoughtLevels && m.thoughtLevels.length > 0) {
                        const compatible =
                          Boolean(selectedThoughtLevel) &&
                          m.thoughtLevels.some((lvl) => lvl.value === selectedThoughtLevel);
                        nextThought = compatible ? undefined : (m.thoughtLevels[0]?.value ?? null);
                      }
                      onSelectModel(m.id, nextThought);
                      onClose();
                    }}
                    className={`flex items-center justify-between gap-2 rounded-[13px] border px-3 py-2.5 text-left transition active:scale-[0.99] ${
                      selected
                        ? "border-[var(--border-accent)] bg-[var(--accent-brand-soft)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div
                        className={`truncate text-[13px] font-semibold ${
                          selected ? "text-[var(--accent-brand)]" : "text-[var(--text-primary)]"
                        }`}
                      >
                        {m.name}
                      </div>
                      {m.description ? (
                        <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                          {m.description}
                        </div>
                      ) : null}
                    </div>
                    {selected ? (
                      <Check className="h-4 w-4 shrink-0 text-[var(--accent-brand)]" />
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
