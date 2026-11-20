import { describe, expect, it } from "vitest";
import { ApiError, apiErrorText, messageTerminalFor, normalizeFinishReason, parseStreamEvent } from "../src/web/v4/api";

describe("DeepSeek 结束原因", () => {
  it("stop / length / refusal / content_filter 都算结束", () => {
    for (const [raw, expected] of [
      ["stop", "stop"],
      ["length", "length"],
      ["refusal", "refusal"],
      ["content_filter", "content_filter"],
      ["end_turn", "stop"],
      ["max_tokens", "length"],
    ] as const) {
      expect(normalizeFinishReason(raw)).toBe(expected);
    }
    for (const raw of ["stop", "length", "refusal", "content_filter"]) {
      const parsed = parseStreamEvent({ choices: [{ delta: {}, finish_reason: raw }] });
      expect(parsed.finishReason).toBe(raw);
      expect(parsed.finished).toBe(true);
    }
  });

  it("Anthropic 兼容接口的顶层 stop_reason 也认", () => {
    const refusal = parseStreamEvent({ stop_reason: "refusal" });
    expect(refusal.finishReason).toBe("refusal");
    expect(refusal.finished).toBe(true);
    const endTurn = parseStreamEvent({ stop_reason: "end_turn" });
    expect(endTurn.finishReason).toBe("stop");
  });

  it("未知结束原因不猜成功", () => {
    const parsed = parseStreamEvent({ choices: [{ delta: { content: "半截" }, finish_reason: "weird" }] });
    expect(parsed.finishReason).toBe("weird");
    expect(parsed.finished).toBe(false);
    expect(parsed.content).toBe("半截");
  });
});

describe("无名 SSE 错误帧", () => {
  it("只带 error.message 的帧保留原文", () => {
    const parsed = parseStreamEvent({ error: { message: "等待生成开始超时" } });
    expect(parsed.errorMessage).toBe("等待生成开始超时");
    expect(parsed.content).toBe("");
  });

  it("error 是字符串时同样保留", () => {
    expect(parseStreamEvent({ error: "上游断流" }).errorMessage).toBe("上游断流");
  });

  it("普通 message 字段不当错误；缺 message 的无名帧也不报", () => {
    expect(parseStreamEvent({ message: "正常提示" }).errorMessage).toBeUndefined();
    expect(parseStreamEvent({ error: { code: "X" } }).errorMessage).toBeUndefined();
  });
});

describe("尾部提示映射", () => {
  it("正常 stop 有正文不写提示", () => {
    expect(messageTerminalFor("stop", "有内容")).toBeUndefined();
  });

  it("空答复即使 finish_reason=stop 也标 empty", () => {
    expect(messageTerminalFor("stop", "   ")).toBe("empty");
    expect(messageTerminalFor(undefined, "")).toBe("empty");
  });

  it("refusal / content_filter / length 优先于 empty", () => {
    expect(messageTerminalFor("refusal", "")).toBe("refusal");
    expect(messageTerminalFor("content_filter", "半截")).toBe("content_filter");
    expect(messageTerminalFor("length", "半截")).toBe("length");
  });
});

describe("错误文案", () => {
  it("402 与 400 分开报", () => {
    expect(apiErrorText(new ApiError(402, ""))).toContain("余额不足");
    expect(apiErrorText(new ApiError(400, "model not found"))).toContain("model not found");
    expect(apiErrorText(new ApiError(400, ""))).toContain("请求");
  });

  it("无名错误帧的 status 0 显示服务端原文", () => {
    expect(apiErrorText(new ApiError(0, "等待生成开始超时"))).toBe("等待生成开始超时");
  });
});
