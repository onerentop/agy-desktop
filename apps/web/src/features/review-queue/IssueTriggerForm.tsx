import type { IssueTrackerProvider } from "@agy-desktop/shared";
import { AlertTriangle, Loader2, Save, Sparkles, X } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { ThemedSelect } from "../../components/ThemedSelect.tsx";
import type { SelectOption, TriggerFormDraft } from "./reviewQueueUtils.ts";

export interface IssueTriggerFormProps {
  formDraft: TriggerFormDraft;
  setFormDraft: Dispatch<SetStateAction<TriggerFormDraft>>;
  formSaving: boolean;
  activeProjectOptions: SelectOption[];
  backendSelectOptions: SelectOption[];
  onClose: () => void;
  onSave: () => void;
}

export function IssueTriggerForm({
  formDraft,
  setFormDraft,
  formSaving,
  activeProjectOptions,
  backendSelectOptions,
  onClose,
  onSave,
}: IssueTriggerFormProps) {
  return (
    <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--ds-tile)] p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <Sparkles className="h-4 w-4 text-[var(--status-warning)]" />
          <span>{formDraft.id ? "编辑 Issue 自动触发器" : "新建 Issue 自动触发器"}</span>
        </div>
        <button
          type="button"
          aria-label="关闭触发器表单"
          onClick={onClose}
          className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <ThemedSelect
          label="所属项目"
          value={formDraft.projectId}
          disabled={Boolean(formDraft.id)}
          options={
            activeProjectOptions.length > 0
              ? activeProjectOptions
              : [{ value: "", label: "请先添加项目" }]
          }
          onChange={(val) => setFormDraft((d) => ({ ...d, projectId: val }))}
        />

        <label className="flex flex-col gap-1 text-xs">
          <span className="text-[var(--text-secondary)]">规则名称</span>
          <input
            type="text"
            value={formDraft.name}
            onChange={(e) => setFormDraft((d) => ({ ...d, name: e.target.value }))}
            placeholder="例如：自动修复 bug 标签工单"
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
        </label>

        <ThemedSelect
          label="工单来源 (Provider)"
          value={formDraft.provider}
          disabled={Boolean(formDraft.id)}
          options={[
            { value: "github", label: "GitHub Issues" },
            { value: "linear", label: "Linear" },
          ]}
          onChange={(val) => setFormDraft((d) => ({ ...d, provider: val as IssueTrackerProvider }))}
        />

        <ThemedSelect
          label="执行后端"
          value={formDraft.backendId}
          options={backendSelectOptions}
          onChange={(val) => setFormDraft((d) => ({ ...d, backendId: val }))}
        />

        <label className="flex flex-col gap-1 text-xs">
          <span className="text-[var(--text-secondary)]">标签过滤（逗号分隔）</span>
          <input
            type="text"
            value={formDraft.labelFilterText}
            onChange={(e) => setFormDraft((d) => ({ ...d, labelFilterText: e.target.value }))}
            placeholder="bug, auto-fix, p1"
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="text-[var(--text-secondary)]">指派人过滤（可选）</span>
          <input
            type="text"
            value={formDraft.assigneeFilter}
            onChange={(e) => setFormDraft((d) => ({ ...d, assigneeFilter: e.target.value }))}
            placeholder="留空则不限指派人"
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="text-[var(--text-secondary)]">轮询间隔（秒，最小 30）</span>
          <input
            type="number"
            min={30}
            max={86400}
            value={formDraft.pollIntervalSeconds}
            onChange={(e) =>
              setFormDraft((d) => ({
                ...d,
                pollIntervalSeconds: Number.parseInt(e.target.value, 10) || 300,
              }))
            }
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="text-[var(--text-secondary)]">最大并发数（1 - 10）</span>
          <input
            type="number"
            min={1}
            max={10}
            value={formDraft.maxConcurrentRuns}
            onChange={(e) =>
              setFormDraft((d) => ({
                ...d,
                maxConcurrentRuns: Number.parseInt(e.target.value, 10) || 2,
              }))
            }
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
        </label>
      </div>

      {/* Automation Switches */}
      <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
          <div>
            <div className="text-xs font-medium text-[var(--text-primary)]">自动跑 Checks</div>
            <div className="text-[11px] text-[var(--text-muted)]">
              任务完成后自动运行项目检查脚本
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="自动跑 Checks"
            aria-checked={formDraft.autoRunChecks}
            onClick={() => setFormDraft((d) => ({ ...d, autoRunChecks: !d.autoRunChecks }))}
            className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
              formDraft.autoRunChecks ? "bg-[var(--status-success)]" : "bg-[var(--border-strong)]"
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[var(--status-contrast)] transition-transform ${
                formDraft.autoRunChecks ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        <div className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-medium text-[var(--text-primary)]">自动提 Draft PR</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                检查通过后自动推送并创建草稿 PR
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="自动提 Draft PR"
              aria-checked={formDraft.autoCreateDraftPr}
              onClick={() =>
                setFormDraft((d) => ({
                  ...d,
                  autoCreateDraftPr: !d.autoCreateDraftPr,
                }))
              }
              className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                formDraft.autoCreateDraftPr
                  ? "bg-[var(--status-warning)]"
                  : "bg-[var(--border-strong)]"
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[var(--status-contrast)] transition-transform ${
                  formDraft.autoCreateDraftPr ? "translate-x-4" : "translate-x-0"
                }`}
              />
            </button>
          </div>
          {formDraft.autoCreateDraftPr && (
            <div className="flex items-start gap-1.5 rounded-md bg-[var(--status-warning)]/10 px-2 py-1 text-[10.5px] text-[var(--status-warning)]">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              <span>
                安全提示：开启后将在后台自动推送分支并创建 Draft
                PR，请确认仓库分支保护与凭据权限受控。
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Custom Prompt */}
      <label className="mt-3 flex flex-col gap-1 text-xs">
        <span className="text-[var(--text-secondary)]">自定义附加提示词（可选）</span>
        <textarea
          rows={3}
          value={formDraft.promptTemplate}
          onChange={(e) => setFormDraft((d) => ({ ...d, promptTemplate: e.target.value }))}
          placeholder="例如：优先补充对应单元测试，不要修改公共 API 签名…"
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
        />
      </label>

      <div className="mt-4 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          取消
        </button>
        <button
          type="button"
          disabled={formSaving}
          onClick={onSave}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-neutral)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-contrast)] hover:opacity-90 disabled:opacity-40"
        >
          {formSaving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Save className="h-3.5 w-3.5" />
          )}
          <span>{formDraft.id ? "保存修改" : "创建触发器"}</span>
        </button>
      </div>
    </div>
  );
}
