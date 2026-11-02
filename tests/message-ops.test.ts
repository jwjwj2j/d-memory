import { describe, expect, it } from "vitest";
import { messagePairRange, removeMessages } from "../src/web/v4/message-ops";
import type { UniversalMessage } from "../src/web/v4/types";

function msg(role: UniversalMessage["role"], content: string): UniversalMessage {
  return { id: `${role}-${content}`, role, content, createdAt: 0 };
}

const messages: UniversalMessage[] = [
  msg("user", "q1"),
  msg("assistant", "a1"),
  msg("user", "q2"),
  msg("assistant", "a2"),
  msg("system", "sys"),
  msg("user", "q3"),
];

describe("messagePairRange", () => {
  it("用户消息删到下一条回答为止", () => {
    expect(messagePairRange(messages, 0)).toEqual({ start: 0, end: 1 });
  });

  it("回答消息回退到最近的用户消息", () => {
    expect(messagePairRange(messages, 3)).toEqual({ start: 2, end: 3 });
  });

  it("system 消息只删自己", () => {
    expect(messagePairRange(messages, 4)).toEqual({ start: 4, end: 4 });
  });

  it("用户消息后没有回答时只删到末尾", () => {
    expect(messagePairRange(messages, 5)).toEqual({ start: 5, end: 5 });
  });

  it("回答前没有用户消息时只删自己", () => {
    const orphan: UniversalMessage[] = [msg("assistant", "a0"), msg("assistant", "a1")];
    expect(messagePairRange(orphan, 1)).toEqual({ start: 1, end: 1 });
  });

  it("越界索引返回 null", () => {
    expect(messagePairRange(messages, -1)).toBeNull();
    expect(messagePairRange(messages, 99)).toBeNull();
  });
});

describe("removeMessages", () => {
  it("按闭区间删除并返回新数组", () => {
    const next = removeMessages(messages, { kind: "range", range: { start: 0, end: 1 } });
    expect(next.map((item) => item.content)).toEqual(["q2", "a2", "sys", "q3"]);
    expect(messages).toHaveLength(6);
  });

  it("按精确索引删除，重复与越界索引无副作用", () => {
    const next = removeMessages(messages, { kind: "exact", indexes: [5, 2, 2, 99, -3] });
    expect(next.map((item) => item.content)).toEqual(["q1", "a1", "a2", "sys"]);
  });

  it("空选择返回等长副本", () => {
    const next = removeMessages(messages, { kind: "exact", indexes: [] });
    expect(next).toEqual(messages);
    expect(next).not.toBe(messages);
  });

  it("范围超出边界时安全裁剪", () => {
    const next = removeMessages(messages, { kind: "range", range: { start: -5, end: 2 } });
    expect(next.map((item) => item.content)).toEqual(["a2", "sys", "q3"]);
  });
});
