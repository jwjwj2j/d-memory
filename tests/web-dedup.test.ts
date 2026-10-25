import { describe, expect, it } from "vitest";
import { dedupeConversations, mergeBadge } from "../src/web/dedup";
import type { DeepSeekConversation } from "../src/types";

function conversation(
  id: string,
  title: string,
  contents: string[],
): DeepSeekConversation {
  return {
    sessionId: id,
    title,
    createdAt: 1,
    updatedAt: 1,
    messages: contents.map((content, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content,
      createdAt: index + 1,
    })),
  };
}

describe("dedupeConversations", () => {
  it("标题和首尾消息完全相同时合并为一份", () => {
    const first = conversation("a", "如何学习 Python", ["你好", "从基础开始"]);
    const second = conversation("b", "如何学习 Python", ["你好", "从基础开始"]);
    const result = dedupeConversations([first, second]);
    expect(result.conversations).toHaveLength(1);
    expect(result.exactMerged).toBe(1);
    expect(result.conversations[0].mergedFrom).toBe(2);
    expect(mergeBadge(result.conversations[0])).toContain("完全重复");
  });

  it("首条相同且短对话是完整前缀时保留更完整的一份", () => {
    const shorter = conversation("a", "配置服务器", ["同样的开头", "回答一"]);
    const longer = conversation("b", "配置服务器", [
      "同样的开头",
      "回答一",
      "补充二",
      "补充三",
    ]);
    const result = dedupeConversations([shorter, longer]);
    expect(result.conversations).toHaveLength(1);
    expect(result.partialMerged).toBe(1);
    expect(result.conversations[0].messages).toHaveLength(4);
    expect(result.conversations[0].mergeKind).toBe("partial");
    expect(mergeBadge(result.conversations[0])).toContain("更完整");
  });

  it("首条相同但内容不是前缀时不合并", () => {
    const shorter = conversation("a", "用户问候助手回应", ["你好", "你好！有什么可以帮你？"]);
    const longer = conversation("b", "用户问候助手回应", [
      "你好",
      "另一个完全不同的回答",
      "补充",
    ]);
    const result = dedupeConversations([shorter, longer]);
    expect(result.conversations).toHaveLength(2);
    expect(result.partialMerged).toBe(0);
  });

  it("首条相同但消息数相同、结尾不同则不合并", () => {
    const first = conversation("a", "同一个问题", ["开头", "回答 A"]);
    const second = conversation("b", "同一个问题", ["开头", "回答 B"]);
    const result = dedupeConversations([first, second]);
    expect(result.conversations).toHaveLength(2);
    expect(result.partialMerged).toBe(0);
  });

  it("标题不同即使内容一样也不合并", () => {
    const first = conversation("a", "标题一", ["开头", "结尾"]);
    const second = conversation("b", "标题二", ["开头", "结尾"]);
    expect(dedupeConversations([first, second]).conversations).toHaveLength(2);
  });
});
