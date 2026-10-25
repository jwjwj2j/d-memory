import type { DeepSeekConversation } from "../types";

/** 扩展 Popup 的读取范围。 */
export type TimeRange = "today" | "7d" | "30d" | "all";

export interface TimeRangeOption {
  value: TimeRange;
  label: string;
}

export const TIME_RANGE_OPTIONS: TimeRangeOption[] = [
  { value: "today", label: "今天" },
  { value: "7d", label: "近 7 天" },
  { value: "30d", label: "近 30 天" },
  { value: "all", label: "全部历史" },
];

export function isTimeRange(value: unknown): value is TimeRange {
  return value === "today" || value === "7d" || value === "30d" || value === "all";
}

export function rangeLabel(range: TimeRange): string {
  return TIME_RANGE_OPTIONS.find((option) => option.value === range)?.label ?? "全部历史";
}

/**
 * 返回时间范围的起点（毫秒时间戳）。
 * - 今天：本地自然日 00:00:00
 * - 近 7 / 30 天：滚动窗口，含当前时刻
 * - 全部历史：null
 */
export function rangeStart(range: TimeRange, now = Date.now()): number | null {
  if (range === "all") return null;
  if (range === "today") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return start.getTime();
  }
  const days = range === "7d" ? 7 : 30;
  return now - days * 24 * 60 * 60 * 1000;
}

/**
 * 按对话的 updatedAt 过滤。没有 updatedAt 的旧数据只在“全部历史”下保留，
 * 避免范围筛选时把无法判断时间的对话错误地算进来。
 */
export function filterConversationsByRange(
  conversations: DeepSeekConversation[],
  range: TimeRange,
  now = Date.now(),
): DeepSeekConversation[] {
  const start = rangeStart(range, now);
  if (start == null) return conversations;
  return conversations.filter(
    (conversation) =>
      typeof conversation.updatedAt === "number" && conversation.updatedAt >= start,
  );
}
