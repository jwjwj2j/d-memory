import { describe, expect, it } from "vitest";
import { scrollTopButtonHidden } from "../src/web/v4/scroll-affordance";

describe("回到顶部按钮显隐", () => {
  it("已经在顶部时隐藏：点了也没用", () => {
    expect(scrollTopButtonHidden({ scrollTop: 0, fromBottom: 9000, viewport: 600 })).toBe(true);
    expect(scrollTopButtonHidden({ scrollTop: 1, fromBottom: 9000, viewport: 600 })).toBe(true);
  });

  it("上翻到中途且离底部超过一屏时出现", () => {
    expect(scrollTopButtonHidden({ scrollTop: 600, fromBottom: 8400, viewport: 600 })).toBe(false);
  });

  it("贴着底部、或内容不足一屏时隐藏", () => {
    expect(scrollTopButtonHidden({ scrollTop: 8400, fromBottom: 0, viewport: 600 })).toBe(true);
    expect(scrollTopButtonHidden({ scrollTop: 30, fromBottom: 400, viewport: 600 })).toBe(true);
  });

  it("2 像素抖动不触发显示", () => {
    expect(scrollTopButtonHidden({ scrollTop: 2, fromBottom: 9000, viewport: 600 })).toBe(true);
    expect(scrollTopButtonHidden({ scrollTop: 3, fromBottom: 9000, viewport: 600 })).toBe(false);
  });
});
