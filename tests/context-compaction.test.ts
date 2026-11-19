import { describe, expect, it } from "vitest";
import { compactMessagesToContext, estimateMessageTokens, normalizeMessageRoles, type ChatMessage } from "../src/web/v4/api";

function longText(prefix: string, size = 500): string {
  return `${prefix}${"记忆与决定".repeat(Math.ceil(size / 5))}`.slice(0, size);
}

function conversation(): ChatMessage[] {
  return [
    { role: "system", content: "系统记忆：用户在做密钥收口与上下文压缩。" },
    { role: "user", content: longText("最初目标：把 Key 从 localStorage 拿掉。") },
    { role: "assistant", content: longText("已决定：原生 config 继续加密，localStorage 只写脱敏镜像。") },
    { role: "user", content: longText("补充：Web 预览用 sessionStorage。") },
    { role: "assistant", content: longText("已决定：压缩不额外调用模型，避免费用。", 300) },
    { role: "user", content: "最后一条：请继续实现。" },
  ];
}

function contentText(message: ChatMessage): string {
  return typeof message.content === "string" ? message.content : "";
}

describe("compactMessagesToContext", () => {
  it("预算为 0 时原样返回", () => {
    const messages = conversation();
    const result = compactMessagesToContext(messages, 0);
    expect(result.messages).toBe(messages);
    expect(result.dropped).toBe(0);
    expect(result.digestApplied).toBe(false);
  });

  it("未超预算时原样返回", () => {
    const messages: ChatMessage[] = [
      { role: "system", content: "s" },
      { role: "user", content: "你好" },
      { role: "assistant", content: "在的" },
    ];
    const result = compactMessagesToContext(messages, 1000);
    expect(result.messages).toBe(messages);
    expect(result.dropped).toBe(0);
    expect(result.digestApplied).toBe(false);
  });

  it("超预算时保留 system 与最后一条，并压缩较早消息", () => {
    const messages = conversation();
    const result = compactMessagesToContext(messages, 260);
    expect(result.digestApplied).toBe(true);
    expect(result.dropped).toBeGreaterThan(0);
    expect(result.messages[0]).toEqual(messages[0]);
    expect(result.messages.at(-1)).toEqual(messages.at(-1));
    expect(result.estimatedTokens).toBeLessThanOrEqual(260);
    const digest = result.messages.find(
      (message) => message.role === "system" && contentText(message).includes("【较早历史压缩】"),
    );
    expect(digest?.content).toContain("用户");
    expect(digest?.content).toContain("助手");
  });

  it("预算过小时退化为直接裁剪，不强塞压缩提示", () => {
    const messages = conversation();
    const result = compactMessagesToContext(messages, 40);
    expect(result.digestApplied).toBe(false);
    expect(result.messages.at(-1)).toEqual(messages.at(-1));
    expect(result.messages.some((message) => contentText(message).includes("【较早历史压缩】"))).toBe(false);
  });

  it("不修改原消息数组与消息内容", () => {
    const messages = conversation();
    const snapshot = messages.map((message) => JSON.stringify(message));
    compactMessagesToContext(messages, 260);
    expect(messages.map((message) => JSON.stringify(message))).toEqual(snapshot);
  });

  it("压缩后 token 估算与消息内容一致", () => {
    const messages = conversation();
    const result = compactMessagesToContext(messages, 260);
    const actual = result.messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
    expect(actual).toBe(result.estimatedTokens);
  });
});

describe("normalizeMessageRoles", () => {
  it("合并相邻的多条 assistant，避免服务端拒绝", () => {
    const input: ChatMessage[] = [
      { role: "user", content: "导入的问题" },
      { role: "assistant", content: "第一段回答" },
      { role: "assistant", content: "第二段回答" },
      { role: "user", content: "追问" },
      { role: "assistant", content: "收尾" },
    ];
    const result = normalizeMessageRoles(input);
    expect(result.map((message) => message.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(result[1].content).toBe("第一段回答\n\n第二段回答");
  });

  it("丢掉开头没有提问的 assistant", () => {
    const input: ChatMessage[] = [
      { role: "system", content: "系统提示" },
      { role: "assistant", content: "孤立的开场白" },
      { role: "user", content: "真正的问题" },
      { role: "assistant", content: "回答" },
    ];
    const result = normalizeMessageRoles(input);
    expect(result.map((message) => `${message.role}:${message.content}`)).toEqual([
      "system:系统提示",
      "user:真正的问题",
      "assistant:回答",
    ]);
  });

  it("正常交替序列原样保留，且不修改入参", () => {
    const input: ChatMessage[] = [
      { role: "system", content: "s" },
      { role: "user", content: "问题" },
      { role: "assistant", content: "回答" },
    ];
    const snapshot = JSON.stringify(input);
    const result = normalizeMessageRoles(input);
    expect(result).toEqual(input);
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});
