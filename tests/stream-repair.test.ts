import { describe, expect, it } from "vitest";
import {
  plainStreamTail,
  repairStreamingMarkdown,
  unclosedFenceMarker,
} from "../src/web/v4/stream-repair";

describe("repairStreamingMarkdown", () => {
  it("补齐未闭合的强调与行内代码", () => {
    expect(repairStreamingMarkdown("这是 **重点")).toBe("这是 **重点**");
    expect(repairStreamingMarkdown("看 `code")).toBe("看 `code`");
  });

  it("补齐未闭合的代码围栏，且不修补围栏内部", () => {
    const text = "```js\nconst a = 1";
    expect(unclosedFenceMarker(text)).toBe("```");
    const repaired = repairStreamingMarkdown(text);
    expect(repaired.endsWith("\n```")).toBe(true);
    expect(repaired).not.toContain("1**");
  });

  it("半截链接补右括号，半截图片隐藏", () => {
    expect(repairStreamingMarkdown("看 [文档](https://exa")).toBe("看 [文档](https://exa)");
    expect(repairStreamingMarkdown("图 ![alt](https://exa")).toBe("图 ");
  });

  it("已闭合内容逐字不动", () => {
    const text = "**粗体** 和 `code`\n\n```js\nconst a = 1;\n```";
    expect(repairStreamingMarkdown(text)).toBe(text);
  });
});

describe("plainStreamTail", () => {
  it("去掉追加帧里的裸标记，不留下半截语法", () => {
    const visible = plainStreamTail("看 **重点** 和 `code` 以及 [链接](https://exa");
    expect(visible).not.toContain("**");
    expect(visible).not.toContain("`");
    expect(visible).not.toContain("](");
    expect(visible).toContain("重点");
  });
});
