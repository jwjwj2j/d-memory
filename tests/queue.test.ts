import { describe, expect, it } from "vitest";
import { QUEUE_MAX, dequeueSend, enqueueSend, promoteQueuedSend, removeQueuedSend } from "../src/web/v4/queue";

describe("enqueueSend", () => {
  it("追加到队尾并去掉首尾空白", () => {
    const result = enqueueSend(undefined, "  第二条  ", "q1", 1);
    expect(result.ok).toBe(true);
    expect(result.queue).toEqual([{ id: "q1", text: "第二条", createdAt: 1 }]);
  });

  it("空文本不入队", () => {
    const result = enqueueSend([{ id: "old", text: "旧", createdAt: 0 }], "   ", "q2", 2);
    expect(result.ok).toBe(false);
    expect(result.queue).toHaveLength(1);
  });

  it("达到上限拒绝入队，已有队列不变", () => {
    const full = Array.from({ length: QUEUE_MAX }, (_, index) => ({
      id: `q${index}`,
      text: `第 ${index} 条`,
      createdAt: index,
    }));
    const result = enqueueSend(full, "再来一条", "q99", 99);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("full");
    expect(result.queue).toBe(full);
  });
});

describe("dequeueSend", () => {
  it("按先进先出发送", () => {
    const queue = [
      { id: "a", text: "先", createdAt: 1 },
      { id: "b", text: "后", createdAt: 2 },
    ];
    const { next, rest } = dequeueSend(queue);
    expect(next?.id).toBe("a");
    expect(rest.map((item) => item.id)).toEqual(["b"]);
  });

  it("空队列返回 null，不抛错", () => {
    expect(dequeueSend(undefined)).toEqual({ next: null, rest: [] });
  });
});

describe("promote / remove", () => {
  it("立即发送把目标提到队首，其余顺序不变", () => {
    const queue = ["a", "b", "c"].map((id, index) => ({ id, text: id, createdAt: index }));
    const result = promoteQueuedSend(queue, "c");
    expect(result.map((item) => item.id)).toEqual(["c", "a", "b"]);
  });

  it("撤回只移除目标项", () => {
    const queue = ["a", "b"].map((id, index) => ({ id, text: id, createdAt: index }));
    expect(removeQueuedSend(queue, "a").map((item) => item.id)).toEqual(["b"]);
  });

  it("id 不存在时原样返回", () => {
    const queue = [{ id: "a", text: "a", createdAt: 1 }];
    expect(promoteQueuedSend(queue, "zzz")).toBe(queue);
  });
});
