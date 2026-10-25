import type { DeepSeekConversation } from "../types";

/**
 * 按时间浏览对话。
 *
 * 统一使用「对话最后更新时间」作为归属时间：updatedAt 缺失时退回 createdAt，
 * 再缺失时取最后一条消息的时间。这样重新生成/续聊过的对话会落在最近的时间组里，
 * 和网页端会话列表的直觉一致。
 *
 * 时间桶使用本地时区，边界为左闭右开；「今天/昨天」按自然日切分，
 * 「近 7 天/近 30 天」按滚动天数（含今天）切分。
 */

export type TimeFilterValue =
  | "all"
  | "today"
  | "yesterday"
  | "last7"
  | "last30"
  | "thisYear"
  | "earlier";

export interface TimeFilterOption {
  value: TimeFilterValue;
  label: string;
  hint: string;
}

export const TIME_FILTERS: TimeFilterOption[] = [
  { value: "all", label: "全部时间", hint: "不限制时间" },
  { value: "today", label: "今天", hint: "今天更新过的对话" },
  { value: "yesterday", label: "昨天", hint: "昨天更新过的对话" },
  { value: "last7", label: "近 7 天", hint: "含今天的最近 7 天" },
  { value: "last30", label: "近 30 天", hint: "含今天的最近 30 天" },
  { value: "thisYear", label: "今年", hint: "今年 1 月 1 日以来" },
  { value: "earlier", label: "更早", hint: "今年之前" },
];

const DAY_MS = 24 * 60 * 60 * 1000;

function toMilliseconds(timestamp?: number): number | undefined {
  if (!timestamp || !Number.isFinite(timestamp)) return undefined;
  // IndexedDB 里的 inserted_at 是秒，官方导出是毫秒。
  return timestamp < 1e12 ? timestamp * 1000 : timestamp;
}

export function startOfLocalDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function conversationTimestamp(conversation: DeepSeekConversation): number | undefined {
  const direct = toMilliseconds(conversation.updatedAt ?? conversation.createdAt);
  if (direct) return direct;
  let latest: number | undefined;
  for (const message of conversation.messages) {
    const timestamp = toMilliseconds(message.createdAt);
    if (timestamp && (latest === undefined || timestamp > latest)) latest = timestamp;
  }
  return latest;
}

export interface TimeFilterBounds {
  from?: number;
  /** 右开区间；undefined 表示没有上界。 */
  to?: number;
}

export function timeFilterBounds(filter: TimeFilterValue, now = Date.now()): TimeFilterBounds {
  const today = startOfLocalDay(now);
  switch (filter) {
    case "today":
      return { from: today, to: today + DAY_MS };
    case "yesterday":
      return { from: today - DAY_MS, to: today };
    case "last7":
      return { from: today - 6 * DAY_MS };
    case "last30":
      return { from: today - 29 * DAY_MS };
    case "thisYear":
      return { from: new Date(new Date(now).getFullYear(), 0, 1).getTime() };
    case "earlier": {
      const yearStart = new Date(new Date(now).getFullYear(), 0, 1).getTime();
      return { to: yearStart };
    }
    case "all":
    default:
      return {};
  }
}

export function matchesTimeFilter(
  conversation: DeepSeekConversation,
  filter: TimeFilterValue,
  now = Date.now(),
): boolean {
  if (filter === "all") return true;
  const timestamp = conversationTimestamp(conversation);
  if (!timestamp) return false;
  const { from, to } = timeFilterBounds(filter, now);
  if (from !== undefined && timestamp < from) return false;
  if (to !== undefined && timestamp >= to) return false;
  return true;
}

export function countTimeFilters(
  conversations: DeepSeekConversation[],
  now = Date.now(),
): Record<TimeFilterValue, number> {
  const counts = Object.fromEntries(TIME_FILTERS.map((option) => [option.value, 0])) as Record<
    TimeFilterValue,
    number
  >;
  counts.all = conversations.length;
  for (const conversation of conversations) {
    for (const option of TIME_FILTERS) {
      if (option.value === "all") continue;
      if (matchesTimeFilter(conversation, option.value, now)) counts[option.value] += 1;
    }
  }
  return counts;
}

export interface MonthGroup {
  key: string;
  label: string;
  conversations: DeepSeekConversation[];
}

export function monthKey(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月`;
}

/** 按更新时间倒序分组；没有时间的对话归入最后「未知时间」。 */
export function groupByMonth(conversations: DeepSeekConversation[]): MonthGroup[] {
  const groups = new Map<string, MonthGroup>();
  const undated: DeepSeekConversation[] = [];
  for (const conversation of conversations) {
    const timestamp = conversationTimestamp(conversation);
    if (!timestamp) {
      undated.push(conversation);
      continue;
    }
    const key = monthKey(timestamp);
    let group = groups.get(key);
    if (!group) {
      group = { key, label: monthLabel(timestamp), conversations: [] };
      groups.set(key, group);
    }
    group.conversations.push(conversation);
  }
  const ordered = Array.from(groups.values()).sort((a, b) => b.key.localeCompare(a.key));
  if (undated.length > 0) ordered.push({ key: "unknown", label: "未知时间", conversations: undated });
  return ordered;
}
