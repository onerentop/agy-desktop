import type { PreviewConsoleEntry, PreviewPickedElement } from "@agy-desktop/shared";

/**
 * Formats a visually picked DOM element from the built-in Preview browser into a crisp,
 * high-signal context block ready to insert into the Composer.
 */
export function formatPickedElementPrompt(el: PreviewPickedElement): string {
  const styleEntries = Object.entries(el.styles)
    .filter(([, v]) => Boolean(v && v !== "none" && v !== "0px" && v !== "rgba(0, 0, 0, 0)")) // design-lint-ignore: computed transparent check
    .map(([k, v]) => `${k}: ${v}`);

  const lines: string[] = [
    `[Preview 选中元素] ${el.url}`,
    `- Selector: \`${el.selector || el.tag}\``,
    `- Size: ${el.rect.width}×${el.rect.height}px @ (${el.rect.x}, ${el.rect.y})`,
  ];
  if (el.text) {
    lines.push(`- Text: "${el.text}"`);
  }
  if (styleEntries.length > 0) {
    lines.push(`- Styles: ${styleEntries.join("; ")}`);
  }
  if (el.outerHtmlSnippet) {
    lines.push("```html", el.outerHtmlSnippet, "```");
  }
  lines.push("请帮我定位并调整这个 UI 元素：");
  return lines.join("\n");
}

/**
 * Formats captured console errors/warnings from the built-in Preview browser into an
 * actionable debugging prompt for the active agent.
 */
export function formatConsoleErrorsPrompt(
  url: string,
  entries: ReadonlyArray<PreviewConsoleEntry>,
): string {
  if (entries.length === 0) return "";
  const errors = entries.filter((e) => e.level === "error");
  const list = (errors.length > 0 ? errors : entries).slice(-12);
  const lines: string[] = [
    `请排查并修复预览页面（${url || "Preview"}）中捕获的以下前端控制台错误：`,
    "",
  ];
  list.forEach((item, idx) => {
    const loc = item.sourceId ? ` (${item.sourceId}${item.line ? `:${item.line}` : ""})` : "";
    lines.push(`${idx + 1}. [${item.level.toUpperCase()}] ${item.message}${loc}`);
  });
  return lines.join("\n");
}
