import { describe, expect, it } from "vitest";
import {
  extractText,
  keyToString,
  normalizeHistoryRecord,
  normalizeRole,
  toTimestampMs,
} from "../src/core/deepseek-adapter";
import { makeHistoryRecord } from "./fixtures/history-record";

describe("toTimestampMs", () => {
  it("把秒级浮点时间戳转成毫秒", () => {
    expect(toTimestampMs(1730000000.5)).toBe(1730000000500);
  });

  it("毫秒时间戳保持不变", () => {
    expect(toTimestampMs(1730000000500)).toBe(1730000000500);
  });

  it("支持数字字符串与 ISO 字符串", () => {
    expect(toTimestampMs("1730000000.5")).toBe(1730000000500);
    expect(toTimestampMs("2024-11-01T00:00:00.000Z")).toBe(Date.parse("2024-11-01T00:00:00.000Z"));
  });

  it("非法/空值返回 undefined", () => {
    expect(toTimestampMs(undefined)).toBeUndefined();
    expect(toTimestampMs(0)).toBeUndefined();
    expect(toTimestampMs("not-a-date")).toBeUndefined();
    expect(toTimestampMs(Number.NaN)).toBeUndefined();
  });
});

describe("normalizeRole", () => {
  it("映射 DeepSeek 的大写角色", () => {
    expect(normalizeRole("USER")).toBe("user");
    expect(normalizeRole("ASSISTANT")).toBe("assistant");
    expect(normalizeRole("SYSTEM")).toBe("system");
  });

  it("未知角色落到 other", () => {
    expect(normalizeRole("tool")).toBe("other");
    expect(normalizeRole(undefined)).toBe("other");
  });
});

describe("extractText", () => {
  it("处理字符串、数组和对象片段", () => {
    expect(extractText("hello")).toBe("hello");
    expect(extractText(["a", "b"])).toBe("a\nb");
    expect(extractText({ text: "from text" })).toBe("from text");
    expect(extractText({ content: [{ type: "text", text: "fragment" }] })).toBe("fragment");
  });

  it("没有正文时返回空串", () => {
    expect(extractText({ role: "USER" })).toBe("");
    expect(extractText(null)).toBe("");
  });
});

describe("normalizeHistoryRecord", () => {
  it("解析 chat_session 内部携带 chat_messages 的真实结构", () => {
    const conference = normalizeHistoryRecord(makeHistoryRecord());
    expect(conference).not.toBeNull();
    expect(conference?.sessionId).toBe("2d12fcb-2428-4b91-9a4c-97df1958a0f3");
    expect(conference?.title).toBe("API 联调记录");
    expect(conference?.messages).toHaveLength(2);
    expect(conference?.messages[0].role).toBe("user");
    expect(conference?.messages[1].role).toBe("assistant");
    expect(conference?.messages[0].content).toContain("401");
    expect(conference?.createdAt).toBe(1730000000500);
    expect(conference?.updatedAt).toBe(1730000100250);
    expect(conference?.messages[0].createdAt).toBe(1730000001500);
  });

  it("兼容 chat_messages 与 chat_session 平级的结构", () => {
    const conference = normalizeHistoryRecord(makeHistoryRecord({ messagesLocation: "sibling" }));
    expect(conference?.messages).toHaveLength(2);
  });

  it("标题为空时用首条用户消息兜底", () => {
    const conference = normalizeHistoryRecord(
      makeHistoryRecord({
        title: "",
        messages: [
          {
            role: "USER",
            content:
              "  这是一段很长很长很长很长很长很长很长很长很长很长很长很长很长很长的提问，用来验证标题截断逻辑  ",
          },
        ],
      })
    );
    expect(conference?.title.startsWith("这是一段很长")).toBe(true);
    expect(conference?.title.endsWith("…")).toBe(true);
  });

  it("按 message_id 去重", () => {
    const conference = normalizeHistoryRecord(
      makeHistoryRecord({
        messages: [
          { id: 1, role: "USER", content: "重复消息" },
          { id: 1, role: "USER", content: "重复消息" },
        ],
      })
    );
    expect(conference?.messages).toHaveLength(1);
  });

  it("记录本身就是单条消息时也能兜底", () => {
    const conference = normalizeHistoryRecord({ role: "USER", content: "单条消息" });
    expect(conference?.messages).toHaveLength(1);
    expect(conference?.title).toBe("单条消息");
  });

  it("没有 id 时使用 IndexedDB key 兜底", () => {
    const conference = normalizeHistoryRecord({ data: { chat_messages: [{ role: "USER", content: "hi" }] } }, "key-1");
    expect(conference?.sessionId).toBe("key-1");
  });

  it("结构不匹配时返回 null", () => {
    expect(normalizeHistoryRecord({ foo: "bar" })).toBeNull();
    expect(normalizeHistoryRecord(null)).toBeNull();
    expect(normalizeHistoryRecord([])).toBeNull();
  });

  it("解析新版 fragments 正文、思考、来源和附件", () => {
    const conversation = normalizeHistoryRecord({
      data: {
        chat_session: { id: "session-fragments", title: "新版结构", inserted_at: 1730000000.5, current_message_id: 2 },
        chat_messages: [
          {
            message_id: 1,
            parent_id: null,
            role: "USER",
            inserted_at: 1730000001,
            fragments: [
              { type: "FILE", files: [{ file_name: "photo.webp", file_size: 2048 }] },
              { type: "REQUEST", content: "这张图里是什么？" },
            ],
          },
          {
            message_id: 2,
            parent_id: 1,
            role: "ASSISTANT",
            inserted_at: 1730000005,
            fragments: [
              { type: "THINK", content: "先识别图片内容。" },
              { type: "SEARCH", results: [{ url: "https://example.com/a", title: "示例来源" }] },
              { type: "RESPONSE", content: "是一只猫。" },
              { type: "TIP", content: "本回答由 AI 生成" },
            ],
          },
        ],
      },
    });

    expect(conversation?.messages).toHaveLength(2);
    expect(conversation?.currentMessageId).toBe("2");
    expect(conversation?.messages[0]).toMatchObject({
      role: "user",
      content: "这张图里是什么？",
      attachments: [{ name: "photo.webp", size: 2048 }],
    });
    expect(conversation?.messages[1]).toMatchObject({
      role: "assistant",
      content: "是一只猫。",
      thinking: "先识别图片内容。",
      sources: [{ url: "https://example.com/a", title: "示例来源" }],
    });
    expect(conversation?.messages[1].content).not.toContain("本回答由 AI 生成");
  });

  it("按 current_message_id 只取当前分支", () => {
    const conversation = normalizeHistoryRecord({
      data: {
        chat_session: { id: "session-branch", title: "分支", current_message_id: 4 },
        chat_messages: [
          {
            message_id: 1,
            parent_id: null,
            role: "USER",
            inserted_at: 1730000001,
            fragments: [{ type: "REQUEST", content: "问题一" }],
          },
          {
            message_id: 2,
            parent_id: 1,
            role: "ASSISTANT",
            inserted_at: 1730000002,
            fragments: [{ type: "RESPONSE", content: "旧回答" }],
          },
          {
            message_id: 3,
            parent_id: 1,
            role: "USER",
            inserted_at: 1730000003,
            fragments: [{ type: "REQUEST", content: "问题二" }],
          },
          {
            message_id: 4,
            parent_id: 3,
            role: "ASSISTANT",
            inserted_at: 1730000002.5,
            fragments: [{ type: "RESPONSE", content: "当前回答" }],
          },
        ],
      },
    });

    expect(conversation?.messages).toHaveLength(3);
    expect(conversation?.messages.map((message) => message.content)).toEqual(["问题一", "问题二", "当前回答"]);
    expect(conversation?.messages.some((message) => message.content === "旧回答")).toBe(false);
  });

  it("当前分支字段缺失时保留全部消息", () => {
    const conversation = normalizeHistoryRecord({
      data: {
        chat_session: { id: "session-no-current", title: "无 current" },
        chat_messages: [
          {
            message_id: 1,
            parent_id: null,
            role: "USER",
            inserted_at: 1730000001,
            fragments: [{ type: "REQUEST", content: "一" }],
          },
          {
            message_id: 2,
            parent_id: 1,
            role: "ASSISTANT",
            inserted_at: 1730000002,
            fragments: [{ type: "RESPONSE", content: "二" }],
          },
        ],
      },
    });

    expect(conversation?.messages).toHaveLength(2);
  });
});

describe("keyToString", () => {
  it("支持字符串、数字和数组形式的 key", () => {
    expect(keyToString("abc")).toBe("abc");
    expect(keyToString(42)).toBe("42");
    expect(keyToString(["a", 1, "b"])).toBe("a:1:b");
    expect(keyToString({})).toBeUndefined();
  });
});
