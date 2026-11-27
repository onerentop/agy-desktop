import type { SessionMode } from "@agy-desktop/shared";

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
