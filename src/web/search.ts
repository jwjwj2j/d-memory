import type { DeepSeekConversation, DeepSeekMessage, MessageRole } from "../types";

/**
 * 网页端全文搜索。
 *
 * 设计取舍：
 * - 不用分词库：中文没有空格，按「子串」匹配最可靠；
 * - 空格分隔多个关键词 = AND；引号内视为一个完整短语；
 * - 索引只保存小写文本，12k 条消息的线性扫描在桌面浏览器里是毫秒级；
 * - 每个对话最多返回 5 条命中片段，避免搜索结果页过长。
 */

export type MessageField = "content" | "thinking" | "meta" | "title";

export interface SearchMessageHit {
  messageIndex: number;
  role: MessageRole;
  snippet: string;
  field: MessageField;
}

export interface SearchResult {
  conversation: DeepSeekConversation;
  conversationIndex: number;
  titleMatched: boolean;
  matches: SearchMessageHit[];
  /** 该对话下命中的消息总数（可能大于 matches.length） */
  matchCount: number;
}

export interface SearchResponse {
  results: SearchResult[];
  conversationCount: number;
  messageCount: number;
  tokens: string[];
  elapsedMs: number;
}

export interface SearchFilters {
  categories?: Set<string>;
  roles?: Set<MessageRole>;
  /** 基于对话本身的时间/来源等条件；在统计命中数之前过滤。 */
  conversationFilter?: (conversation: DeepSeekConversation) => boolean;
  from?: number;
  to?: number;
  /** 命中范围：标题、正文，或两者都算。 */
  matchScope?: "all" | "title" | "body";
  /** 从第几条结果开始返回（分页）。 */
  offset?: number;
  /** 最多返回多少个对话，默认 100 */
  limit?: number;
}

interface SearchDoc {
  conversationIndex: number;
  messageIndex: number;
  title: string;
  content: string;
  thinking: string;
  meta: string;
  haystack: string;
}

export interface SearchIndex {
  conversations: DeepSeekConversation[];
  docs: SearchDoc[];
}

function messageMeta(message: DeepSeekMessage): string {
  const parts: string[] = [];
  for (const source of message.sources ?? []) parts.push(source.title, source.url);
  for (const attachment of message.attachments ?? []) parts.push(attachment.name);
  return parts.join(" ");
}

/** 引号短语 + 普通关键词；去重、转小写。 */
export function parseSearchQuery(query: string): string[] {
  const tokens: string[] = [];
  const pattern = /"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(query)) !== null) {
    const token = (match[1] ?? match[2] ?? "").trim();
    if (token) tokens.push(token.toLowerCase());
  }
  return Array.from(new Set(tokens));
}

export function buildSearchIndex(conversations: DeepSeekConversation[]): SearchIndex {
  const docs: SearchDoc[] = [];
  for (let conversationIndex = 0; conversationIndex < conversations.length; conversationIndex += 1) {
    const conversation = conversations[conversationIndex];
    const title = conversation.title.toLowerCase();
    for (let messageIndex = 0; messageIndex < conversation.messages.length; messageIndex += 1) {
      const message = conversation.messages[messageIndex];
      const content = (message.content ?? "").toLowerCase();
      const thinking = (message.thinking ?? "").toLowerCase();
      const meta = messageMeta(message).toLowerCase();
      docs.push({
        conversationIndex,
        messageIndex,
        title,
        content,
        thinking,
        meta,
        // 标题单独匹配：避免“标题命中”被误当成每条消息都命中，
        // 在结果里生成大量“（命中字段：标题）”的假片段。
        haystack: `${content}\n${thinking}\n${meta}`,
      });
    }
  }
  return { conversations, docs };
}

function makeSnippet(text: string, tokens: string[]): string | null {
  if (!text) return null;
  const lower = text.toLowerCase();
  let first = -1;
  for (const token of tokens) {
    const index = lower.indexOf(token);
    if (index >= 0 && (first < 0 || index < first)) first = index;
  }
  if (first < 0) return null;

  const start = Math.max(0, first - 80);
  const end = Math.min(text.length, first + 150);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  return `${prefix}${text.slice(start, end).replace(/\s+/g, " ").trim()}${suffix}`;
}

function snippetForMessage(message: DeepSeekMessage, tokens: string[]): { snippet: string; field: MessageField } | null {
  const content = makeSnippet(message.content ?? "", tokens);
  if (content) return { snippet: content, field: "content" };

  const thinking = makeSnippet(message.thinking ?? "", tokens);
  if (thinking) return { snippet: thinking, field: "thinking" };

  const meta = makeSnippet(messageMeta(message), tokens);
  if (meta) return { snippet: meta, field: "meta" };

  return null;
}

function inDateRange(
  message: DeepSeekMessage,
  conversation: DeepSeekConversation,
  filters: SearchFilters,
): boolean {
  if (!filters.from && !filters.to) return true;
  const timestamp = message.createdAt ?? conversation.updatedAt;
  if (!timestamp) return true;
  if (filters.from && timestamp < filters.from) return false;
  if (filters.to && timestamp > filters.to) return false;
  return true;
}

/**
 * 执行搜索。返回按「标题命中 → 命中消息数 → 更新时间」排序的对话结果。
 */
export function search(
  index: SearchIndex,
  query: string,
  filters: SearchFilters = {},
): SearchResponse {
  const startedAt = performance.now();
  const tokens = parseSearchQuery(query);
  if (tokens.length === 0) {
    return { results: [], conversationCount: 0, messageCount: 0, tokens, elapsedMs: 0 };
  }

  const byConversation = new Map<number, SearchResult>();
  const categoryFilter = filters.categories && filters.categories.size > 0 ? filters.categories : null;
  const roleFilter = filters.roles && filters.roles.size > 0 ? filters.roles : null;
  const conversationFilter = filters.conversationFilter;
  const maxPerConversation = 5;
  const scope = filters.matchScope ?? "all";

  const resultFor = (conversationIndex: number): SearchResult => {
    let result = byConversation.get(conversationIndex);
    if (!result) {
      result = {
        conversation: index.conversations[conversationIndex],
        conversationIndex,
        titleMatched: false,
        matches: [],
        matchCount: 0,
      };
      byConversation.set(conversationIndex, result);
    }
    return result;
  };

  // 标题命中：即使所有消息被角色筛选掉，也应能搜到这条对话。
  if (scope !== "body") {
    for (let i = 0; i < index.conversations.length; i += 1) {
      const conversation = index.conversations[i];
      if (conversationFilter && !conversationFilter(conversation)) continue;
      if (categoryFilter && !categoryFilter.has(conversation.category?.trim() || "未分类")) continue;
      if (tokens.every((token) => conversation.title.toLowerCase().includes(token))) {
        resultFor(i).titleMatched = true;
      }
    }
  }

  if (scope !== "title") {
    for (const doc of index.docs) {
      const conversation = index.conversations[doc.conversationIndex];
      if (conversationFilter && !conversationFilter(conversation)) continue;
      if (categoryFilter && !categoryFilter.has(conversation.category?.trim() || "未分类")) continue;
      const message = conversation.messages[doc.messageIndex];
      if (!message) continue;
      if (roleFilter && !roleFilter.has(message.role)) continue;
      if (!inDateRange(message, conversation, filters)) continue;
      if (!tokens.every((token) => doc.haystack.includes(token))) continue;

      const result = resultFor(doc.conversationIndex);
      result.matchCount += 1;
      if (result.matches.length >= maxPerConversation) continue;

      const snippet = snippetForMessage(message, tokens);
      result.matches.push({
        messageIndex: doc.messageIndex,
        role: message.role,
        snippet: snippet?.snippet ?? "（命中字段：标题）",
        field: snippet?.field ?? "title",
      });
    }
  }

  const results = Array.from(byConversation.values());
  results.sort((a, b) => {
    if (a.titleMatched !== b.titleMatched) return a.titleMatched ? -1 : 1;
    if (a.matchCount !== b.matchCount) return b.matchCount - a.matchCount;
    return (b.conversation.updatedAt ?? 0) - (a.conversation.updatedAt ?? 0);
  });

  const totalConversations = results.length;
  const totalMessages = results.reduce((sum, result) => sum + result.matchCount, 0);
  const offset = Math.max(0, filters.offset ?? 0);
  const limited = results.slice(offset, offset + (filters.limit ?? 100));

  return {
    results: limited,
    conversationCount: totalConversations,
    messageCount: totalMessages,
    tokens,
    elapsedMs: Math.round((performance.now() - startedAt) * 10) / 10,
  };
}
