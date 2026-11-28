import type { HighlighterCore, LanguageRegistration, ThemeRegistrationAny } from "shiki/core";

type LangLoader = () => Promise<{ default: LanguageRegistration[] | LanguageRegistration }>;

const LAZY_LANG_LOADERS: Record<string, LangLoader> = {
  astro: () => import("shiki/langs/astro.mjs"),
  bash: () => import("shiki/langs/bash.mjs"),
  batch: () => import("shiki/langs/batch.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cmake: () => import("shiki/langs/cmake.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  csharp: () => import("shiki/langs/csharp.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  dart: () => import("shiki/langs/dart.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  docker: () => import("shiki/langs/docker.mjs"),
  elixir: () => import("shiki/langs/elixir.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  graphql: () => import("shiki/langs/graphql.mjs"),
  groovy: () => import("shiki/langs/groovy.mjs"),
  haskell: () => import("shiki/langs/haskell.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  ini: () => import("shiki/langs/ini.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsonc: () => import("shiki/langs/jsonc.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  lua: () => import("shiki/langs/lua.mjs"),
  makefile: () => import("shiki/langs/makefile.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  nginx: () => import("shiki/langs/nginx.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  powershell: () => import("shiki/langs/powershell.mjs"),
  prisma: () => import("shiki/langs/prisma.mjs"),
  proto: () => import("shiki/langs/proto.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  scala: () => import("shiki/langs/scala.mjs"),
  scss: () => import("shiki/langs/scss.mjs"),
  shellscript: () => import("shiki/langs/shellscript.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  svelte: () => import("shiki/langs/svelte.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  typescript: () => import("shiki/langs/typescript.mjs"),
  vue: () => import("shiki/langs/vue.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
  zig: () => import("shiki/langs/zig.mjs"),
};

const LANG_ALIASES: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  sh: "bash",
  zsh: "bash",
  shell: "bash",
  console: "bash",
  ps: "powershell",
  ps1: "powershell",
  pwsh: "powershell",
  bat: "batch",
  cmd: "batch",
  py: "python",
  py3: "python",
  rs: "rust",
  yml: "yaml",
  md: "markdown",
  mdx: "markdown",
  dockerfile: "docker",
  cs: "csharp",
  "c#": "csharp",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  h: "c",
  kt: "kotlin",
  kts: "kotlin",
  rb: "ruby",
  gql: "graphql",
  protobuf: "proto",
  make: "makefile",
  mk: "makefile",
  conf: "ini",
  cfg: "ini",
  env: "ini",
  svg: "xml",
  xhtml: "html",
  htm: "html",
  json5: "jsonc",
  patch: "diff",
  golang: "go",
  ex: "elixir",
  exs: "elixir",
  hs: "haskell",
};

const PLAIN_TEXT_LANGS = new Set(["", "text", "txt", "plain", "plaintext", "log", "output"]);

const MAX_HIGHLIGHT_CODE_CHARS = 80_000;
const MAX_HIGHLIGHT_CACHE = 180;
const MAX_MERMAID_CACHE = 32;

const highlightCache = new Map<string, string>();
const mermaidCache = new Map<string, string>();

let highlighterPromise: Promise<HighlighterCore> | null = null;
const loadedLangs = new Set<string>();
const pendingLangLoads = new Map<string, Promise<boolean>>();

type MermaidApi = typeof import("mermaid").default;
let mermaidModulePromise: Promise<MermaidApi> | null = null;
let lastMermaidTheme: "dark" | "default" | null = null;

function getLru(cache: Map<string, string>, key: string): string | null {
  const hit = cache.get(key);
  if (hit === undefined) return null;
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function setLru(cache: Map<string, string>, key: string, value: string, maxEntries: number): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= maxEntries) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

/**
 * Normalizes a Markdown fence language tag to a canonical lazy-loadable Shiki language id.
 * Returns `null` when the block should stay plain text or has no registered lazy grammar.
 */
export function normalizeHighlightLanguage(rawLanguage: string | null | undefined): string | null {
  const cleaned = (rawLanguage ?? "").trim().toLowerCase();
  if (PLAIN_TEXT_LANGS.has(cleaned)) return null;
  const canonical = LANG_ALIASES[cleaned] ?? cleaned;
  return canonical in LAZY_LANG_LOADERS ? canonical : null;
}

async function getLazyHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = (async () => {
      const [{ createHighlighterCore }, { createJavaScriptRegexEngine }, darkTheme, lightTheme] =
        await Promise.all([
          import("shiki/core"),
          import("shiki/engine/javascript"),
          import("shiki/themes/github-dark-default.mjs"),
          import("shiki/themes/github-light-default.mjs"),
        ]);
      return createHighlighterCore({
        themes: [
          darkTheme.default as ThemeRegistrationAny,
          lightTheme.default as ThemeRegistrationAny,
        ],
        langs: [],
        engine: createJavaScriptRegexEngine({ forgiving: true }),
      });
    })().catch((err) => {
      highlighterPromise = null;
      throw err;
    });
  }
  return highlighterPromise;
}

async function ensureLanguageLoaded(
  highlighter: HighlighterCore,
  canonicalLang: string,
): Promise<boolean> {
  if (loadedLangs.has(canonicalLang)) return true;
  const existing = pendingLangLoads.get(canonicalLang);
  if (existing) return existing;

  const loader = LAZY_LANG_LOADERS[canonicalLang];
  if (!loader) return false;

  const loadPromise = loader()
    .then(async (mod) => {
      const reg = mod.default;
      await highlighter.loadLanguage(...(Array.isArray(reg) ? reg : [reg]));
      loadedLangs.add(canonicalLang);
      return true;
    })
    .catch(() => false)
    .finally(() => {
      pendingLangLoads.delete(canonicalLang);
    });

  pendingLangLoads.set(canonicalLang, loadPromise);
  return loadPromise;
}

/**
 * Lazily highlights a code snippet using a singleton JS-engine Shiki core instance.
 * Zero Shiki code or grammars are loaded at startup; languages load on first encounter.
 */
export async function highlightCodeLazy(
  code: string,
  language: string,
  isDark: boolean,
): Promise<string | null> {
  if (!code || code.length > MAX_HIGHLIGHT_CODE_CHARS) return null;
  const canonical = normalizeHighlightLanguage(language);
  if (!canonical) return null;

  const theme = isDark ? "github-dark-default" : "github-light-default";
  const cacheKey = `${theme}:${canonical}:${code}`;
  const cached = getLru(highlightCache, cacheKey);
  if (cached !== null) return cached;

  try {
    const highlighter = await getLazyHighlighter();
    const ok = await ensureLanguageLoaded(highlighter, canonical);
    if (!ok) return null;
    const html = highlighter.codeToHtml(code, { lang: canonical, theme });
    setLru(highlightCache, cacheKey, html, MAX_HIGHLIGHT_CACHE);
    return html;
  } catch {
    return null;
  }
}

async function getLazyMermaid(): Promise<MermaidApi> {
  if (!mermaidModulePromise) {
    mermaidModulePromise = import("mermaid")
      .then((mod) => mod.default)
      .catch((err) => {
        mermaidModulePromise = null;
        throw err;
      });
  }
  return mermaidModulePromise;
}

/**
 * Lazily loads `mermaid` only when a Mermaid diagram block actually mounts.
 */
export async function renderMermaidLazy(
  renderId: string,
  code: string,
  isDark: boolean,
): Promise<string> {
  const theme: "dark" | "default" = isDark ? "dark" : "default";
  const cacheKey = `${theme}:${code}`;
  const cached = getLru(mermaidCache, cacheKey);
  if (cached !== null) return cached;

  const mermaid = await getLazyMermaid();
  if (lastMermaidTheme !== theme) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme,
    });
    lastMermaidTheme = theme;
  }
  const rendered = await mermaid.render(renderId, code);
  setLru(mermaidCache, cacheKey, rendered.svg, MAX_MERMAID_CACHE);
  return rendered.svg;
}
