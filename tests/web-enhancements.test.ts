import { beforeEach, describe, expect, it } from "vitest";
import {
  addCustomCategory,
  applyLibrary,
  createEmptyLibrary,
  loadLibrary,
  saveLibrary,
  setLibraryMeta,
} from "../src/web/library";
import { buildHeatmap, computeStats } from "../src/web/stats";
import { buildSearchIndex, search } from "../src/web/search";
import { expandImportedSource } from "../src/web/dataset";
import type { DeepSeekConversation } from "../src/types";
import type { WebSource } from "../src/web/dataset";

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
  clear(): void {
    this.values.clear();
  }
}

function conversation(overrides: Partial<DeepSeekConversation> = {}): DeepSeekConversation {
  return {
    sessionId: "c1",
    title: "示例对话",
    createdAt: 1730000000000,
    updatedAt: 1730000100000,
    category: "编程开发",
    messages: [
      { role: "user", content: "写一个脚本" },
      { role: "assistant", content: "好的" },
    ],
    ...overrides,
  };
}

describe("整理信息库", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: new MemoryStorage(),
    });
  });

  it("把旧分类覆盖迁移到 library v2", () => {
    localStorage.setItem(
      "deepseek-organizer-category-overrides",
      JSON.stringify({ c1: "学习教育" }),
    );
    const library = loadLibrary();
    expect(library.version).toBe(2);
    expect(library.meta.c1?.category).toBe("学习教育");
  });

  it("加载时移除已废弃的默认屏蔽词", () => {
    localStorage.setItem(
      "deepseek-organizer-library-v2",
      JSON.stringify({
        version: 2,
        meta: {},
        customCategories: [],
        settings: {
          protectedWords: [],
          onlyUserMessages: true,
          blockedWords: ["mcp", "gateway", "wails", "token", "claude", "users"],
        },
        preferredSources: {},
      }),
    );

    const loaded = loadLibrary();
    expect(loaded.settings.blockedWords).toEqual(["users"]);
    const stored = JSON.parse(localStorage.getItem("deepseek-organizer-library-v2")!) as {
      settings: { blockedWords: string[] };
    };
    expect(stored.settings.blockedWords).toEqual(["users"]);

    // 迁移只做一次：用户之后手动重新屏蔽 mcp，刷新后应保留。
    loaded.settings.blockedWords.push("mcp");
    saveLibrary(loaded);
    expect(loadLibrary().settings.blockedWords).toContain("mcp");
  });

  it("保存星标、标签与离线设置，并应用到对话", () => {
    const library = createEmptyLibrary();
    setLibraryMeta(library, "c1", { starred: true, tags: ["重要", "复习"] });
    addCustomCategory(library, "我的分类");
    library.settings.onlyUserMessages = false;
    library.settings.blockedWords = ["Users", " main ", "users"];
    saveLibrary(library);

    const loaded = loadLibrary();
    expect(loaded.meta.c1?.starred).toBe(true);
    expect(loaded.meta.c1?.tags).toEqual(["重要", "复习"]);
    expect(loaded.customCategories).toContain("我的分类");
    expect(loaded.settings.onlyUserMessages).toBe(false);
    expect(loaded.settings.blockedWords).toEqual(["users", "main"]);

    const target = conversation();
    applyLibrary([target], loaded);
    expect(target.starred).toBe(true);
    expect(target.tags).toEqual(["重要", "复习"]);
  });

  it("取消星标会清理对应字段", () => {
    const library = createEmptyLibrary();
    setLibraryMeta(library, "c1", { starred: true, category: "写作创作" });
    setLibraryMeta(library, "c1", { starred: false, category: "" });
    expect(library.meta.c1).toBeUndefined();
  });
});

describe("统计", () => {
  it("汇总数量、分类、月份与活跃日", () => {
    const stats = computeStats([
      conversation({ sessionId: "a", starred: true, tags: ["标签一"] }),
      conversation({
        sessionId: "b",
        category: "学术研究",
        messages: [
          {
            role: "assistant",
            content: "答案",
            thinking: "思考",
            sources: [{ title: "来源", url: "https://example.com" }],
            attachments: [{ name: "图.png", size: 10 }],
          },
        ],
      }),
    ]);

    expect(stats.conversations).toBe(2);
    expect(stats.messages).toBe(3);
    expect(stats.starred).toBe(1);
    expect(stats.withImages).toBe(1);
    expect(stats.withSources).toBe(1);
    expect(stats.withThinking).toBe(1);
    expect(stats.categories.map((item) => item.key)).toContain("学术研究");
    expect(stats.months).toHaveLength(1);
    expect(stats.activeDays).toBe(1);
    expect(stats.tags[0]).toMatchObject({ key: "标签一", count: 1 });
  });

  it("生成固定长度的热力图并标出有数据的日期", () => {
    const days = new Map([["2026-10-20", 3]]);
    const heatmap = buildHeatmap(days, new Date(2026, 9, 20, 12), 14);
    expect(heatmap).toHaveLength(14);
    expect(heatmap.at(-1)?.key).toBe("2026-10-25");
    const active = heatmap.find((day) => day.key === "2026-10-20");
    expect(active?.count).toBe(3);
    expect(active?.level).toBe(4);
  });
});

describe("搜索分页与命中范围", () => {
  const conversations = [
    conversation({ sessionId: "title", title: "代码标题", messages: [{ role: "user", content: "正文无关键词" }] }),
    conversation({ sessionId: "body", title: "普通标题", messages: [{ role: "user", content: "正文里有代码" }] }),
    conversation({ sessionId: "both", title: "代码标题二", messages: [{ role: "user", content: "代码正文" }] }),
  ];
  const index = buildSearchIndex(conversations);

  it("limit 与 offset 分页，conversationCount 保持总数", () => {
    const first = search(index, "代码", { limit: 1 });
    const second = search(index, "代码", { limit: 1, offset: 1 });
    expect(first.conversationCount).toBe(3);
    expect(first.results).toHaveLength(1);
    expect(second.results).toHaveLength(1);
    expect(second.results[0].conversation.sessionId).not.toBe(first.results[0].conversation.sessionId);
  });

  it("matchScope=title 只匹配标题，body 只匹配正文", () => {
    const titleOnly = search(index, "代码", { matchScope: "title" });
    expect(titleOnly.results.map((result) => result.conversation.sessionId).sort()).toEqual([
      "both",
      "title",
    ]);
    const bodyOnly = search(index, "代码", { matchScope: "body" });
    expect(bodyOnly.results.map((result) => result.conversation.sessionId).sort()).toEqual([
      "body",
      "both",
    ]);
  });
});

describe("来源 provenance 展开", () => {
  it("按来源拆分并加序号标签", () => {
    const source: WebSource = {
      id: "export",
      fileName: "merged.zip",
      importedAt: 1,
      contentHash: "hash",
      conversations: [conversation({ sessionId: "a" }), conversation({ sessionId: "b" })],
      provenance: [
        { id: "s1", fileName: "conversations.json", importedAt: 1, conversationIds: ["a"] },
        { id: "s2", fileName: "conversations.json", importedAt: 2, conversationIds: ["b"] },
      ],
    };
    const expanded = expandImportedSource(source);
    expect(expanded).toHaveLength(2);
    expect(expanded[0].fileName).toBe("conversations.json（来源 1）");
    expect(expanded[1].fileName).toBe("conversations.json（来源 2）");
    expect(expanded[0].conversations.map((item) => item.sessionId)).toEqual(["a"]);
  });
});
