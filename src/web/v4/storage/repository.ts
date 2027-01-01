import type { ChatPlatform } from "../../../types";
import { compactSnippet } from "../memory";
import type { PromptTemplate, UniversalConversation } from "../types";

export interface DatabaseFile {
  version: number;
  conversations: UniversalConversation[];
  templates: PromptTemplate[];
}

export interface ConversationSummaryRow {
  id: string;
  title: string;
  platform: ChatPlatform;
  source: "import" | "api";
  model?: string;
  createdAt: number;
  updatedAt: number;
  category?: string;
  starred?: boolean;
  pinned?: boolean;
  isDeleted?: boolean;
  deletedAt?: number;
  parentSessionId?: string;
  messageCount: number;
}

export interface FullTextSearchHit {
  conversationId: string;
  title: string;
  snippet: string;
  score: number;
  messageId?: string;
  messageIndex?: number;
  updatedAt?: number;
}

export interface ListSummariesOptions {
  includeDeleted?: boolean;
}

/** 落盘失败必须让调用方感知：不再吞异常，界面据此提示“保存失败”。 */
export class SaveFailedError extends Error {
  constructor(message = "保存失败，请检查数据目录权限或磁盘空间") {
    super(message);
    this.name = "SaveFailedError";
  }
}

export interface StorageRepository {
  loadDatabase(): Promise<DatabaseFile>;
  listSummaries(options?: ListSummariesOptions): Promise<ConversationSummaryRow[]>;
  getConversation(id: string): Promise<UniversalConversation | undefined>;
  putConversation(conversation: UniversalConversation): Promise<void>;
  putConversations(conversations: UniversalConversation[]): Promise<void>;
  deleteConversation(id: string): Promise<void>;
  listTemplates(): Promise<PromptTemplate[]>;
  putTemplate(template: PromptTemplate): Promise<void>;
  deleteTemplate(id: string): Promise<void>;
  searchFullText(query: string, limit?: number): Promise<FullTextSearchHit[]>;
}

export function normalizeDatabase(value: Partial<DatabaseFile> | null | undefined): DatabaseFile {
  return {
    version: typeof value?.version === "number" && Number.isFinite(value.version) ? value.version : 4,
    conversations: Array.isArray(value?.conversations) ? value.conversations : [],
    templates: Array.isArray(value?.templates) ? value.templates : [],
  };
}

export function toConversationSummary(conversation: UniversalConversation): ConversationSummaryRow {
  return {
    id: conversation.id,
    title: conversation.title,
    platform: conversation.platform,
    source: conversation.source,
    ...(conversation.model ? { model: conversation.model } : {}),
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    ...(conversation.category ? { category: conversation.category } : {}),
    ...(conversation.starred !== undefined ? { starred: conversation.starred } : {}),
    ...(conversation.pinned !== undefined ? { pinned: conversation.pinned } : {}),
    ...(conversation.isDeleted !== undefined ? { isDeleted: conversation.isDeleted } : {}),
    ...(conversation.deletedAt !== undefined ? { deletedAt: conversation.deletedAt } : {}),
    ...(conversation.parentSessionId ? { parentSessionId: conversation.parentSessionId } : {}),
    messageCount: Array.isArray(conversation.messages) ? conversation.messages.length : 0,
  };
}

export function sortConversationsDesc(conversations: UniversalConversation[]): UniversalConversation[] {
  return [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function sortSummariesDesc(summaries: ConversationSummaryRow[]): ConversationSummaryRow[] {
  return [...summaries].sort((a, b) => b.updatedAt - a.updatedAt);
}

function splitSearchTerms(query: string): string[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];
  const rawParts = normalized
    .split(/[\s,，。、;；:：!?！？/\\|()（）[\]【】]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const terms = new Set<string>(rawParts);
  if (terms.size === 0) terms.add(normalized);
  return [...terms];
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let pos = 0;
  while (pos < haystack.length) {
    const idx = haystack.indexOf(needle, pos);
    if (idx < 0) break;
    count += 1;
    pos = idx + needle.length;
    if (count >= 20) break;
  }
  return count;
}

/**
 * 本地离线全文搜索回退：供 Web (Dexie) 及旧版 Tauri 运行时使用。
 * 忽略已软删除对话，支持中英文子串与多词相关性排序。
 */
export function localFullTextSearch(
  conversations: UniversalConversation[],
  query: string,
  limit = 20,
): FullTextSearchHit[] {
  const phrase = query.trim().toLowerCase();
  if (!phrase) return [];
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const terms = splitSearchTerms(phrase);
  if (terms.length === 0) return [];

  const scored: Array<FullTextSearchHit & { updatedAt: number }> = [];

  for (const conversation of conversations) {
    if (conversation.isDeleted) continue;
    const titleLower = (conversation.title ?? "").toLowerCase();
    let score = 0;
    const matchedTerms = new Set<string>();

    if (titleLower.includes(phrase)) {
      score += 8;
    }
    for (const term of terms) {
      const titleHits = countOccurrences(titleLower, term);
      if (titleHits > 0) {
        matchedTerms.add(term);
        score += 5 + Math.min(titleHits - 1, 3);
      }
    }

    let bestMessageIndex: number | undefined;
    let bestMessageScore = 0;
    let bestMessageText = "";

    const messages = Array.isArray(conversation.messages) ? conversation.messages : [];
    for (let i = 0; i < messages.length; i += 1) {
      const message = messages[i];
      const body = message.content ?? "";
      const thinking = message.thinking ?? "";
      const combinedLower = thinking ? `${body}\n${thinking}`.toLowerCase() : body.toLowerCase();
      if (!combinedLower) continue;

      let msgScore = 0;
      if (combinedLower.includes(phrase)) {
        msgScore += 4;
      }
      for (const term of terms) {
        const hits = countOccurrences(combinedLower, term);
        if (hits > 0) {
          matchedTerms.add(term);
          msgScore += 1 + Math.log2(hits + 1);
        }
      }
      if (msgScore > 0) {
        score += msgScore;
        if (msgScore > bestMessageScore) {
          bestMessageScore = msgScore;
          bestMessageIndex = i;
          bestMessageText = body || thinking;
        }
      }
    }

    if (score <= 0 || matchedTerms.size === 0) continue;

    // 多词查询下，命中所有词的对话获得显著加权。
    if (terms.length > 1) {
      const coverage = matchedTerms.size / terms.length;
      score *= 0.6 + coverage * 0.8;
    }

    const snippetSource = bestMessageText || conversation.title || "";
    const snippet = compactSnippet(snippetSource, [phrase, ...terms], 200);

    const bestMessage = bestMessageIndex !== undefined ? messages[bestMessageIndex] : undefined;
    scored.push({
      conversationId: conversation.id,
      title: conversation.title,
      snippet,
      score: Number(score.toFixed(3)),
      ...(bestMessage?.id ? { messageId: bestMessage.id } : {}),
      ...(bestMessageIndex !== undefined ? { messageIndex: bestMessageIndex } : {}),
      updatedAt: conversation.updatedAt,
    });
  }

  scored.sort(
    (a, b) => b.score - a.score || b.updatedAt - a.updatedAt || a.conversationId.localeCompare(b.conversationId),
  );

  return scored.slice(0, safeLimit);
}
