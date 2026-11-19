import { describe, expect, it } from "vitest";
import { stripBracketCitations } from "../src/web/v4/citations";

describe("stripBracketCitations", () => {
  it("删除正文里的数字角标", () => {
    expect(stripBracketCitations("第一句结论[1]，第二句[2]。")).toBe("第一句结论，第二句。");
  });

  it("删除角标后保留词间空格", () => {
    expect(stripBracketCitations("DeepSeek [1] Flash")).toBe("DeepSeek Flash");
  });

  it("不误伤 Markdown 链接", () => {
    expect(stripBracketCitations("见 [文档](https://example.com/a)")).toBe("见 [文档](https://example.com/a)");
  });

  it("不误伤记忆引用", () => {
    expect(stripBracketCitations("来自 [记忆 1] 的结论")).toBe("来自 [记忆 1] 的结论");
  });
});
