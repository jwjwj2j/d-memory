import { describe, expect, it } from "vitest";
import {
  endsOnBlockBoundary,
  isPinnedToBottom,
  planStreamRender,
  STREAM_FULL_RENDER_INTERVAL_MS,
  STREAM_PIN_THRESHOLD_PX,
} from "../src/web/v4/stream-render";

describe("流式渲染节奏", () => {
  it("首帧必须走整段重排，否则结构出不来", () => {
    expect(
      planStreamRender({ sinceFullRenderMs: 0, delta: "标题", renderedLength: 0, latestLength: 2 }),
    ).toBe("full");
  });

  it("距上次整段重排不足间隔时只追加尾段", () => {
    expect(
      planStreamRender({
        sinceFullRenderMs: STREAM_FULL_RENDER_INTERVAL_MS - 1,
        delta: "普通文字",
        renderedLength: 100,
        latestLength: 104,
      }),
    ).toBe("append");
  });

  it("到点后强制整段重排", () => {
    expect(
      planStreamRender({
        sinceFullRenderMs: STREAM_FULL_RENDER_INTERVAL_MS,
        delta: "普通文字",
        renderedLength: 100,
        latestLength: 104,
      }),
    ).toBe("full");
  });

  it("新文本落在空行边界时立刻整段重排", () => {
    expect(
      planStreamRender({ sinceFullRenderMs: 10, delta: "第一段\n\n", renderedLength: 100, latestLength: 107 }),
    ).toBe("full");
  });

  it("新文本落在代码围栏边界时立刻整段重排", () => {
    expect(
      planStreamRender({ sinceFullRenderMs: 10, delta: "代码\n```\n", renderedLength: 100, latestLength: 110 }),
    ).toBe("full");
  });

  it("没有新增文本时不重排", () => {
    expect(
      planStreamRender({ sinceFullRenderMs: 500, delta: "", renderedLength: 100, latestLength: 100 }),
    ).toBe("append");
  });

  it("时间值异常时保守走整段重排", () => {
    expect(
      planStreamRender({
        sinceFullRenderMs: Number.NaN,
        delta: "文字",
        renderedLength: 100,
        latestLength: 104,
      }),
    ).toBe("full");
  });
});

describe("块边界识别", () => {
  it("识别空行、标题、代码围栏、分隔线", () => {
    expect(endsOnBlockBoundary("前文\n\n")).toBe(true);
    expect(endsOnBlockBoundary("前文\n## 小标题")).toBe(true);
    expect(endsOnBlockBoundary("```ts\nconst a = 1;\n```\n")).toBe(true);
    expect(endsOnBlockBoundary("---\n")).toBe(true);
  });

  it("单换行与普通句末不算块边界", () => {
    expect(endsOnBlockBoundary("前文\n后文")).toBe(false);
    expect(endsOnBlockBoundary("一句话。")).toBe(false);
    expect(endsOnBlockBoundary("")).toBe(false);
  });
});

describe("是否贴着底部", () => {
  it("距底部在阈值内视为贴底", () => {
    expect(isPinnedToBottom(900, 1000, 90)).toBe(true);
  });

  it("用户上滑超过阈值后不再跟随", () => {
    expect(isPinnedToBottom(100, 1000, 400)).toBe(false);
  });

  it("阈值可调，默认值公开", () => {
    const scrolled = 1000 - STREAM_PIN_THRESHOLD_PX - 90 - 1;
    expect(isPinnedToBottom(scrolled, 1000, 90)).toBe(false);
    expect(isPinnedToBottom(scrolled, 1000, 90, STREAM_PIN_THRESHOLD_PX + 1)).toBe(true);
  });

  it("度量值异常时保守跟随", () => {
    expect(isPinnedToBottom(Number.NaN, 1000, 90)).toBe(true);
  });
});
