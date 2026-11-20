import { describe, expect, it } from "vitest";
import { buildChatBody, estimateMessageTokens, trimMessagesToContext, type ChatMessage } from "../src/web/v4/api";
import {
  DEFAULT_MODEL_PARAMETERS,
  normalizeModelParameters,
  resolveModelParameters,
} from "../src/web/v4/types";

const config = {
  baseUrl: "https://api.deepseek.com",
  apiKey: "test",
  model: "deepseek-flash",
};

describe("normalizeModelParameters", () => {
  it("缺字段补默认值，保持旧配置可用", () => {
    expect(normalizeModelParameters(null)).toEqual(DEFAULT_MODEL_PARAMETERS);
    expect(normalizeModelParameters({ temperature: undefined, topP: undefined })).toEqual(
      DEFAULT_MODEL_PARAMETERS,
    );
  });

  it("空字符串和非法值回退默认，越界值夹紧", () => {
    expect(normalizeModelParameters({ temperature: "", topP: "not-a-number" })).toEqual(
      DEFAULT_MODEL_PARAMETERS,
    );
    expect(normalizeModelParameters({ temperature: -1, topP: 2, maxTokens: 999999, contextTokens: -5 })).toEqual({
      temperature: 0,
      topP: 1,
      maxTokens: 8192,
      contextTokens: 0,
    });
  });

  it("接受表单字符串并取整 tokens", () => {
    const params = normalizeModelParameters({
      temperature: "1.25",
      topP: "0.90",
      maxTokens: "1024.4",
      contextTokens: "32768.7",
    });
    expect(params).toEqual({
      temperature: 1.25,
      topP: 0.9,
      maxTokens: 1024,
      contextTokens: 32769,
    });
  });

  it("对话覆盖只改提供的字段，其余继续继承提供商", () => {
    const base = { temperature: 0.3, topP: 0.8, maxTokens: 2048, contextTokens: 32768 };
    const merged = resolveModelParameters(base, { temperature: 1.1 });
    expect(merged).toEqual({ ...base, temperature: 1.1 });
    expect(resolveModelParameters(base, undefined)).toEqual(base);
  });
});

describe("buildChatBody 模型参数", () => {
  const messages: ChatMessage[] = [{ role: "user", content: "hi" }];

  it("下发温度、Top P 与显式最大输出", () => {
    const body = buildChatBody(
      { ...config, temperature: 1.25, topP: 0.9, maxTokens: 1024 },
      messages,
      {},
    );
    expect(body.temperature).toBe(1.25);
    expect(body.top_p).toBe(0.9);
    expect(body.max_tokens).toBe(1024);
  });

  it("最大输出为 0 时不发 max_tokens", () => {
    const body = buildChatBody({ ...config, temperature: 0.3, topP: 0.8, maxTokens: 0 }, messages, {});
    expect(body.temperature).toBe(0.3);
    expect(body.top_p).toBe(0.8);
    expect(body.max_tokens).toBeUndefined();
  });
});

describe("trimMessagesToContext", () => {
  const long = (role: ChatMessage["role"], text: string): ChatMessage => ({ role, content: text });
  const fill = (count: number) => "字".repeat(count);

  it("预算为 0 或不超预算时原样返回", () => {
    const messages = [long("system", "规则"), long("user", "你好")];
    expect(trimMessagesToContext(messages, 0).messages).toBe(messages);
    expect(trimMessagesToContext(messages, 10_000).dropped).toBe(0);
  });

  it("保留 system 与最后一条，从后往前补历史", () => {
    const messages = [
      long("system", "规则"),
      long("user", fill(500)),
      long("assistant", fill(500)),
      long("user", fill(500)),
      long("assistant", fill(500)),
      long("user", "最后的问题"),
    ];
    const result = trimMessagesToContext(messages, 200);
    expect(result.dropped).toBe(4);
    expect(result.messages.map((message) => message.role)).toEqual(["system", "user"]);
    expect(result.messages[1].content).toBe("最后的问题");
  });

  it("历史起点不能是 assistant", () => {
    const messages = [
      long("system", "规则"),
      long("user", "旧问题"),
      long("assistant", fill(200)),
      long("user", "新问题"),
    ];
    const result = trimMessagesToContext(messages, 200);
    expect(result.messages[0].role).toBe("system");
    expect(result.messages[1].role).toBe("user");
    expect(result.messages[1].content).toBe("新问题");
  });

  it("图片按固定 token 计入预算", () => {
    const message: ChatMessage = {
      role: "user",
      content: [
        { type: "text", text: "看图" },
        { type: "image_url", image_url: { url: "data:image/png;base64,xx" } },
      ],
    };
    expect(estimateMessageTokens(message)).toBeGreaterThanOrEqual(1024);
  });
});
