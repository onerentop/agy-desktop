import {
  buildVisualRenderSrcDoc,
  enforceVisualHtmlCsp,
  VISUAL_RENDER_SANDBOX_CSP,
} from "@agy-desktop/shared";

export const GENUI_SANDBOX_CSP = VISUAL_RENDER_SANDBOX_CSP;

/**
 * Strips any untrusted `<meta http-equiv="Content-Security-Policy">` tags from HTML
 * and unconditionally injects the application-enforced CSP policy.
 */
export function enforceHtmlCsp(html: string, cspPolicy: string = GENUI_SANDBOX_CSP): string {
  return enforceVisualHtmlCsp(html, cspPolicy);
}

export function isGenUiLanguage(lang: string): boolean {
  const normalized = lang.trim().toLowerCase();
  return normalized === "html:viz" || normalized === "viz" || normalized === "svg";
}

export function buildGenUiSrcDoc(
  rawCode: string,
  lang: string,
  isDark: boolean,
  frameId: string,
): string {
  const normalized = lang.trim().toLowerCase();
  const isSvg = normalized === "svg";
  return buildVisualRenderSrcDoc(rawCode, { isDark, frameId, isSvg });
}
