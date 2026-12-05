import { Sparkles, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

interface ReleaseEntry {
  version: string;
  date: string;
  zhHighlights: string[];
  enHighlights: string[];
}

const RELEASES: ReleaseEntry[] = [
  {
    version: "v0.9.0",
    date: "2026-11",
    zhHighlights: [
      "局域网 WebUI 远端控制面：本地 SVG 二维码 + 6 位一次性配对码 + SSE 实时流与远程权限审批",
      "语音交互与实时语音悬浮胶囊：支持 Web Speech / 自定义 Whisper STT、全双工语音对话与 Barge-in 打断",
      "SSH 远程主机管理与工作区绑定：严格防注入参数构建、连通性探测、远端目录浏览与 SSH 徽章",
      "Windows 兼容 Computer Use 安全引擎：Rust 进程硬黑名单、自我目标防护、限时限步租约与紧急停止",
      "全局体验打磨：任务栏未读数字角标、侧边栏会话悬浮预览卡、工作面板标签右键菜单与版本更新日志",
    ],
    enHighlights: [
      "LAN WebUI Remote Control Plane: local SVG QR pairing, 6-digit one-time code, live SSE stream & remote approvals",
      "Voice Dictation & Live Voice Pill: Web Speech + custom Whisper STT, hands-free dialogue, TTS & Barge-in interrupt",
      "SSH Remote Hosts & Remote Workspaces: anti-injection SSH args, live probe, remote dir browser & SSH badges",
      "Windows-Compatible Computer Use Safety Engine: Rust hard process blacklist, Self-Target Guard, lease budgets & Emergency Stop",
      "Global UX Polish: taskbar unread badge icon, sidebar session hover card, work panel tab context menu & release notes",
    ],
  },
  {
    version: "v0.8.0",
    date: "2026-10",
    zhHighlights: [
      "网络代理引擎（System / Direct / Custom HTTP·HTTPS·SOCKS5）与一键连通性检测",
      "Argon2id + AES-256-GCM 加密配置金库 (.agyvault) 与 AWS SigV4 S3/R2/MinIO 云同步",
      "应用数据目录热迁移（WAL 检查点校验）与全自动脱敏安全审计日志、分类诊断日志包",
      "定时自动化月历视图、项目过滤与运行统计仪表盘",
    ],
    enHighlights: [
      "Network Proxy Engine (System / Direct / Custom HTTP·HTTPS·SOCKS5) with live connectivity test",
      "Argon2id + AES-256-GCM Encrypted Config Vault (.agyvault) & AWS SigV4 S3/R2/MinIO sync",
      "Safe Application Data Directory relocation with WAL checkpointing, redacted Security Audit Log & Diagnostics bundle",
      "Scheduled Automation monthly calendar view, project filtering & run statistics",
    ],
  },
  {
    version: "v0.7.0",
    date: "2026-09",
    zhHighlights: [
      "独立项目工作台、Git URL 一键克隆、本地开发工具联动启动与多标签内置浏览器热重载",
      "首次启动引导向导与 .zip / .piplug 插件包安全安装、本地插件目录与个人笔记",
      "自定义执行模式、持久化 Todos 与后台进程停靠栏、Mermaid / Gen-UI 沙箱预览",
    ],
    enHighlights: [
      "Dedicated Projects Workbench, Git URL clone, local IDE/terminal launcher & multi-tab Preview with hot reload",
      "First-run Onboarding Guide, secure .zip / .piplug plugin installation, built-in catalog & personal notes",
      "Custom Execution Modes, persistent Todos & Background Tasks dock, Mermaid & Gen-UI sandbox preview",
    ],
  },
];

export function ReleaseNotesDialog() {
  const { t } = useTranslation();
  const open = useAppStore((s) => s.releaseNotesOpen);
  const setOpen = useAppStore((s) => s.setReleaseNotesOpen);
  const locale = useAppStore((s) => s.config.locale);

  if (!open) return null;

  const isZh = locale === "zh-CN";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("releaseNotesTitle")}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <button
        type="button"
        aria-label={t("close")}
        onClick={() => setOpen(false)}
        className="fixed inset-0 cursor-default bg-[var(--bg-scrim)] backdrop-blur-xs"
      />
      <div className="relative z-10 flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--bg-active)] text-[var(--text-primary)]">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                {t("releaseNotesTitle")}
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)]">
                {t("releaseNotesSubtitle")}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={t("close")}
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {RELEASES.map((rel) => (
            <section
              key={rel.version}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--ds-tile)] p-4"
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="rounded-md bg-[var(--bg-active)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--text-primary)]">
                  {rel.version}
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">{rel.date}</span>
              </div>
              <ul className="space-y-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                {(isZh ? rel.zhHighlights : rel.enHighlights).map((line) => (
                  <li key={line} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--text-muted)]" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
