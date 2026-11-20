import { describe, expect, it } from "vitest";
import { shouldShowMobileEmptyState } from "../src/web/v4/mobile-empty";

const base = { isMobile: true, view: "conversation", conversationCount: 0, hasDraft: false };

describe("shouldShowMobileEmptyState", () => {
  it("移动端空库且没有草稿时显示引导", () => {
    expect(shouldShowMobileEmptyState(base)).toBe(true);
  });

  it("新建对话草稿后必须让开，否则会盖住输入框", () => {
    expect(shouldShowMobileEmptyState({ ...base, hasDraft: true })).toBe(false);
  });

  it("已有对话、非移动端、非对话视图都不显示", () => {
    expect(shouldShowMobileEmptyState({ ...base, conversationCount: 1 })).toBe(false);
    expect(shouldShowMobileEmptyState({ ...base, isMobile: false })).toBe(false);
    expect(shouldShowMobileEmptyState({ ...base, view: "settings" })).toBe(false);
  });
});
