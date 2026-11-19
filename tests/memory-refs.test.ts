import { describe, expect, it } from "vitest";
import { memoryRefsHtml } from "../src/web/v4/components/memory-refs";

const refs = [
  { conversationId: "conv-1", title: "数字电路笔记", snippet: "组合逻辑", score: 1 },
  { conversationId: "conv-2", title: "触发器 <草稿>", snippet: "边沿触发", score: 0.9 },
];

describe("memoryRefsHtml", () => {
  it("没有参考材料时不渲染空容器", () => {
    expect(memoryRefsHtml([])).toBe("");
  });

  it("普通对话的来源条不带数字角标", () => {
    const html = memoryRefsHtml(refs);
    expect(html).not.toMatch(/\[\d+\]/);
    expect(html).toContain("来自《数字电路笔记》");
    expect(html).toContain("来自《触发器 &lt;草稿&gt;》");
  });

  it("保留跳转所需的 conversationId 与锚点序号", () => {
    const html = memoryRefsHtml(refs);
    expect(html).toContain('data-memory-conversation="conv-1"');
    expect(html).toContain('data-cite-index="2"');
    expect(html).toContain('class="message-ref-pill"');
  });
});
