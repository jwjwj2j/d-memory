import { describe, expect, it } from "vitest";
import { conversationRevision } from "../src/web/v4/search-summary";

const conversation = (updatedAt: number, count: number) => ({
  updatedAt,
  messages: Array.from({ length: count }, (_, index) => ({ index })),
});

describe("conversationRevision", () => {
  it("条数、最大更新时间、消息总数任一变化都会换版本", () => {
    const base = conversationRevision([conversation(100, 2), conversation(200, 3)]);
    expect(base).toBe("2:200:5");
    expect(conversationRevision([conversation(100, 2), conversation(201, 3)])).not.toBe(base);
    expect(conversationRevision([conversation(100, 2)])).not.toBe(base);
    expect(conversationRevision([conversation(100, 2), conversation(200, 4)])).not.toBe(base);
  });

  it("同输入稳定，不受数组顺序影响", () => {
    const a = conversationRevision([conversation(100, 2), conversation(200, 3)]);
    const b = conversationRevision([conversation(200, 3), conversation(100, 2)]);
    expect(a).toBe(b);
  });

  it("空库有稳定版本，非法时间按 0 处理", () => {
    expect(conversationRevision([])).toBe("0:0:0");
    expect(conversationRevision([conversation(Number.NaN, 0)])).toBe("1:0:0");
  });
});
