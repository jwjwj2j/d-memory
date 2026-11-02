/**
 * 洞察 dataset：纯派生函数，不依赖 DOM、ECharts 或任何浏览器全局。
 * 统计口径与数据源占比都从这里出，测试直接打在这个 interface 上。
 */
import type { ChatPlatform } from "../../../types";
import type { UniversalConversation } from "../types";
import { localDateKey } from "../../stats";

export type InsightsRange = "all" | "7" | "30" | "365";

export interface InsightsStats {
  conversations: number;
  messages: number;
  characters: number;
  activeDays: number;
}

export interface InsightsKeyword {
  word: string;
  score: number;
}

export interface InsightsSourceItem {
  label: string;
  count: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 统计卡数字的统一缩略口径。 */
export function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

/** 周期起点（ms）；全部周期返回 0。 */
export function insightsRangeStart(range: InsightsRange, now = Date.now()): number {
  if (range === "all") return 0;
  return now - Number(range) * DAY_MS;
}

/** 平台 + 周期筛选：周期内至少要有一条消息，对话才留在集合里。 */
export function filterInsightsConversations(
  conversations: UniversalConversation[],
  platform: ChatPlatform | "all",
  range: InsightsRange,
  now = Date.now(),
): UniversalConversation[] {
  const platformScoped =
    platform === "all" ? conversations : conversations.filter((conversation) => conversation.platform === platform);
  const start = insightsRangeStart(range, now);
  if (!start) return platformScoped;
  return platformScoped.filter((conversation) =>
    conversation.messages.some((message) => (message.createdAt || conversation.updatedAt) >= start),
  );
}

/** 统计口径：周期内只累计命中消息，对话数按筛选后的集合计。 */
export function buildInsightsStats(conversations: UniversalConversation[], rangeStart: number): InsightsStats {
  const days = new Set<string>();
  let messages = 0;
  let characters = 0;
  for (const conversation of conversations) {
    for (const message of conversation.messages) {
      const timestamp = message.createdAt || conversation.updatedAt;
      if (rangeStart && timestamp < rangeStart) continue;
      messages += 1;
      characters += message.content.length;
      days.add(localDateKey(timestamp));
    }
  }
  return {
    conversations: conversations.length,
    messages,
    characters,
    activeDays: days.size,
  };
}

/** 数据源占比：按对话来源统计，只读派生。 */
export function buildInsightsSourceShare(conversations: UniversalConversation[]): InsightsSourceItem[] {
  const api = conversations.filter((conversation) => conversation.source === "api").length;
  return [
    { label: "API 生成", count: api },
    { label: "导入历史", count: conversations.length - api },
  ];
}
