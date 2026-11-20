import { describe, expect, it } from "vitest";
import { clipFileText } from "../src/web/v4/attached-files";
import { sourceSnippetLabel } from "../src/web/v4/components/source-card";
import {
  codePointLength,
  safeCutIndex,
  sliceByCodePoints,
  truncateByCodePoints,
} from "../src/web/v4/text-boundary";

describe("codePointLength", () => {
  it("中文、emoji、组合序列按码点计数", () => {
    expect(codePointLength("")).toBe(0);
    expect(codePointLength("中文")).toBe(2);
    expect(codePointLength("😀")).toBe(1);
    expect(codePointLength("a😀b")).toBe(3);
    // 家庭 emoji：3 个 emoji + 2 个 ZWJ，仍是 5 个码点（不做字素归一化）。
    expect(codePointLength("👨‍👩‍👧")).toBe(5);
  });

  it("孤立代理项各计一", () => {
    expect(codePointLength("\ud800")).toBe(1);
    expect(codePointLength("\ud800a")).toBe(2);
  });
});

describe("safeCutIndex / sliceByCodePoints", () => {
  it("切点落在代理对中间时退回一位", () => {
    expect(safeCutIndex("a😀b", 2)).toBe(1);
    expect(safeCutIndex("a😀b", 3)).toBe(3);
  });

  it("按码点取前缀，不产生半个 emoji", () => {
    expect(sliceByCodePoints("a😀b", 2)).toBe("a😀");
    expect(sliceByCodePoints("a😀b", 19)).toBe("a😀b");
    expect(sliceByCodePoints("😀😀", 1)).toBe("😀");
    expect(sliceByCodePoints("abc", 0)).toBe("");
  });
});

describe("truncateByCodePoints", () => {
  it("短文本逐字返回，超限才加省略号", () => {
    expect(truncateByCodePoints("中文", 2)).toBe("中文");
    expect(truncateByCodePoints("中文", 1)).toBe("中…");
    expect(truncateByCodePoints("😀😀😀", 2)).toBe("😀😀…");
  });

  it("max 非正数返回空串", () => {
    expect(truncateByCodePoints("abc", 0)).toBe("");
    expect(truncateByCodePoints("abc", -1)).toBe("");
  });
});

describe("现有截断入口", () => {
  it("文件裁剪不把 emoji 切一半", () => {
    const clipped = clipFileText("😀😀😀😀", 2);
    expect(clipped.text).toBe("😀😀");
    expect(clipped.clipped).toBe(true);
  });

  it("来源片段按码点截断", () => {
    expect(sourceSnippetLabel("😀😀😀😀", 2)).toBe("😀😀…");
  });
});
