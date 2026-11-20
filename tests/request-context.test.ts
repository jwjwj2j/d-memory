import { describe, expect, it } from "vitest";
import {
  composeRequestMessages,
  withMemoryBlock,
} from "../src/web/v4/request-context";
import { normalizeMessageRoles, type ChatMessage } from "../src/web/v4/api";

function history(): ChatMessage[] {
  return [
    { role: "user", content: "第一问：缓存怎么算？" },
    { role: "assistant", content: "第一答：按前缀完整匹配。" },
    { role: "user", content: "第二问：那记忆放哪？" },
    { role: "assistant", content: "第二答：放在本次提问里。" },
  ];
}

function textOf(message: ChatMessage): string {
  return typeof message.content === "string" ? message.content : "";
}

describe("composeRequestMessages", () => {
  it("历史前缀逐字不变，记忆只出现在最后一条 user", () => {
    const input = history();
    const result = composeRequestMessages({
      history: input,
      userContent: "第三问：给我一个结论。",
      memoryPrompt: "【本地记忆】用户在做上下文缓存优化。",
    });

    expect(result.messages).toHaveLength(input.length + 1);
    // 前缀必须等于「已存历史经过角色归一」的结果，一字不差。
    expect(result.messages.slice(0, input.length)).toEqual(normalizeMessageRoles(input));
    const last = result.messages.at(-1)!;
    expect(last.role).toBe("user");
    expect(textOf(last)).toContain("【本地记忆】");
    expect(textOf(last)).toContain("第三问：给我一个结论。");
    expect(result.memoryApplied).toBe(true);
  });

  it("关闭记忆时与旧实现完全一致：历史 + 提问", () => {
    const input = history();
    const result = composeRequestMessages({ history: input, userContent: "追问" });
    expect(result.memoryApplied).toBe(false);
    expect(result.messages).toEqual([...normalizeMessageRoles(input), { role: "user", content: "追问" }]);
  });

  it("先归一后并入：开头孤立的 assistant 被丢掉，记忆不会被 system 归一搬回头部", () => {
    const input: ChatMessage[] = [
      { role: "assistant", content: "没有提问的开场白" },
      { role: "user", content: "问题" },
      { role: "assistant", content: "第一段" },
      { role: "assistant", content: "第二段" },
    ];
    const result = composeRequestMessages({
      history: input,
      userContent: "追问",
      memoryPrompt: "记忆块",
    });
    expect(result.messages[0].role).toBe("user");
    expect(textOf(result.messages[0])).not.toContain("记忆块");
    expect(result.messages[1].content).toBe("第一段\n\n第二段");
    expect(textOf(result.messages.at(-1)!)).toContain("记忆块");
  });

  it("超预算触发压缩时，记忆仍只在最后一条 user", () => {
    const long = "上下文预算与缓存命中率".repeat(5);
    const input: ChatMessage[] = [
      { role: "user", content: long },
      { role: "assistant", content: long },
      { role: "user", content: long },
      { role: "assistant", content: long },
    ];
    const result = composeRequestMessages({
      history: input,
      userContent: "继续",
      memoryPrompt: "记忆块",
      contextTokens: 120,
    });
    expect(result.compaction.digestApplied).toBe(true);
    expect(textOf(result.messages.at(-1)!)).toContain("记忆块");
    expect(result.messages.filter((message) => textOf(message).includes("记忆块"))).toHaveLength(1);
    // 压缩提示最多一条，且不会同时出现两条。
    expect(
      result.messages.filter((message) => textOf(message).includes("【较早历史压缩】")).length,
    ).toBeLessThanOrEqual(1);
  });

  it("多模态提问：记忆作为第一个 text part，图片原样保留", () => {
    const image = { type: "image_url" as const, image_url: { url: "data:image/png;base64,AAA" } };
    const result = composeRequestMessages({
      history: [],
      userContent: [{ type: "text", text: "这张图里是什么？" }, image],
      memoryPrompt: "记忆块",
    });
    const last = result.messages.at(-1)!;
    expect(Array.isArray(last.content)).toBe(true);
    const parts = last.content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
    expect(parts[0].type).toBe("text");
    expect(parts[0].text).toContain("记忆块");
    expect(parts[0].text).toContain("这张图里是什么？");
    expect(parts[1]).toEqual(image);
  });

  it("不修改传入的历史数组与消息内容", () => {
    const input = history();
    const snapshot = JSON.stringify(input);
    composeRequestMessages({ history: input, userContent: "追问", memoryPrompt: "记忆块" });
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it("after 记忆放在提问之后，仍在同一条 user 里", () => {
    const result = composeRequestMessages({
      history: [],
      userContent: "问题",
      memoryAfterPrompt: "补充设定",
    });
    const last = result.messages.at(-1)!;
    expect(textOf(last)).toBe("问题\n\n---\n\n补充设定");
  });

  it("对话级系统提示固定在最前，历史前缀仍可缓存", () => {
    const input = history();
    const result = composeRequestMessages({
      history: input,
      userContent: "追问",
      systemPrompt: "本对话只回答项目相关问题。",
    });
    expect(result.systemApplied).toBe(true);
    expect(result.messages[0]).toEqual({ role: "system", content: "本对话只回答项目相关问题。" });
    expect(result.messages.slice(1, input.length + 1)).toEqual(normalizeMessageRoles(input));
  });
});

describe("withMemoryBlock", () => {
  it("空记忆原样返回，不添加分隔线", () => {
    expect(withMemoryBlock("问题", "")).toBe("问题");
  });

  it("字符串提问只加一个分隔线", () => {
    expect(withMemoryBlock("问题", "记忆")).toBe("记忆\n\n---\n\n问题");
  });
});
