import { describe, expect, it } from "vitest";
import { parseAskOptionLabel } from "../src/features/approvals/askOptionUtils.ts";

describe("parseAskOptionLabel", () => {
  it("extracts leading (Recommended) / [Recommended] / （推荐） tags cleanly", () => {
    expect(parseAskOptionLabel("(Recommended) 仅推送 master 领先提交")).toEqual({
      text: "仅推送 master 领先提交",
      recommended: true,
    });
    expect(parseAskOptionLabel("[recommended] Keep local changes")).toEqual({
      text: "Keep local changes",
      recommended: true,
    });
    expect(parseAskOptionLabel("（推荐）默认方案")).toEqual({
      text: "默认方案",
      recommended: true,
    });
    expect(parseAskOptionLabel("(推荐) 使用沙箱模式")).toEqual({
      text: "使用沙箱模式",
      recommended: true,
    });
  });

  it("extracts trailing recommendation tags cleanly", () => {
    expect(parseAskOptionLabel("Use existing branch (Recommended)")).toEqual({
      text: "Use existing branch",
      recommended: true,
    });
    expect(parseAskOptionLabel("保持当前配置（推荐）")).toEqual({
      text: "保持当前配置",
      recommended: true,
    });
  });

  it("preserves normal labels and falls back when only tag exists", () => {
    expect(parseAskOptionLabel("暂不推送，仅确认当前代码已全部提交")).toEqual({
      text: "暂不推送，仅确认当前代码已全部提交",
      recommended: false,
    });
    expect(parseAskOptionLabel("(Recommended)")).toEqual({
      text: "(Recommended)",
      recommended: true,
    });
    expect(parseAskOptionLabel("   ")).toEqual({
      text: "",
      recommended: false,
    });
  });
});
