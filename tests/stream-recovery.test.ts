import { describe, expect, it } from "vitest";
import { countStreamingMessages, markConversationInterrupted } from "../src/web/v4/stream-recovery";
import type { UniversalConversation } from "../src/web/v4/types";

function conversation(streamStates: Array<"streaming" | "interrupted" | undefined>): UniversalConversation {
  return {
    id: "c1",
    title: "测试",
    platform: "deepseek",
    source: "api",
    createdAt: 1,
    updatedAt: 1,
    messages: streamStates.map((streamState, index) => ({
      id: `m${index}`,
      role: "assistant",
      content: `${index}`,
      createdAt: 1,
      streamState,
    })),
  } as UniversalConversation;
}

describe("流式回答冷启动恢复", () => {
  it("只把 streaming 改成 interrupted，已中断的不重复改", () => {
    const value = conversation(["streaming", "interrupted", undefined]);
    expect(markConversationInterrupted(value)).toBe(true);
    expect(value.messages[0]?.streamState).toBe("interrupted");
    expect(value.messages[1]?.streamState).toBe("interrupted");
    expect(value.messages[2]?.streamState).toBeUndefined();
  });

  it("没有 streaming 时返回 false，不触发多余落盘", () => {
    expect(markConversationInterrupted(conversation(["interrupted"]))).toBe(false);
  });

  it("启动提示按回答条数统计，不按对话数", () => {
    expect(countStreamingMessages(conversation(["streaming", "streaming", undefined]))).toBe(2);
  });
});
