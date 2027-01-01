import { describe, expect, it } from "vitest";
import { backlinkKindLabel, computeConversationBacklinks } from "../src/web/v4/backlinks";
import type { UniversalConversation } from "../src/web/v4/types";

function makeConv(id: string, title: string, extra: Partial<UniversalConversation> = {}): UniversalConversation {
  return {
    id,
    title,
    platform: "deepseek",
    source: "api",
    createdAt: 1000,
    updatedAt: 2000,
    messages: [],
    ...extra,
  };
}

describe("backlinks", () => {
  it("同时派生父对话、派生分支与被引用反链", () => {
    const root = makeConv("root", "原始方案");
    const target = makeConv("target", "液态玻璃改造", { parentSessionId: "root" });
    const branch = makeConv("branch", "移动端细节", { parentSessionId: "target", updatedAt: 3000 });
    const citer = makeConv("citer", "后续复盘", {
      updatedAt: 4000,
      messages: [
        { id: "u1", role: "user", content: "回顾一下", createdAt: 3500 },
        {
          id: "a1",
          role: "assistant",
          content: "参考了之前的改造方案",
          createdAt: 3600,
          memoryRefs: [{ conversationId: "target", title: "液态玻璃改造", snippet: "...", score: 0.9 }],
        },
      ],
    });
    const deletedCiter = makeConv("del", "已删除", {
      isDeleted: true,
      messages: [
        {
          id: "a2",
          role: "assistant",
          content: "x",
          createdAt: 3700,
          memoryRefs: [{ conversationId: "target", title: "液态玻璃改造", snippet: "...", score: 0.8 }],
        },
      ],
    });

    const links = computeConversationBacklinks([root, target, branch, citer, deletedCiter], "target");
    expect(links.map((item) => [item.kind, item.conversationId])).toEqual([
      ["parent", "root"],
      ["branch", "branch"],
      ["referenced-by", "citer"],
    ]);
    expect(links[2].messageIndex).toBe(1);
    expect(backlinkKindLabel("parent")).toBe("父对话");
    expect(backlinkKindLabel("branch")).toBe("派生分支");
    expect(backlinkKindLabel("referenced-by")).toBe("被引用");
  });
});
