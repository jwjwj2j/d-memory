import { describe, expect, it, vi } from "vitest";
import JSZip from "jszip";

// jsdom 未启用时 DOMPurify 无法初始化；这里只测试文档结构，正文渲染由 markdown 单测覆盖。
vi.mock("../src/web/markdown", () => ({
  renderMarkdown: (text: string) => `<p>${text}</p>`,
}));
import type { DeepSeekConversation } from "../src/types";
import { buildZip } from "../src/core/zip-builder";
import { buildDocumentHtml, buildWordDocument } from "../src/web/export-document";

const timestamp = 1730000000000;

const conversations: DeepSeekConversation[] = [
  {
    sessionId: "conv-1",
    title: "导出测试 <一>",
    category: "学习教育",
    createdAt: timestamp,
    updatedAt: timestamp + 1000,
    messages: [
      { role: "user", content: "帮我制定学习计划", createdAt: timestamp },
      { role: "assistant", content: "好的", thinking: "先拆成周计划", createdAt: timestamp + 1000 },
    ],
  },
  {
    sessionId: "conv-2",
    title: "未选中不应出现",
    messages: [{ role: "user", content: "这条不应出现在仅含第一条的导出中" }],
  },
];

describe("批量文档导出", () => {
  it("文档 HTML 只包含传入对话，并按选项省略思考与时间", () => {
    const html = buildDocumentHtml([conversations[0]], {
      includeThinking: false,
      includeTimestamps: false,
    });

    expect(html).toContain("导出测试 &lt;一&gt;");
    expect(html).toContain("帮我制定学习计划");
    expect(html).toContain("好的");
    expect(html).not.toContain("先拆成周计划");
    expect(html).not.toContain("未选中不应出现");
    expect(html).toContain("@page");
    expect(html).toContain("print-header");
    expect(html).toContain("print-footer");
    expect(html).toContain("2 条消息");
  });

  it("开启选项时包含思考过程与时间戳", () => {
    const html = buildDocumentHtml([conversations[0]], {
      includeThinking: true,
      includeTimestamps: true,
    });

    expect(html).toContain("先拆成周计划");
    expect(html).toContain("思考过程");
    expect(html).toMatch(/创建 \d{4}\/\d{1,2}\/\d{1,2}/);
  });

  it("Word 文档包含 Word 命名空间与 UTF-8 BOM", async () => {
    const blob = buildWordDocument([conversations[0]], {
      includeThinking: true,
      includeTimestamps: true,
    });
    expect(blob.type).toContain("application/msword");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = await blob.text();
    expect(text).toContain("urn:schemas-microsoft-com:office:word");
    expect(text).toContain("导出测试");
  });

  it("ZIP 的 Markdown 也遵守思考/时间选项", async () => {
    const result = await buildZip([conversations[0]], undefined, {
      includeThinking: false,
      includeTimestamps: false,
    });
    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
    const markdownName = Object.keys(zip.files).find((name) => name.endsWith(".md") && !name.includes("README"));
    expect(markdownName).toBeTruthy();
    const markdown = await zip.file(markdownName!)!.async("string");
    expect(markdown).toContain("帮我制定学习计划");
    expect(markdown).not.toContain("先拆成周计划");
    expect(markdown).not.toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  });
});
