import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function extractCallArg(source: string, openParenIdx: number): string {
  let depth = 0;
  for (let i = openParenIdx; i < source.length; i++) {
    const ch = source[i];
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return source.slice(openParenIdx + 1, i);
    }
  }
  return source.slice(openParenIdx + 1, openParenIdx + 200);
}

describe("Zustand v5 selector snapshot stability", () => {
  it("never returns fresh inline array/object literals inside useAppStore selectors", () => {
    const srcDir = path.resolve(import.meta.dirname, "../src");
    const files = collectSourceFiles(srcDir);
    const violations: string[] = [];

    const unstablePattern =
      /(\?\?|\|\|)\s*(\[\]|\{\})|\.filter\(|\.map\(|\.slice\(|\?\s*(\[\]|\{\})|:\s*(\[\]|\{\})|=>\s*\(\{/;

    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      let searchFrom = 0;
      while (true) {
        const idx = text.indexOf("useAppStore(", searchFrom);
        if (idx === -1) break;
        const selectorBody = extractCallArg(text, idx + "useAppStore".length);
        if (unstablePattern.test(selectorBody)) {
          const line = text.slice(0, idx).split(/\r?\n/).length;
          violations.push(
            `${path.relative(srcDir, file)}:${line}: ${selectorBody.trim().replace(/\s+/g, " ")}`,
          );
        }
        searchFrom = idx + "useAppStore(".length;
      }
    }

    expect(violations).toEqual([]);
  });
});
