import { describe, expect, it } from "vitest";
import {
  DEFAULT_SEARCH_FILTERS,
  categoryOptions,
  conversationModel,
  filterConversations,
  highlightSnippet,
  modelOptions,
  searchFilterCount,
  searchFilterSignature,
} from "../src/web/v4/search-filters";
import type { UniversalConversation, UniversalMessage } from "../src/web/v4/types";

const NOW = Date.parse("2026-11-19T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

function message(id: string, content: string, model?: string): UniversalMessage {
  return { id, role: "assistant", content, createdAt: NOW, model };
}

function conversation(
  overrides: Partial<UniversalConversation> & Pick<UniversalConversation, "id" | "title">,
): UniversalConversation {
  return {
    platform: "deepseek",
    source: "api",
    model: "deepseek-flash",
    messages: [message(`${overrides.id}-m1`, "默认消息")],
    createdAt: NOW - DAY,
    updatedAt: NOW - DAY,
    ...overrides,
  };
}

const DATA: UniversalConversation[] = [
  conversation({ id: "a", title: "本周预算", model: "deepseek-flash", category: "工作", updatedAt: NOW - 2 * DAY }),
  conversation({ id: "b", title: "导入的旅行计划", source: "import", model: undefined, category: "生活", updatedAt: NOW - 20 * DAY, messages: [message("b-m1", "旅行计划", "kimi")] }),
  conversation({ id: "c", title: "旧归档", model: "deepseek-pro", updatedAt: NOW - 100 * DAY }),
];

describe("search filters", () => {
  it("按时间、来源、模型、标签叠加过滤", () => {
    expect(filterConversations(DATA, { ...DEFAULT_SEARCH_FILTERS, time: "30d" }, NOW).map((item) => item.id)).toEqual(["a", "b"]);
    expect(filterConversations(DATA, { ...DEFAULT_SEARCH_FILTERS, source: "import" }, NOW).map((item) => item.id)).toEqual(["b"]);
    expect(filterConversations(DATA, { ...DEFAULT_SEARCH_FILTERS, model: "deepseek-pro" }, NOW).map((item) => item.id)).toEqual(["c"]);
    expect(filterConversations(DATA, { ...DEFAULT_SEARCH_FILTERS, category: "工作" }, NOW).map((item) => item.id)).toEqual(["a"]);
  });

  it("模型缺失时回退到消息级模型", () => {
    expect(conversationModel(DATA[1])).toBe("kimi");
    expect(modelOptions(DATA)).toContain("kimi");
    expect(categoryOptions(DATA)).toContain("未分类");
  });

  it("筛选签名与计数稳定", () => {
    expect(searchFilterCount(DEFAULT_SEARCH_FILTERS)).toBe(0);
    expect(searchFilterCount({ time: "7d", model: "kimi", source: "all", category: "all" })).toBe(2);
    expect(searchFilterSignature(DEFAULT_SEARCH_FILTERS)).toBe("all|all|all|all");
  });
});

describe("highlightSnippet", () => {
  it("高亮完整查询与分词，并转义 HTML", () => {
    const html = highlightSnippet("预算是 <b>3000</b>，预算要压缩", "预算 压缩");
    expect(html).toContain("<mark>预算</mark>");
    expect(html).toContain("<mark>压缩</mark>");
    expect(html).toContain("&lt;b&gt;");
  });

  it("没有查询词时只做转义", () => {
    expect(highlightSnippet("a<b", " ")).toBe("a&lt;b");
  });
});
