import { describe, expect, it } from "vitest";
import { buildJson, buildMarkdown } from "../src/web/v4/export";
import type { UniversalConversation } from "../src/web/v4/types";

function conversation(overrides: Partial<UniversalConversation> = {}): UniversalConversation {
  return {
    id: "conv-1",
    title: "带图的回答",
    platform: "deepseek",
    source: "web",
    createdAt: Date.UTC(2026, 10, 20, 2, 0, 0),
    updatedAt: Date.UTC(2026, 10, 20, 2, 5, 0),
    messages: [
      {
        id: "m1",
        role: "user",
        content: "这张图讲了什么？",
        createdAt: Date.UTC(2026, 10, 20, 2, 0, 0),
        attachments: [{ name: "shot.png", size: 204_800, key: "files/shot.png", kind: "image" }],
      },
      {
        id: "m2",
        role: "assistant",
        content: "图中是一张登录页。",
        createdAt: Date.UTC(2026, 10, 20, 2, 5, 0),
        thinking: "先识别布局\n再判断控件",
        sources: [
          {
            url: "https://example.com/login",
            title: "登录页设计",
            site: "example.com",
            snippet: "登录页的常见布局",
          },
        ],
      },
    ],
    ...overrides,
  } as UniversalConversation;
}

describe("Markdown 导出内容完整度", () => {
  it("保留标题、角色、思考过程、附件与来源", () => {
    const markdown = buildMarkdown(conversation());
    expect(markdown).toContain("# 带图的回答");
    expect(markdown).toContain("**User**");
    expect(markdown).toContain("这张图讲了什么？");
    expect(markdown).toContain("图中是一张登录页。");
    // 思考过程此前在导出里完全消失
    expect(markdown).toContain("> 思考过程");
    expect(markdown).toContain("> 先识别布局");
    expect(markdown).toContain("> 再判断控件");
    // 附件：名字 + 体积 + 原图是否随包
    expect(markdown).toContain("附件：shot.png · 200.0 KB · 原图可显示");
    // 来源：站点 + 链接
    expect(markdown).toContain("来源：example.com — https://example.com/login");
  });

  it("原图未写入附件库时明确标注，而不是假装有图", () => {
    const markdown = buildMarkdown(
      conversation({
        messages: [
          {
            id: "m1",
            role: "user",
            content: "看这个文件",
            createdAt: Date.UTC(2026, 10, 20, 2, 0, 0),
            attachments: [{ name: "报告.pdf", size: 2048, kind: "document" }],
          },
        ],
      }),
    );
    expect(markdown).toContain("附件：报告.pdf · 2.0 KB · 原图未随导出包保存");
  });

  it("没有标题时用占位标题，末尾以单个换行收尾", () => {
    const markdown = buildMarkdown(conversation({ title: "   " }));
    expect(markdown.startsWith("# 未命名对话")).toBe(true);
    expect(markdown.endsWith("\n")).toBe(true);
    expect(markdown.endsWith("\n\n")).toBe(false);
  });

  it("JSON 导出把来源与附件原样写进消息", () => {
    const data = JSON.parse(buildJson(conversation())) as UniversalConversation;
    const user = data.messages[0];
    const assistant = data.messages[1];
    expect(user.attachments?.[0]).toMatchObject({ name: "shot.png", key: "files/shot.png", kind: "image" });
    expect(assistant.sources?.[0]).toMatchObject({
      url: "https://example.com/login",
      site: "example.com",
      snippet: "登录页的常见布局",
    });
    expect(assistant.thinking).toContain("先识别布局");
  });
});
