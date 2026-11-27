import type { SessionMode } from "@agy-desktop/shared";

const CODE_SEGMENT_RE = /(```[\s\S]*?```|`[^`\n]+`)/g;
const FOLLOW_UPS_COMMENT_RE = /<!--\s*FOLLOW_UPS\s*:\s*([\s\S]*?)\s*-->/gi;

/**
 * Extracts model-generated follow-up suggestions embedded as a hidden HTML protocol comment
 * (`<!-- FOLLOW_UPS: ["...", "...", "..."] -->`) outside code blocks.
 */
export function extractFollowUpSuggestions(lastAssistantText: string): string[] {
  if (!lastAssistantText?.includes("FOLLOW_UPS")) return [];

  const parts = lastAssistantText.split(CODE_SEGMENT_RE);
  let lastPayload: string | null = null;
  for (let i = 0; i < parts.length; i += 2) {
    const seg = parts[i];
    if (!seg?.includes("FOLLOW_UPS")) continue;
    FOLLOW_UPS_COMMENT_RE.lastIndex = 0;
    let m = FOLLOW_UPS_COMMENT_RE.exec(seg);
    while (m) {
      if (m[1]?.trim()) {
        lastPayload = m[1].trim();
      }
      m = FOLLOW_UPS_COMMENT_RE.exec(seg);
    }
  }

  if (!lastPayload) return [];

  let candidates: unknown[] = [];
  try {
    const parsed = JSON.parse(lastPayload);
    if (Array.isArray(parsed)) {
      candidates = parsed;
    }
  } catch {
    // Tolerate single-quoted arrays or minor formatting quirks from models
    const bracketMatch = /\[[\s\S]*\]/.exec(lastPayload);
    if (bracketMatch) {
      try {
        const parsed = JSON.parse(bracketMatch[0].replace(/'/g, '"'));
        if (Array.isArray(parsed)) candidates = parsed;
      } catch {
        // ignore unparseable payload
      }
    }
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of candidates) {
    if (typeof item !== "string") continue;
    const cleaned = item.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 3) break;
  }
  return out;
}

export function generateFollowUpSuggestions(
  lastAssistantText: string,
  sessionMode: SessionMode,
  locale: "zh-CN" | "en-US",
): string[] {
  const trimmed = lastAssistantText.trim();
  if (!trimmed) return [];

  const isZh = locale === "zh-CN";
  const lower = trimmed.toLowerCase();
  const suggestions: string[] = [];

  if (sessionMode === "plan") {
    suggestions.push(
      isZh ? "进一步细化边界条件和风险回滚方案" : "Refine edge cases and rollback plan",
      isZh ? "补充需要新增或修改的单元测试清单" : "List the unit tests to add or update",
    );
  } else if (/error|failed|exception|bug|traceback|panic|错误|失败|异常/i.test(lower)) {
    suggestions.push(
      isZh ? "解释根本原因并给出彻底修复方案" : "Explain the root cause and fix it thoroughly",
      isZh ? "为这个问题补充回归单元测试" : "Add a regression test for this issue",
      isZh ? "检查代码库中是否还有同类隐患" : "Audit the codebase for similar issues",
    );
  } else if (/```|diff|modified|created|updated|implemented|实现|修改|重构/i.test(lower)) {
    suggestions.push(
      isZh ? "运行测试与类型检查验证改动" : "Run tests and typecheck to verify changes",
      isZh ? "审查刚才改动的边界条件和潜在缺陷" : "Review the changes for edge cases or bugs",
      isZh ? "整理一份简洁的改动摘要与提交信息" : "Draft a concise summary and commit message",
    );
  } else {
    suggestions.push(
      isZh ? "基于以上分析直接开始实现" : "Proceed to implement based on this analysis",
      isZh ? "给出关键步骤的代码示例" : "Show concrete code examples for the key steps",
      isZh ? "列出最关键的 3 个风险点" : "Highlight the top 3 risks to watch out for",
    );
  }

  return suggestions.slice(0, 3);
}
