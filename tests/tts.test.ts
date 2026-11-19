import { afterEach, describe, expect, it, vi } from "vitest";
import { SpeechPlayer, splitSpeechSegments } from "../src/web/v4/tts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("朗读分段", () => {
  it("空文本返回空数组", () => {
    expect(splitSpeechSegments("   \n\n  ")).toEqual([]);
  });

  it("按空行分段并压平段内空白", () => {
    expect(splitSpeechSegments("第一段\n第二行\n\n第二段")).toEqual(["第一段 第二行", "第二段"]);
  });

  it("超长段落按句末标点切分，每段不超过上限", () => {
    const text = "这是一个很长的句子，需要被切分。再补一句。最后一句！";
    const segments = splitSpeechSegments(text, 10);
    expect(segments.join("")).toBe(text);
    for (const segment of segments) expect(segment.length).toBeLessThanOrEqual(10);
  });

  it("没有标点的超长段落硬切，不丢字符", () => {
    const text = "abcdefghijklmnop";
    const segments = splitSpeechSegments(text, 6);
    expect(segments.join("")).toBe(text);
    expect(segments.every((segment) => segment.length <= 6)).toBe(true);
  });

  it("保留单段短文本不切", () => {
    expect(splitSpeechSegments("你好，世界。")).toEqual(["你好，世界。"]);
  });

  it("同一消息同一音色第二次朗读命中缓存，不重复合成", async () => {
    class FakeAudio {
      src = "";
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play(): Promise<void> {
        queueMicrotask(() => this.onended?.());
        return Promise.resolve();
      }
      pause(): void {}
    }
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:speech",
      revokeObjectURL: () => {},
    });

    const synthesize = vi.fn(async (text: string) => new Blob([text], { type: "audio/wav" }));
    const player = new SpeechPlayer(synthesize);
    await player.play(["第一段"], "message:voice", {});
    await player.play(["第一段"], "message:voice", {});
    expect(synthesize).toHaveBeenCalledTimes(1);
  });

  it("重试从失败段开始，不重新合成前面的成功段", async () => {
    class FakeAudio {
      src = "";
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play(): Promise<void> {
        queueMicrotask(() => this.onended?.());
        return Promise.resolve();
      }
      pause(): void {}
    }
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:speech",
      revokeObjectURL: () => {},
    });

    const synthesize = vi.fn(async (text: string) => new Blob([text], { type: "audio/wav" }));
    const player = new SpeechPlayer(synthesize);
    await player.play(["第一段", "第二段", "第三段"], "message:voice", {}, 1);
    expect(synthesize.mock.calls.map(([text]) => text)).toEqual(["第二段", "第三段"]);
  });
});
