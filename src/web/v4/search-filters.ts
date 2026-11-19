import type { UniversalConversation } from "./types";
import { escapeHtml } from "../html";

export type SearchTimeRange = "all" | "7d" | "30d" | "90d";
export type SearchSource = "all" | "import" | "api";

export interface SearchFilterState {
  time: SearchTimeRange;
  /** 空字符串或 "all" 表示不限模型。 */
  model: string;
  source: SearchSource;
  /** 空字符串或 "all" 表示不限分类；当前项目用 category 承担标签筛选。 */
  category: string;
}

export const DEFAULT_SEARCH_FILTERS: SearchFilterState = {
  time: "all",
  model: "all",
  source: "all",
  category: "all",
};

export const UNCATEGORIZED_LABEL = "未分类";
export const UNLABELED_MODEL = "未标注模型";

/** 对话级模型优先；旧导入数据只有消息级 model 时取最后一条有值的。 */
export function conversationModel(conversation: UniversalConversation): string {
  const direct = conversation.model?.trim();
  if (direct) return direct;
  for (let index = conversation.messages.length - 1; index >= 0; index -= 1) {
    const model = conversation.messages[index]?.model?.trim();
    if (model) return model;
  }
  return "";
}

export function conversationCategory(conversation: UniversalConversation): string {
  return conversation.category?.trim() || UNCATEGORIZED_LABEL;
}

export function modelOptions(conversations: UniversalConversation[]): string[] {
  const models = new Set<string>();
  for (const conversation of conversations) {
    const model = conversationModel(conversation);
    models.add(model || UNLABELED_MODEL);
  }
  return [...models].sort((left, right) => left.localeCompare(right, "zh"));
}

export function categoryOptions(conversations: UniversalConversation[]): string[] {
  const categories = new Set<string>();
  for (const conversation of conversations) categories.add(conversationCategory(conversation));
  return [...categories].sort((left, right) => left.localeCompare(right, "zh"));
}

const TIME_WINDOW_MS: Record<Exclude<SearchTimeRange, "all">, number> = {
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
  "90d": 90 * 24 * 60 * 60 * 1000,
};

export function filterConversations(
  conversations: UniversalConversation[],
  filters: SearchFilterState,
  now = Date.now(),
): UniversalConversation[] {
  const cutoff = filters.time === "all" ? 0 : now - TIME_WINDOW_MS[filters.time];
  const model = filters.model === "all" ? "" : filters.model;
  const category = filters.category === "all" ? "" : filters.category;
  return conversations.filter((conversation) => {
    if (cutoff > 0 && conversation.updatedAt < cutoff) return false;
    if (filters.source !== "all" && conversation.source !== filters.source) return false;
    if (model) {
      const actual = conversationModel(conversation) || UNLABELED_MODEL;
      if (actual !== model) return false;
    }
    if (category && conversationCategory(conversation) !== category) return false;
    return true;
  });
}

/** 给筛选条件一个稳定签名，摘要缓存据此失效：换筛选不应复用旧摘要。 */
export function searchFilterSignature(filters: SearchFilterState): string {
  return [filters.time, filters.model, filters.source, filters.category].join("|");
}

export function searchFilterCount(filters: SearchFilterState): number {
  return [
    filters.time !== "all",
    filters.model !== "all",
    filters.source !== "all",
    filters.category !== "all",
  ].filter(Boolean).length;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 高亮关键词；先切分原文再逐段转义，避免把已有 HTML 标记打散。 */
export function highlightSnippet(text: string, query: string): string {
  const trimmed = query.trim();
  if (!trimmed) return escapeHtml(text);
  const terms = [...new Set([trimmed, ...trimmed.split(/\s+/).filter(Boolean)])]
    .filter((term) => term.length > 0)
    .sort((left, right) => right.length - left.length);
  if (terms.length === 0) return escapeHtml(text);
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
  return text
    .split(pattern)
    .map((part, index) => (index % 2 === 1 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part)))
    .join("");
}
