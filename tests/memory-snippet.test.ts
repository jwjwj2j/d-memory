import { describe, expect, it } from "vitest";
import { compactSnippet, CARD_SNIPPET_CODE_POINTS } from "../src/web/v4/memory";

function codepoints(text: string): number {
  return Array.from(text).length;
}

describe("compactSnippet", () => {
  it("短文本原样返回，不提前加省略号", () => {
    expect(compactSnippet("短记忆片段", new Set(["记忆"]))).toBe("短记忆片段");
  });

  it("空白折叠：换行、制表符、连续空格压成一个空格", () => {
    expect(compactSnippet("用户：\n\t第一行   第二行", new Set())).toBe("用户： 第一行 第二行");
  });

  it("超长文本以命中词为中心开窗，长度不超过 240 码点", () => {
    const text = `${"铺垫".repeat(100)}目标关键词${"收尾".repeat(100)}`;
    const snippet = compactSnippet(text, new Set(["目标关键词"]));
    expect(codepoints(snippet)).toBeLessThanOrEqual(CARD_SNIPPET_CODE_POINTS);
    expect(snippet).toContain("目标关键词");
    // 命中词应落在前三分之一附近，而不是被埋在末尾。
    expect(codepoints(snippet.slice(0, snippet.indexOf("目标关键词")))).toBeLessThanOrEqual(90);
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
  });

  it("命中在开头时不加前省略号，末尾仍有省略号", () => {
    const text = `目标关键词${"正文".repeat(200)}`;
    const snippet = compactSnippet(text, new Set(["目标关键词"]));
    expect(snippet.startsWith("目标关键词")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
  });

  it("命中在结尾时保留尾部与后续截断标记", () => {
    const text = `${"铺垫".repeat(200)}目标关键词`;
    const snippet = compactSnippet(text, new Set(["目标关键词"]));
    expect(snippet).toContain("目标关键词");
    expect(snippet.endsWith("关键词")).toBe(true);
  });

  it("按码点截断，emoji 不会被切成半个代理对", () => {
    const text = `${"😀".repeat(300)}目标`;
    const snippet = compactSnippet(text, new Set(["目标"]));
    for (const char of snippet) {
      const code = char.codePointAt(0) ?? 0;
      expect(code >= 0xd800 && code <= 0xdfff).toBe(false);
    }
    expect(codepoints(snippet)).toBeLessThanOrEqual(CARD_SNIPPET_CODE_POINTS);
  });

  it("极小的上限也不超长，并放弃放不下的省略号", () => {
    const text = "abcdefghij";
    for (const cap of [1, 2, 3]) {
      const snippet = compactSnippet(text, new Set(["h"]), cap);
      expect(codepoints(snippet)).toBeLessThanOrEqual(cap);
    }
  });

  it("空文本与无命中词都返回稳定结果", () => {
    expect(compactSnippet("   ", new Set())).toBe("");
    expect(codepoints(compactSnippet(`${"字".repeat(300)}`, new Set()))).toBeLessThanOrEqual(
      CARD_SNIPPET_CODE_POINTS,
    );
  });
});
