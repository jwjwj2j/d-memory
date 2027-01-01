import { describe, expect, it } from "vitest";
import { collectBookmarkedMessages, exportBookmarksMarkdown, toggleMessageStar } from "../src/web/v4/bookmarks";
import type { UniversalConversation } from "../src/web/v4/types";

function sampleConversation(overrides: Partial<UniversalConversation> = {}): UniversalConversation {
  return {
    id: "conv-1",
    title: "架构设计讨论",
    platform: "deepseek",
    source: "api",
    model: "deepseek-flash",
    createdAt: 1000,
    updatedAt: 2000,
    messages: [
      { id: "m1", role: "user", content: "怎么拆分巨石文件？", createdAt: 1000 },
      { id: "m2", role: "assistant", content: "优先把纯函数与独立 UI 视图抽成无状态模块。", createdAt: 1500, starred: true },
    ],
    ...overrides,
  };
}

describe("bookmarks", () => {
  it("按时间倒序收集星标消息并忽略回收站对话", () => {
    const c1 = sampleConversation();
    const c2 = sampleConversation({
      id: "conv-2",
      title: "更晚的对话",
      messages: [{ id: "m3", role: "assistant", content: "第二条星标内容", createdAt: 3000, starred: true }],
    });
    const deleted = sampleConversation({ id: "conv-3", isDeleted: true });

    const list = collectBookmarkedMessages([c1, c2, deleted]);
    expect(list).toHaveLength(2);
    expect(list[0].messageId).toBe("m3");
    expect(list[1].messageId).toBe("m2");
  });

  it("toggleMessageStar 切换星标并保持不可变", () => {
    const conv = sampleConversation();
    const off = toggleMessageStar(conv, 1, 5000);
    expect(off?.starred).toBe(false);
    expect(off?.conversation.messages[1].starred).toBeUndefined();
    expect(conv.messages[1].starred).toBe(true);

    const on = toggleMessageStar(off!.conversation, 1, 6000);
    expect(on?.starred).toBe(true);
    expect(on?.conversation.messages[1].starred).toBe(true);
    expect(toggleMessageStar(conv, 99)).toBeNull();
  });

  it("exportBookmarksMarkdown 输出可读 Markdown 摘录", () => {
    const list = collectBookmarkedMessages([sampleConversation()]);
    const md = exportBookmarksMarkdown(list);
    expect(md).toContain("# 精选摘录");
    expect(md).toContain("架构设计讨论");
    expect(md).toContain("优先把纯函数与独立 UI 视图抽成无状态模块。");
  });
});
