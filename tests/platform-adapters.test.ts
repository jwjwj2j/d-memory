import { describe, expect, it } from "vitest";
import {
  detectPlatform,
  parseUniversalExport,
} from "../src/core/platform-adapters";

describe("platform adapters", () => {
  it("识别 ChatGPT mapping 结构并解析活动分支", () => {
    const raw = [
      {
        id: "gpt-1",
        title: "ChatGPT 测试",
        create_time: 1730000000,
        current_node: "a1",
        mapping: {
          root: { id: "root", parent: null, children: ["u1"], message: null },
          u1: {
            id: "u1",
            parent: "root",
            children: ["a1"],
            message: {
              author: { role: "user" },
              content: { content_type: "text", parts: ["你好"] },
              create_time: 1730000001,
            },
          },
          a1: {
            id: "a1",
            parent: "u1",
            children: [],
            message: {
              author: { role: "assistant" },
              content: { content_type: "text", parts: ["你好，我是 ChatGPT"] },
              create_time: 1730000002,
            },
          },
        },
      },
    ];

    expect(detectPlatform(raw)).toBe("chatgpt");
    const result = parseUniversalExport(raw);
    expect(result.skipped).toBe(0);
    expect(result.platforms).toEqual(["chatgpt"]);
    expect(result.conversations[0].platform).toBe("chatgpt");
    expect(result.conversations[0].messages.map((m) => m.content)).toEqual([
      "你好",
      "你好，我是 ChatGPT",
    ]);
  });

  it("识别 Claude chat_messages 结构", () => {
    const raw = [
      {
        uuid: "claude-1",
        name: "Claude 测试",
        created_at: "2026-01-01T00:00:00Z",
        chat_messages: [
          { uuid: "m1", sender: "human", text: "写一段介绍", created_at: "2026-01-01T00:00:01Z" },
          { uuid: "m2", sender: "assistant", text: "这是介绍", created_at: "2026-01-01T00:00:02Z" },
        ],
      },
    ];

    expect(detectPlatform(raw)).toBe("claude");
    const result = parseUniversalExport(raw);
    expect(result.platforms).toEqual(["claude"]);
    expect(result.conversations[0].platform).toBe("claude");
    expect(result.conversations[0].messages).toHaveLength(2);
  });

  it("通用 messages 结构可结合平台选择或文件名推断", () => {
    const raw = [
      {
        id: "kimi-1",
        title: "Kimi 测试",
        messages: [
          { role: "user", content: "问题", created_at: "2026-01-01T00:00:00Z" },
          { role: "assistant", content: "回答", created_at: "2026-01-01T00:00:01Z" },
        ],
      },
    ];

    expect(detectPlatform(raw, { expectedPlatform: "kimi" })).toBe("kimi");
    expect(detectPlatform(raw, { fileName: "kimi-export.json" })).toBe("kimi");
    const result = parseUniversalExport(raw, { fileName: "kimi-export.json" });
    expect(result.conversations[0].platform).toBe("kimi");
  });

  it("显式 platform 字段优先于文件名", () => {
    const raw = [
      {
        id: "qwen-1",
        platform: "qwen",
        title: "通义测试",
        messages: [{ role: "user", content: "你好" }],
      },
    ];
    expect(detectPlatform(raw, { fileName: "claude.json" })).toBe("qwen");
    expect(parseUniversalExport(raw, { fileName: "claude.json" }).conversations[0].platform).toBe(
      "qwen",
    );
  });
});
