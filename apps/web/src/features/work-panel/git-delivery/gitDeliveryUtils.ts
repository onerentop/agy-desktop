import type { GitPrStatusResult, WorkspaceCheckRunItem } from "@agy-desktop/shared";

export function buildCheckFailureFixPrompt(failedChecks: WorkspaceCheckRunItem[]): string {
  const failures = failedChecks.filter((c) => c.status !== "pass");
  if (failures.length === 0) return "";
  const sections = failures.map((item) => {
    const snippet = item.output.slice(-3000).trim() || "(no output)";
    return `### Failed Check: ${item.label} (\`${item.commandPreview}\`, status=${item.status}, exit=${item.exitCode ?? "null"})\n\`\`\`\n${snippet}\n\`\`\``;
  });
  return [
    "以下合并前质量门禁（Merge Readiness Checks）未通过，请定位根因、修复代码并重新验证：",
    "",
    ...sections,
  ].join("\n");
}

export function buildPrFeedbackFixPrompt(prStatus: GitPrStatusResult): string {
  const pr = prStatus.pr;
  if (!pr) return "";
  const lines: string[] = [
    `请根据 Pull Request #${pr.number}（${pr.title}）的失败 CI 检查和评审意见逐项修复代码：`,
    "",
  ];
  const failingChecks = pr.checks.filter((c) => {
    const conc = (c.conclusion ?? "").toUpperCase();
    return conc === "FAILURE" || conc === "ERROR" || conc === "TIMED_OUT";
  });
  if (failingChecks.length > 0) {
    lines.push("### 失败的 CI Checks");
    for (const c of failingChecks) {
      lines.push(`- ${c.name}: ${c.conclusion ?? c.status}`);
    }
    lines.push("");
  }
  if (pr.feedback.length > 0) {
    lines.push("### 评审意见 (Review Comments)");
    for (const fb of pr.feedback) {
      const tag = fb.state ? ` [${fb.state}]` : "";
      lines.push(`- @${fb.author}${tag}: ${fb.body.slice(0, 800)}`);
    }
  }
  return lines.join("\n").trim();
}

export function openExternalUrlSafely(
  url: string | null | undefined,
  showToast: (message: string, kind?: "info" | "success" | "error") => void,
) {
  const trimmed = url?.trim() ?? "";
  if (!trimmed) return;
  if (!/^https?:\/\//i.test(trimmed)) {
    showToast("仅支持打开 http:// 或 https:// 外部链接", "error");
    return;
  }
  void window.agyDesktop.gitDelivery.openExternalUrl(trimmed).catch((err) => {
    showToast(err instanceof Error ? err.message : String(err), "error");
  });
}

export function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function formatTimestampShort(unixSec: number): string {
  if (!unixSec) return "";
  try {
    const d = new Date(unixSec * 1000);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  } catch {
    return "";
  }
}
