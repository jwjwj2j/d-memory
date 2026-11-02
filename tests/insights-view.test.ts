import { describe, expect, it } from "vitest";
import {
  buildInsightsSourceShare,
  buildInsightsStats,
  filterInsightsConversations,
  insightsRangeStart,
} from "../src/web/v4/components/insights-data";
import type { ChatPlatform } from "../src/types";
import type { UniversalConversation, UniversalMessage } from "../src/web/v4/types";

const NOW = new Date(2026, 10, 2, 12, 0, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;

function message(content: string, daysAgo: number, role: UniversalMessage["role"] = "user"): UniversalMessage {
  return {
    id: `${role}-${daysAgo}-${content}`,
    role,
    content,
    createdAt: NOW - daysAgo * DAY,
    source: "import",
  };
}

function conversation(
  id: string,
  platform: ChatPlatform,
  source: "import" | "api",
  messages: UniversalMessage[],
): UniversalConversation {
  return {
    id,
    title: id,
    platform,
    source,
    messages,
    createdAt: messages[0]?.createdAt ?? NOW,
    updatedAt: messages[messages.length - 1]?.createdAt ?? NOW,
  };
}

const conversations: UniversalConversation[] = [
  conversation("api-new", "deepseek", "api", [message("近期提问", 2), message("近期回答", 2, "assistant")]),
  conversation("import-new", "chatgpt", "import", [message("三天前的问题", 3)]),
  conversation("import-old", "deepseek", "import", [message("很久以前", 40)]),
  conversation("mixed", "claude", "import", [message("旧消息", 30), message("新消息", 1)]),
];

describe("insightsRangeStart", () => {
  it("全部周期返回 0", () => {
    expect(insightsRangeStart("all", NOW)).toBe(0);
  });

  it("按天数向前滚动", () => {
    expect(insightsRangeStart("7", NOW)).toBe(NOW - 7 * DAY);
    expect(insightsRangeStart("30", NOW)).toBe(NOW - 30 * DAY);
    expect(insightsRangeStart("365", NOW)).toBe(NOW - 365 * DAY);
  });
});

describe("filterInsightsConversations", () => {
  it("平台筛选只保留匹配平台", () => {
    const result = filterInsightsConversations(conversations, "deepseek", "all", NOW);
    expect(result.map((item) => item.id)).toEqual(["api-new", "import-old"]);
  });

  it("周期筛选只保留周期内仍有消息的对话", () => {
    const result = filterInsightsConversations(conversations, "all", "7", NOW);
    expect(result.map((item) => item.id)).toEqual(["api-new", "import-new", "mixed"]);
  });

  it("平台与周期同时生效", () => {
    const result = filterInsightsConversations(conversations, "chatgpt", "7", NOW);
    expect(result.map((item) => item.id)).toEqual(["import-new"]);
  });
});

describe("buildInsightsStats", () => {
  it("全部周期统计所有消息与活跃天", () => {
    const stats = buildInsightsStats(conversations, 0);
    expect(stats).toEqual({ conversations: 4, messages: 6, characters: 24, activeDays: 5 });
  });

  it("周期内只统计命中消息，避免旧消息抬高近期数字", () => {
    const filtered = filterInsightsConversations(conversations, "all", "7", NOW);
    const stats = buildInsightsStats(filtered, insightsRangeStart("7", NOW));
    expect(stats.conversations).toBe(3);
    expect(stats.messages).toBe(4);
    expect(stats.characters).toBe("近期提问近期回答三天前的问题新消息".length);
    expect(stats.activeDays).toBe(3);
  });
});

describe("buildInsightsSourceShare", () => {
  it("按对话来源统计 API 与导入", () => {
    const share = buildInsightsSourceShare(conversations);
    expect(share).toEqual([
      { label: "API 生成", count: 1 },
      { label: "导入历史", count: 3 },
    ]);
  });

  it("空集合返回全零", () => {
    expect(buildInsightsSourceShare([])).toEqual([
      { label: "API 生成", count: 0 },
      { label: "导入历史", count: 0 },
    ]);
  });
});
