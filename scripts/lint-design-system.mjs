import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const globalsCssPath = path.join(rootDir, "apps", "desktop", "src", "styles", "globals.css");
const prismCssPath = path.join(rootDir, "apps", "desktop", "src", "styles", "prism.css");
const featuresDir = path.join(rootDir, "apps", "desktop", "src", "features");
const strictMode = process.argv.includes("--strict");

function parseHexRgb(hex) {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    return [
      Number.parseInt(clean[0] + clean[0], 16),
      Number.parseInt(clean[1] + clean[1], 16),
      Number.parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (clean.length >= 6) {
    return [
      Number.parseInt(clean.slice(0, 2), 16),
      Number.parseInt(clean.slice(2, 4), 16),
      Number.parseInt(clean.slice(4, 6), 16),
    ];
  }
  return null;
}

function relativeLuminance([r, g, b]) {
  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(hexA, hexB) {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  if (!a || !b) return null;
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractThemeVars(blockText) {
  const vars = {};
  const re = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  for (const match of blockText.matchAll(re)) {
    vars[match[1]] = match[2].trim();
  }
  return vars;
}

const css = fs.readFileSync(globalsCssPath, "utf8");
const lightMatch = css.match(/:root,\s*\[data-theme="light"\]\s*\{([\s\S]*?)\r?\n\}/);
const darkMatch = css.match(/\.dark,\s*\[data-theme="dark"\]\s*\{([\s\S]*?)\r?\n\}/);

let contrastFailures = 0;

function checkContrastPairs(themeName, vars, pairs) {
  for (const [fg, bg, minRatio] of pairs) {
    const ratio = contrastRatio(vars[fg], vars[bg]);
    if (ratio === null || ratio < minRatio) {
      console.error(
        `[design-lint] WCAG contrast failure (${themeName}): ${fg} (${vars[fg]}) vs ${bg} (${vars[bg]}) = ${ratio ? ratio.toFixed(2) : "N/A"} < ${minRatio}`,
      );
      contrastFailures += 1;
    } else {
      console.log(`[design-lint] OK (${themeName}) ${fg} vs ${bg}: ${ratio.toFixed(2)}:1`);
    }
  }
}

for (const [themeName, match] of [
  ["light", lightMatch],
  ["dark", darkMatch],
]) {
  if (!match) {
    console.error(`[design-lint] Missing theme block: ${themeName}`);
    contrastFailures += 1;
    continue;
  }
  const vars = extractThemeVars(match[1]);
  checkContrastPairs(themeName, vars, [
    ["--text-primary", "--bg-canvas", 4.5],
    ["--text-primary", "--bg-surface", 4.5],
    ["--text-secondary", "--bg-canvas", 4.5],
    ["--text-muted", "--bg-canvas", 4.5],
    ["--text-muted", "--bg-surface", 4.5],
    ["--status-contrast", "--status-success", 4.5],
    ["--status-contrast", "--status-warning", 4.5],
    ["--status-contrast", "--status-error", 4.5],
    ["--status-contrast", "--status-running", 4.5],
  ]);
}

if (fs.existsSync(prismCssPath)) {
  const prismCss = fs.readFileSync(prismCssPath, "utf8");
  const prismPalettes = ["deep-obsidian", "warm-charcoal", "light-crystal", "warm-alabaster"];
  for (const palette of prismPalettes) {
    const re = new RegExp(
      `:root\\[data-prism-palette="${palette}"\\]\\s*\\{([\\s\\S]*?)\\r?\\n\\}`,
    );
    const match = prismCss.match(re);
    if (!match) {
      console.error(`[design-lint] Missing prism palette block: ${palette}`);
      contrastFailures += 1;
      continue;
    }
    const vars = extractThemeVars(match[1]);
    checkContrastPairs(`prism:${palette}`, vars, [
      ["--text-primary", "--bg-canvas", 4.5],
      ["--text-primary", "--bg-surface", 4.5],
      ["--text-secondary", "--bg-canvas", 4.5],
      ["--text-muted", "--bg-canvas", 4.5],
      ["--text-muted", "--bg-surface", 4.5],
    ]);
  }

  const quietLuxuryPalettes = ["porcelain-air", "linen-ecru", "celadon-sage", "titanium-slate"];
  for (const palette of quietLuxuryPalettes) {
    for (const [modeName, selectorPrefix] of [
      ["light", `:root\\[data-prism-palette="${palette}"\\]`],
      ["dark", `:root\\[data-theme="dark"\\]\\[data-prism-palette="${palette}"\\]`],
    ]) {
      const re = new RegExp(`${selectorPrefix}\\s*\\{([\\s\\S]*?)\\r?\\n\\}`);
      const match = prismCss.match(re);
      if (!match) {
        console.error(`[design-lint] Missing quiet-luxury block: ${palette} (${modeName})`);
        contrastFailures += 1;
        continue;
      }
      const vars = extractThemeVars(match[1]);
      checkContrastPairs(`quiet-luxury:${palette}:${modeName}`, vars, [
        ["--text-primary", "--bg-canvas", 4.5],
        ["--text-primary", "--bg-surface", 4.5],
        ["--text-secondary", "--bg-canvas", 4.5],
        ["--text-muted", "--bg-canvas", 4.5],
        ["--text-muted", "--bg-surface", 4.5],
      ]);
    }
  }
}

const hardcodedViolations = [];
const colorRegex = /(#[0-9a-fA-F]{3,8}\b|\brgba?\()/;

function walkFeatures(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFeatures(full);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      const content = fs.readFileSync(full, "utf8");
      if (content.includes("design-lint-ignore-file")) continue;
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (line.includes("design-lint-ignore")) return;
        if (colorRegex.test(line)) {
          hardcodedViolations.push({
            file: path.relative(rootDir, full).replace(/\\/g, "/"),
            line: idx + 1,
          });
        }
      });
    }
  }
}

walkFeatures(featuresDir);
console.log(
  `[design-lint] Hardcoded color scan: ${hardcodedViolations.length} occurrence(s) in features/.`,
);
if (hardcodedViolations.length > 0 && strictMode) {
  for (const v of hardcodedViolations.slice(0, 30)) {
    console.error(`  - ${v.file}:${v.line}`);
  }
  process.exit(1);
}

if (contrastFailures > 0) {
  process.exit(1);
}
