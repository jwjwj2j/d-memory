import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("dompurify", () => ({
  default: {
    sanitize: (html: string) => html,
  },
}));
import { SETTINGS_INDEX } from "../src/web/v4/settings-index";
import type { TabState, UniversalConversation, UniversalMessage } from "../src/web/v4/types";
import {
  QUICK_PROMPTS,
  buildOutlineItems,
  collectAvailablePlatforms,
  filterBookmarkedByQuery,
  formatBackupTimestamp,
  formatFileSize,
  formatModelParamsSummary,
  formatTokenCount,
  remainingTrashDays,
  terminalNoticeText,
} from "../src/web/v4/app/views/view-helpers";
import { collectBookmarkedMessages } from "../src/web/v4/bookmarks";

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

function makeConversation(
  partial: Partial<UniversalConversation> & { id: string; title: string },
): UniversalConversation {
  return {
    platform: "deepseek",
    source: "api",
    messages: [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...partial,
  };
}

describe("React 19 views helpers & contracts", () => {
  it("extracts user turns cleanly for the right-side Outline panel", () => {
    const messages: UniversalMessage[] = [
      makeMessage({ id: "m1", role: "user", content: "第一轮提问：如何架构 React 19 虚拟列表？" }),
      makeMessage({ id: "m2", role: "assistant", content: "可以使用 @tanstack/react-virtual…" }),
      makeMessage({ id: "m3", role: "user", content: "   \n  " }),
      makeMessage({
        id: "m4",
        role: "user",
        content: "这是一个非常非常长的第二轮提问内容，用来测试超过最大截断长度时是否正确拼接省略号",
      }),
    ];

    const outline = buildOutlineItems(messages, 20);
    expect(outline).toHaveLength(2);
    expect(outline[0]).toMatchObject({ index: 0, id: "m1" });
    expect(outline[1].index).toBe(3);
    expect(outline[1].label.endsWith("…")).toBe(true);
    expect(outline[1].label.length).toBe(21);
  });

  it("formats tokens, file sizes, terminal notices, and model param summaries", () => {
    expect(formatTokenCount(12345)).toBe("12,345");
    expect(formatTokenCount(Number.NaN)).toBe("0");
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2048)).toBe("2.0 KB");
    expect(formatFileSize(3 * 1024 * 1024)).toBe("3.0 MB");
    expect(formatFileSize(undefined)).toBe("");

    expect(terminalNoticeText("length")).toContain("上限");
    expect(terminalNoticeText("refusal")).toContain("拒绝");
    expect(terminalNoticeText("content_filter")).toContain("安全过滤");
    expect(terminalNoticeText("empty")).toContain("没有可显示");
    expect(terminalNoticeText(undefined)).toBe("");

    expect(
      formatModelParamsSummary({
        temperature: 0.3,
        topP: 0.9,
        maxTokens: 2048,
        contextTokens: 16384,
      }),
    ).toBe("T=0.3 · P=0.9 · Max=2048 · Ctx=16384");
    expect(
      formatModelParamsSummary({ temperature: 0.7, topP: 1, maxTokens: 0, contextTokens: 0 }),
    ).toBe("T=0.7 · P=1");
  });

  it("collects available platforms & filters bookmarked highlights", () => {
    const convs: UniversalConversation[] = [
      makeConversation({
        id: "c1",
        title: "SQLite 迁移设计",
        platform: "deepseek",
        messages: [
          makeMessage({
            id: "a1",
            role: "assistant",
            content: "启用 WAL 模式与 FTS5 全文检索索引",
            starred: true,
            model: "deepseek-flash",
          }),
        ],
      }),
      makeConversation({
        id: "c2",
        title: "液态玻璃规范",
        platform: "claude",
        messages: [
          makeMessage({
            id: "a2",
            role: "assistant",
            content: "使用 backdrop-filter 与折射高光描边",
            starred: true,
            model: "claude-sonnet",
          }),
        ],
      }),
      makeConversation({
        id: "c3",
        title: "已删除对话",
        platform: "chatgpt",
        isDeleted: true,
      }),
    ];

    expect(collectAvailablePlatforms(convs)).toEqual(["all", "deepseek", "claude"]);

    const bookmarks = collectBookmarkedMessages(convs, 20);
    expect(bookmarks).toHaveLength(2);
    expect(filterBookmarkedByQuery(bookmarks, "fts5")).toHaveLength(1);
    expect(filterBookmarkedByQuery(bookmarks, "液态玻璃")).toHaveLength(1);
    expect(filterBookmarkedByQuery(bookmarks, "")).toHaveLength(2);
  });

  it("computes remaining trash retention days and backup timestamps accurately", () => {
    const now = 1_700_000_000_000;
    const oneDayMs = 24 * 60 * 60 * 1000;
    expect(remainingTrashDays(now, now)).toBe(3);
    expect(remainingTrashDays(now - oneDayMs - 1000, now)).toBe(2);
    expect(remainingTrashDays(now - 4 * oneDayMs, now)).toBe(0);

    expect(formatBackupTimestamp(null)).toBe("从未备份");
    expect(formatBackupTimestamp(0)).toBe("从未备份");
    expect(formatBackupTimestamp(1_700_000_000)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  it("exposes starter quick prompts including /search command", () => {
    expect(QUICK_PROMPTS.length).toBeGreaterThanOrEqual(4);
    expect(QUICK_PROMPTS.some((p) => p.prompt.startsWith("/search"))).toBe(true);
  });

  it("preserves every SETTINGS_INDEX anchor id inside SettingsView.tsx", () => {
    const settingsViewPath = path.resolve(
      process.cwd(),
      "src/web/v4/app/views/SettingsView.tsx",
    );
    const source = fs.readFileSync(settingsViewPath, "utf8");
    for (const entry of SETTINGS_INDEX) {
      expect(source, `Missing anchor id="${entry.anchorId}" for ${entry.id}`).toContain(
        `id="${entry.anchorId}"`,
      );
    }
  });
});

describe("React 19 views SSR smoke rendering", () => {
  const originalWindow = globalThis.window;

  beforeAll(() => {
    if (typeof globalThis.window === "undefined") {
      (globalThis as unknown as { window: Record<string, unknown> }).window = {
        innerWidth: 1280,
        innerHeight: 800,
        matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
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

  it("renders MessageItem with thinking, sources, refs, variants, and continue button", async () => {
    const { MessageItem } = await import("../src/web/v4/app/views/MessageItem");
    const noop = () => undefined;
    const msg = makeMessage({
      id: "assistant-1",
      role: "assistant",
      content: "测试正文内容",
      thinking: "先分析问题边界",
      model: "deepseek-flash",
      starred: true,
      terminal: "length",
      sources: [{ url: "https://example.com/doc", title: "示例文档", site: "Example" }],
      memoryRefs: [
        { conversationId: "c1", title: "历史架构笔记", snippet: "核心要点", score: 0.9 },
      ],
      alternatives: [
        { id: "alt1", content: "第一版", createdAt: 1_700_000_000_000 },
        { id: "alt2", content: "第二版内容", createdAt: 1_700_000_001_000 },
      ],
      activeVariant: 1,
    });

    const html = renderToStaticMarkup(
      React.createElement(MessageItem, {
        message: msg,
        index: 1,
        conversationSource: "api",
        conversationModel: "deepseek-flash",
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
        onContinue: noop,
        onFork: noop,
        onDelete: noop,
        onSwitchVariant: noop,
        onOpenMemoryRef: noop,
        onOpenLightbox: noop,
      }),
    );

    expect(html).toContain("思考过程");
    expect(html).toContain("先分析问题边界");
    expect(html).toContain("继续生成");
    expect(html).toContain("示例文档");
    expect(html).toContain("来自《历史架构笔记》");
    expect(html).toContain("2/2");
    expect(html).toContain("is-starred");
  });

  it("renders ChatView (empty state), Composer, InsightsView, SearchView, and SettingsView cleanly", async () => {
    const [
      { ChatView },
      { Composer },
      { InsightsView },
      { SearchView },
      { SettingsView },
    ] = await Promise.all([
      import("../src/web/v4/app/views/ChatView"),
      import("../src/web/v4/app/views/Composer"),
      import("../src/web/v4/app/views/InsightsView"),
      import("../src/web/v4/app/views/SearchView"),
      import("../src/web/v4/app/views/SettingsView"),
    ]);

    const draftTab: TabState = {
      id: "draft-1",
      kind: "conversation",
      title: "新对话",
      draft: true,
      inputDraft: "/sea",
    };
    const chatHtml = renderToStaticMarkup(React.createElement(ChatView, { tab: draftTab }));
    expect(chatHtml).toContain("把一个问题留给记忆");
    expect(chatHtml).toContain("quick-prompt-chip");
    expect(chatHtml).not.toContain("tab-panel");

    const composerHtml = renderToStaticMarkup(React.createElement(Composer, { tab: draftTab }));
    expect(composerHtml).toContain("slash-popover");
    expect(composerHtml).toContain("/search");

    const insightsHtml = renderToStaticMarkup(React.createElement(InsightsView));
    expect(insightsHtml).toContain("记忆洞察");
    expect(insightsHtml).toContain("精选摘录");
    expect(insightsHtml).toContain("onboarding-card");
    expect(insightsHtml).not.toContain("tab-panel");

    const searchTab: TabState = {
      id: "search-1",
      kind: "search",
      title: "检索",
      searchQuery: "",
    };
    const searchHtml = renderToStaticMarkup(React.createElement(SearchView, { tab: searchTab }));
    expect(searchHtml).toContain("本地意图与全文检索");
    expect(searchHtml).toContain("search-filter-bar");
    expect(searchHtml).not.toContain("tab-panel");

    const settingsHtml = renderToStaticMarkup(React.createElement(SettingsView));
    expect(settingsHtml).toContain("settings-providers");
    expect(settingsHtml).toContain("settings-wallpaper");
    expect(settingsHtml).toContain("settings-memory-entries");
    expect(settingsHtml).not.toContain("tab-panel");
  });
});
