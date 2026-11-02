import type { DeepSeekConversation } from "../types";

/** 纯统计逻辑：不依赖 DOM，方便单测。 */

export interface StatsBucket {
  key: string;
  label: string;
  count: number;
}

export interface HeatmapDay {
  key: string;
  date: Date;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface WebStats {
  conversations: number;
  messages: number;
  characters: number;
  starred: number;
  withImages: number;
  withSources: number;
  withThinking: number;
  categories: StatsBucket[];
  months: StatsBucket[];
  tags: StatsBucket[];
  days: Map<string, number>;
  activeDays: number;
}

function timestampOf(conversation: DeepSeekConversation): number | undefined {
  const value = conversation.updatedAt ?? conversation.createdAt ?? conversation.messages.at(-1)?.createdAt;
  if (!value || !Number.isFinite(value)) return undefined;
  return value < 1e12 ? value * 1000 : value;
}

/** 本地时区的日期键（YYYY-MM-DD），热力图、统计与用量按同一天切分。 */
export function localDateKey(value: number | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function monthKey(value: Date): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(key: string): string {
  const [year, month] = key.split("-");
  return `${year} 年 ${Number(month)} 月`;
}

function hasImage(conversation: DeepSeekConversation): boolean {
  return conversation.messages.some((message) =>
    (message.attachments ?? []).some((attachment) =>
      /\.(?:png|jpe?g|gif|webp|bmp|svg|heic|heif)$/i.test(attachment.name),
    ),
  );
}

export function computeStats(conversations: DeepSeekConversation[]): WebStats {
  const categories = new Map<string, number>();
  const months = new Map<string, number>();
  const tags = new Map<string, number>();
  const days = new Map<string, number>();
  let messages = 0;
  let characters = 0;
  let starred = 0;
  let withImages = 0;
  let withSources = 0;
  let withThinking = 0;

  for (const conversation of conversations) {
    messages += conversation.messages.length;
    for (const message of conversation.messages) characters += (message.content ?? "").length;
    if (conversation.starred) starred += 1;
    if (hasImage(conversation)) withImages += 1;
    if (conversation.messages.some((message) => (message.sources ?? []).length > 0)) withSources += 1;
    if (conversation.messages.some((message) => Boolean(message.thinking?.trim()))) withThinking += 1;

    const category = conversation.category?.trim() || "未分类";
    categories.set(category, (categories.get(category) ?? 0) + 1);
    for (const tag of conversation.tags ?? []) tags.set(tag, (tags.get(tag) ?? 0) + 1);

    const timestamp = timestampOf(conversation);
    if (timestamp) {
      const date = new Date(timestamp);
      if (!Number.isNaN(date.getTime())) {
        const key = monthKey(date);
        months.set(key, (months.get(key) ?? 0) + 1);
        const day = localDateKey(date);
        days.set(day, (days.get(day) ?? 0) + 1);
      }
    }
  }

  const toBuckets = (map: Map<string, number>, label: (key: string) => string): StatsBucket[] =>
    Array.from(map.entries())
      .map(([key, count]) => ({ key, label: label(key), count }))
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));

  return {
    conversations: conversations.length,
    messages,
    characters,
    starred,
    withImages,
    withSources,
    withThinking,
    categories: toBuckets(categories, (key) => key),
    months: toBuckets(months, monthLabel).sort((a, b) => b.key.localeCompare(a.key)),
    tags: toBuckets(tags, (key) => key),
    days,
    activeDays: days.size,
  };
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** 生成以 end 所在周结束、向前 days 天的逐日热力图（周一到周日分列）。 */
export function buildHeatmap(days: Map<string, number>, end = new Date(), totalDays = 365): HeatmapDay[] {
  const endDay = startOfDay(end);
  // 让最后一列包含完整的当前周（周一为第一行）。
  const weekday = (endDay.getDay() + 6) % 7;
  const lastDay = addDays(endDay, 6 - weekday);
  const firstDay = addDays(lastDay, -(totalDays - 1));
  const values: HeatmapDay[] = [];
  for (let index = 0; index < totalDays; index += 1) {
    const date = addDays(firstDay, index);
    const key = localDateKey(date);
    const count = days.get(key) ?? 0;
    values.push({ key, date, count, level: 0 });
  }
  const max = Math.max(1, ...values.map((day) => day.count));
  for (const day of values) {
    if (day.count === 0) day.level = 0;
    else {
      const ratio = day.count / max;
      day.level = ratio > 0.66 ? 4 : ratio > 0.4 ? 3 : ratio > 0.18 ? 2 : 1;
    }
  }
  return values;
}

export function formatStatsNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${(value / 1000).toFixed(1)}k`;
  return value.toLocaleString();
}
