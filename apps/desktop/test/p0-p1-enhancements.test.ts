import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Session, TranscriptBlock } from "@agy-desktop/shared";
import { describe, expect, it } from "vitest";
import { searchWorkspaceContent } from "../../server/src/workspaceContentSearch.ts";
import {
  buildQuoteMarkdown,
  buildSelectionActionPrompt,
} from "../../web/src/features/chat/SelectionQuoteBar.tsx";
import { parseUnifiedDiff } from "../../web/src/features/work-panel/diffReviewUtils.ts";
import { buildSplitDiffRows } from "../../web/src/features/work-panel/splitDiffUtils.ts";
import {
  parseAnsiSegments,
  stripAnsiCodes,
} from "../../web/src/features/work-panel/TerminalDrawer.tsx";
import { buildSessionExportHtml } from "../electron/main/sessionExportRender.ts";

describe("P0-1: Selection quote / ask / translate helpers", () => {
  it("quotes multi-line selections cleanly as Markdown blockquotes", () => {
    expect(buildQuoteMarkdown("line 1\nline 2")).toBe("> line 1\n> line 2\n\n");
    expect(buildQuoteMarkdown("   ")).toBe("");
  });

  it("builds locale-aware explain and bidirectional translate prompts", () => {
    const zhExplain = buildSelectionActionPrompt("explain", "const x = 1;", "zh-CN");
    expect(zhExplain).toContain("> const x = 1;");
    expect(zhExplain).toContain("解释");

    const enExplain = buildSelectionActionPrompt("explain", "const x = 1;", "en-US");
    expect(enExplain).toContain("explain");

    const zhToEn = buildSelectionActionPrompt("translate", "你好，这是一段中文测试文本。");
    expect(zhToEn).toContain("English");

    const enToZh = buildSelectionActionPrompt("translate", "Hello, this is an English sentence.");
    expect(enToZh).toContain("简体中文");
  });
});

describe("P1-5: Split Diff row pairing", () => {
  it("pairs consecutive deletions and additions side-by-side and pads uneven blocks", () => {
    const sampleDiff = [
      "@@ -1,4 +1,5 @@",
      " const a = 1;",
      "-const b = 2;",
      "+const b = 20;",
      "+const c = 30;",
      " console.log(a, b);",
    ].join("\n");
    const parsed = parseUnifiedDiff(sampleDiff);
    expect(parsed.hunks).toHaveLength(1);
    const hunk = parsed.hunks[0];
    expect(hunk).toBeDefined();
    const rows = buildSplitDiffRows(hunk?.lines ?? []);
    expect(rows).toHaveLength(4);
    expect(rows[0]?.left?.kind).toBe("context");
    expect(rows[0]?.right?.kind).toBe("context");
    expect(rows[1]?.left?.kind).toBe("del");
    expect(rows[1]?.right?.kind).toBe("add");
    expect(rows[2]?.left).toBeNull();
    expect(rows[2]?.right?.kind).toBe("add");
    expect(rows[3]?.left?.kind).toBe("context");
    expect(rows[3]?.right?.kind).toBe("context");
  });
});

describe("P0-4: Terminal ANSI parser & cleaner", () => {
  it("parses SGR foreground colors, bold styling, resets, and strips OSC sequences", () => {
    const raw = "\x1b]0;Window Title\x07\x1b[1;31mERROR:\x1b[0m build \x1b[32mok\x1b[0m";
    const segments = parseAnsiSegments(raw);
    expect(
      segments.some(
        (s) => s.text === "ERROR:" && s.bold && s.colorClass === "text-[var(--status-error)]",
      ),
    ).toBe(true);
    expect(
      segments.some((s) => s.text === "ok" && s.colorClass === "text-[var(--status-success)]"),
    ).toBe(true);
    expect(stripAnsiCodes(raw)).toBe("ERROR: build ok");
  });

  it("strips non-SGR ConPTY CSI cursor/clear/private-mode escape sequences while keeping SGR colors", () => {
    const raw =
      "\x1b[?9001h\x1b[?1004h\x1b[?25l\x1b[2J\x1b[HPS C:\\repo> \x1b[93mecho \x1b[37mOK\x1b[3;88H\x1b[K\r\n\x1b[?25hOK\x1b[m";
    const segments = parseAnsiSegments(raw);
    const plain = stripAnsiCodes(raw);
    expect(plain).not.toContain("\x1b");
    expect(plain).not.toContain("[?9001h");
    expect(plain).not.toContain("[2J");
    expect(plain).not.toContain("[3;88H");
    expect(plain).toContain("PS C:\\repo> echo OK");
    expect(
      segments.some((s) => s.text === "echo " && s.colorClass === "text-[var(--status-warning)]"),
    ).toBe(true);
  });
});

describe("P1-8: Workspace full-text content search", () => {
  it("searches text files with plain/case/regex modes while skipping ignored dirs and binaries", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-search-test-"));
    try {
      fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, "node_modules", "pkg"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, "src", "app.ts"),
        `export function greetUser(name: string) {\n  return "Hello " + name;\n}\n`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(tmpDir, "node_modules", "pkg", "ignored.js"),
        "greetUser should not be returned\n",
        "utf8",
      );
      fs.writeFileSync(
        path.join(tmpDir, "src", "binary.bin"),
        Buffer.from([0x41, 0x00, 0x42, 0x67, 0x72, 0x65, 0x65, 0x74]),
      );

      const plain = await searchWorkspaceContent({
        projectPath: tmpDir,
        query: "greetuser",
        caseSensitive: false,
      });
      expect(plain.error).toBeUndefined();
      expect(plain.matches).toHaveLength(1);
      expect(plain.matches[0]?.relPath).toBe("src/app.ts");
      expect(plain.matches[0]?.lineNo).toBe(1);

      const caseMiss = await searchWorkspaceContent({
        projectPath: tmpDir,
        query: "greetuser",
        caseSensitive: true,
      });
      expect(caseMiss.matches).toHaveLength(0);

      const regexHit = await searchWorkspaceContent({
        projectPath: tmpDir,
        query: '"Hello "\\s*\\+\\s*name',
        isRegex: true,
      });
      expect(regexHit.matches).toHaveLength(1);
      expect(regexHit.matches[0]?.lineNo).toBe(2);

      const badRegex = await searchWorkspaceContent({
        projectPath: tmpDir,
        query: "[unclosed",
        isRegex: true,
      });
      expect(badRegex.error).toBeTruthy();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("P1-7: Session PDF/PNG export HTML renderer", () => {
  it("escapes untrusted HTML and renders user/assistant turns cleanly", () => {
    const fakeSession = {
      id: "sess-1",
      title: "Test <script>alert(1)</script> Session",
      projectId: null,
      mode: "agent",
      permissionMode: "ask",
      modelId: "gemini-2.5-pro",
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      pinned: false,
      archived: false,
    } as unknown as Session;

    const fakeBlocks = [
      {
        id: "b1",
        sessionId: "sess-1",
        turnId: "t1",
        seq: 1,
        role: "user",
        kind: "text",
        payload: { text: "Please check <b>this</b>" },
        createdAt: 1_700_000_000_000,
      },
      {
        id: "b2",
        sessionId: "sess-1",
        turnId: "t1",
        seq: 2,
        role: "assistant",
        kind: "text",
        payload: { text: "Here is `code` and **bold**.\n```ts\nconst ok = true;\n```" },
        createdAt: 1_700_000_001_000,
      },
    ] as unknown as TranscriptBlock[];

    const html = buildSessionExportHtml(fakeSession, fakeBlocks);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("gemini-2.5-pro");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("const ok = true;");
  });
});
