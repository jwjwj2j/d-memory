import { describe, expect, it } from "vitest";
import { resolveConversationStatus } from "../src/web/v4/session-status";
import type { UniversalConversation } from "../src/web/v4/types";

function conv(overrides: Partial<UniversalConversation> = {}): UniversalConversation {
  return {
    id: "c1",
    title: "测试",
    platform: "deepseek",
    source: "api",
    createdAt: 1000,
    updatedAt: 1000,
    messages: [],
    ...overrides,
  };
}

describe("session-status", () => {
  it("按 streaming > error > interrupted/length > idle 推导状态", () => {
    const errors = new Set(["c1"]);
    const interrupted = conv({
      messages: [{ id: "m1", role: "assistant", content: "写到一半", createdAt: 1000, streamState: "interrupted" }],
    });
    const truncated = conv({
      messages: [{ id: "m1", role: "assistant", content: "触顶", createdAt: 1000, terminal: "length" }],
    });

    expect(resolveConversationStatus(interrupted, "c1", errors).status).toBe("streaming");
    expect(resolveConversationStatus(interrupted, null, errors).status).toBe("error");
    expect(resolveConversationStatus(interrupted, null).status).toBe("interrupted");
    expect(resolveConversationStatus(truncated, null).status).toBe("interrupted");
    expect(resolveConversationStatus(conv(), null).status).toBe("idle");
  });
});
