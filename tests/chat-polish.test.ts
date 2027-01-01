import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("dompurify", () => ({
  default: {
    sanitize: (html: string) => html,
  },
}));

import { ChatFindBar } from "../src/web/v4/app/views/ChatFindBar";
import {
  ATTACHMENT_URL_CACHE_LIMIT,
  LruCache,
  REFINE_PRESETS,
  buildOutlineItems,
  computeActiveOutlineIndex,
  findInChatMatches,
  formatMemoryRefScore,
  resolveQuoteText,
} from "../src/web/v4/app/views/view-helpers";
import type { UniversalMessage } from "../src/web/v4/types";

function makeMessage(
  partial: Partial<UniversalMessage> & {
    id: string;
    role: UniversalMessage["role"];
    content: string;
  },
): UniversalMessage {
  return {
    createdAt: 1_700_000_000_000,
    ...partial,
  };
}

describe("chat-polish helpers", () => {
  it("evicts least-recently-used entries and calls onEvict when capacity is exceeded", () => {
    const evicted: Array<[string, string]> = [];
    const cache = new LruCache<string, string>(3, (k, v) => {
      evicted.push([k, v]);
    });

    cache.set("a", "blob:a");
    cache.set("b", "blob:b");
    cache.set("c", "blob:c");
    expect(cache.size).toBe(3);

    // 刷新 a 为最近使用，下一步应淘汰 b
    expect(cache.get("a")).toBe("blob:a");
    cache.set("d", "blob:d");

    expect(cache.size).toBe(3);
    expect(cache.has("b")).toBe(false);
    expect(cache.has("a")).toBe(true);
    expect(cache.has("c")).toBe(true);
    expect(cache.has("d")).toBe(true);
    expect(evicted).toEqual([["b", "blob:b"]]);

    // 覆盖已有键时若值不同，回收旧值
    cache.set("a", "blob:a2");
    expect(evicted).toEqual([
      ["b", "blob:b"],
      ["a", "blob:a"],
    ]);

    expect(ATTACHMENT_URL_CACHE_LIMIT).toBe(64);
  });

  it("revokes evicted URLs cleanly on clear()", () => {
    const revoke = vi.fn();
    const cache = new LruCache<string, string>(2, (_k, url) => revoke(url));
    cache.set("k1", "blob:1");
    cache.set("k2", "blob:2");
    cache.clear();
    expect(cache.size).toBe(0);
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(revoke).toHaveBeenCalledWith("blob:1");
    expect(revoke).toHaveBeenCalledWith("blob:2");
  });

  it("computes active outline index from scrolled virtualizer anchor", () => {
    const messages: UniversalMessage[] = [
      makeMessage({ id: "u0", role: "user", content: "第一个问题" }),
      makeMessage({ id: "a1", role: "assistant", content: "回答一" }),
      makeMessage({ id: "u2", role: "user", content: "第二个问题" }),
      makeMessage({ id: "a3", role: "assistant", content: "回答二" }),
      makeMessage({ id: "u4", role: "user", content: "第三个问题" }),
      makeMessage({ id: "a5", role: "assistant", content: "回答三" }),
    ];
    const outline = buildOutlineItems(messages);
    expect(computeActiveOutlineIndex([], 0)).toBeNull();
    expect(computeActiveOutlineIndex(outline, -1)).toBe(0);
    expect(computeActiveOutlineIndex(outline, 0)).toBe(0);
    expect(computeActiveOutlineIndex(outline, 1)).toBe(0);
    expect(computeActiveOutlineIndex(outline, 2)).toBe(2);
    expect(computeActiveOutlineIndex(outline, 3)).toBe(2);
    expect(computeActiveOutlineIndex(outline, 5)).toBe(4);
  });

  it("finds all case-insensitive in-chat matches across messages and active variants", () => {
    const messages: UniversalMessage[] = [
      makeMessage({ id: "m0", role: "user", content: "请介绍一下 React 19 和 react hooks" }),
      makeMessage({
        id: "m1",
        role: "assistant",
        content: "旧版本文本",
        alternatives: [
          { id: "alt0", content: "不包含目标词", createdAt: 1 },
          { id: "alt1", content: "REACT 的新特性包括 React Compiler", createdAt: 2 },
        ],
        activeVariant: 1,
      }),
      makeMessage({ id: "m2", role: "assistant", content: "完全无关" }),
    ];

    expect(findInChatMatches(messages, "   ")).toEqual([]);
    const hits = findInChatMatches(messages, "React");
    expect(hits).toHaveLength(4);
    expect(hits.map((h) => [h.messageIndex, h.occurrenceInMessage])).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
    ]);
    expect(hits[0].messageId).toBe("m0");
    expect(hits[2].messageId).toBe("m1");
  });

  it("prefers non-empty selection and clips quotes by 500 emoji-safe code points", () => {
    const longEmoji = "🚀".repeat(600);
    const clipped = resolveQuoteText(longEmoji, null);
    expect(Array.from(clipped).length).toBeLessThanOrEqual(501);
    expect(clipped.includes("\uFFFD")).toBe(false);

    const selected = "用户选中的片段 ✨";
    expect(resolveQuoteText("整段非常长的内容", selected)).toBe(selected);
    expect(resolveQuoteText("回退整段\n\n\n\n内容", "   ")).toBe("回退整段\n\n内容");
  });

  it("exposes quick-refine presets and formats memory ref scores", () => {
    expect(REFINE_PRESETS.map((p) => p.label)).toEqual([
      "更简短",
      "更详细",
      "换成列表",
      "翻译成英文",
    ]);
    expect(formatMemoryRefScore(0.842)).toBe("84% 相关");
    expect(formatMemoryRefScore(0)).toBe("");
    expect(formatMemoryRefScore(undefined)).toBe("");
  });

  it("renders ChatFindBar with match counter and icon controls", () => {
    const noop = () => undefined;
    const html = renderToStaticMarkup(
      React.createElement(ChatFindBar, {
        query: "react",
        currentIndex: 1,
        totalMatches: 4,
        onQueryChange: noop,
        onNavigate: noop,
        onClose: noop,
      }),
    );
    expect(html).toContain("chat-find-bar");
    expect(html).toContain("2 / 4");
    expect(html).toContain("上一个匹配");
    expect(html).toContain("下一个匹配");

    const emptyHtml = renderToStaticMarkup(
      React.createElement(ChatFindBar, {
        query: "zzz",
        currentIndex: 0,
        totalMatches: 0,
        onQueryChange: noop,
        onNavigate: noop,
        onClose: noop,
      }),
    );
    expect(emptyHtml).toContain("无匹配");
  });
});

describe("chat-polish SSR rendering", () => {
  const originalWindow = globalThis.window;

  beforeAll(() => {
    if (typeof globalThis.window === "undefined") {
      (globalThis as unknown as { window: Record<string, unknown> }).window = {
        innerWidth: 1280,
        innerHeight: 800,
        matchMedia: () => ({
          matches: false,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }),
      };
    }
  });

  afterAll(() => {
    if (originalWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      globalThis.window = originalWindow;
    }
  });

  it("renders user action bar, quick-refine trigger, and memory ref preview card", async () => {
    const { MessageItem } = await import("../src/web/v4/app/views/MessageItem");
    const noop = () => undefined;
    const userHtml = renderToStaticMarkup(
      React.createElement(MessageItem, {
        message: makeMessage({ id: "u1", role: "user", content: "测试用户消息" }),
        index: 0,
        isStreaming: false,
        isRegenerating: false,
        isSpeaking: false,
        isHighlighted: false,
        selectingMode: false,
        isPicked: false,
        onTogglePick: noop,
        onEnterSelect: noop,
        onToggleStar: noop,
        onSpeak: noop,
        onStopSpeech: noop,
        onQuote: noop,
        onRegenerate: noop,
        onEditAndResend: noop,
        onContinue: noop,
        onFork: noop,
        onDelete: noop,
        onSwitchVariant: noop,
        onOpenMemoryRef: noop,
        onOpenLightbox: noop,
      }),
    );
    expect(userHtml).toContain("is-user-actions");
    expect(userHtml).toContain("编辑并重发");
    expect(userHtml).toContain("创建分支");

    const assistantHtml = renderToStaticMarkup(
      React.createElement(MessageItem, {
        message: makeMessage({
          id: "a1",
          role: "assistant",
          content: "回答正文",
          memoryRefs: [
            {
              conversationId: "c1",
              title: "历史设计稿",
              snippet: "采用 Liquid Glass 折射高光规范",
              score: 0.91,
            },
          ],
        }),
        index: 1,
        isStreaming: false,
        isRegenerating: false,
        isSpeaking: false,
        isHighlighted: false,
        selectingMode: false,
        isPicked: false,
        onTogglePick: noop,
        onEnterSelect: noop,
        onToggleStar: noop,
        onSpeak: noop,
        onStopSpeech: noop,
        onQuote: noop,
        onRegenerate: noop,
        onRegenerateWithInstruction: noop,
        onContinue: noop,
        onFork: noop,
        onDelete: noop,
        onSwitchVariant: noop,
        onOpenMemoryRef: noop,
        onOpenLightbox: noop,
      }),
    );
    expect(assistantHtml).toContain("msg-refine-trigger");
    expect(assistantHtml).toContain("message-ref-preview");
    expect(assistantHtml).toContain("91% 相关");
    expect(assistantHtml).toContain("采用 Liquid Glass 折射高光规范");
  });
});
