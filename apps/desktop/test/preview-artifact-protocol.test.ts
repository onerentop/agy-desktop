import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildPreviewChoiceBridgeScript,
  CHOICE_CONSOLE_PREFIX,
  isPreviewArtifactUrl,
  PreviewArtifactRegistry,
  parseChoiceConsoleMessage,
} from "../electron/main/previewArtifactProtocol.ts";
import { isAllowedPreviewNavigation, sanitizePreviewUrl } from "../electron/main/previewView.ts";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Built-in agy-preview:// artifact protocol & interactive choice bridge", () => {
  it("registers inline HTML and local allowlisted HTML files with strict path isolation", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-preview-test-"));
    tempDirs.push(root);
    const artifactsDir = path.join(root, "preview-artifacts");
    const scratchDir = path.join(root, "brain", "conv-1", "scratch");
    const outsideDir = path.join(root, "outside");
    fs.mkdirSync(scratchDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    const localHtml = path.join(scratchDir, "showcase.html");
    const siblingCss = path.join(scratchDir, "style.css");
    const outsideHtml = path.join(outsideDir, "secret.html");
    const nonHtml = path.join(scratchDir, "notes.txt");
    fs.writeFileSync(localHtml, "<h1>Hello</h1>", "utf8");
    fs.writeFileSync(siblingCss, "body { color: white; }", "utf8");
    fs.writeFileSync(outsideHtml, "<h1>Blocked</h1>", "utf8");
    fs.writeFileSync(nonHtml, "plain text", "utf8");

    const registry = new PreviewArtifactRegistry(artifactsDir, () => [path.join(root, "brain")]);

    // 1. Inline HTML registration & resolution
    const inline = registry.registerHtml("<!doctype html><h1>Inline</h1>", "Inline Demo");
    expect(isPreviewArtifactUrl(inline.url)).toBe(true);
    expect(sanitizePreviewUrl(inline.url)).toBe(inline.url);
    expect(isAllowedPreviewNavigation(inline.url, null)).toBe(true);
    const resolvedInline = registry.resolveRequest(inline.url);
    expect(resolvedInline?.contentType).toBe("text/html; charset=utf-8");
    expect(resolvedInline).not.toBeNull();
    if (resolvedInline) {
      expect(fs.readFileSync(resolvedInline.filePath, "utf8")).toContain("Inline");
    }

    // Unknown artifact ID must 404 (return null)
    expect(registry.resolveRequest("agy-preview://artifact/nonexistent/index.html")).toBeNull();

    // 2. Local scratch HTML & same-directory CSS subresource
    const local = registry.registerLocalFile(localHtml);
    expect(registry.resolveRequest(local.url)?.filePath).toBe(fs.realpathSync(localHtml));
    const cssUrl = local.url.replace(/index\.html$/, "style.css");
    expect(registry.resolveRequest(cssUrl)?.contentType).toBe("text/css; charset=utf-8");

    // Traversal out of artifact directory must be blocked
    const traversalUrl = local.url.replace(/index\.html$/, "../../outside/secret.html");
    expect(registry.resolveRequest(traversalUrl)).toBeNull();

    // Outside-root HTML and non-HTML files must be rejected at registration
    expect(() => registry.registerLocalFile(outsideHtml)).toThrow(/Access denied/i);
    expect(() => registry.registerLocalFile(nonHtml)).toThrow(/Only \.html and \.htm/i);
  });

  it("authenticates preview choice console messages by per-tab nonce and rejects forged payloads", () => {
    const nonce = "abc123def456";
    const script = buildPreviewChoiceBridgeScript(nonce);
    expect(script).toContain(nonce);
    expect(script).toContain("data-agy-choice");

    const validMsg = `${CHOICE_CONSOLE_PREFIX}${nonce}:${JSON.stringify({
      choiceId: "style-a",
      label: "样式 A · 极简时间轴胶囊风",
      prompt: "采用样式 A 直接落地",
      autoSend: true,
    })}`;
    expect(parseChoiceConsoleMessage(validMsg, nonce)).toEqual({
      choiceId: "style-a",
      label: "样式 A · 极简时间轴胶囊风",
      prompt: "采用样式 A 直接落地",
      autoSend: true,
    });

    // Forged / wrong nonce / missing nonce / malformed JSON must all be rejected
    expect(parseChoiceConsoleMessage(validMsg, "wrong-nonce")).toBeNull();
    expect(parseChoiceConsoleMessage(validMsg, null)).toBeNull();
    expect(
      parseChoiceConsoleMessage(`${CHOICE_CONSOLE_PREFIX}${nonce}:not-json`, nonce),
    ).toBeNull();
    expect(parseChoiceConsoleMessage("regular console log", nonce)).toBeNull();
  });
});
