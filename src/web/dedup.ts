import type { DeepSeekConversation } from "../types";

export type MergeKind = "exact" | "partial";

export interface DedupeOptions {
  /** 比较标题时忽略空白和标点；默认开启 */
  normalizeTitle?: boolean;
}

export interface DedupeResult {
  conversations: DeepSeekConversation[];
  /** 标题 + 首条 + 末条完全相同的合并次数 */
  exactMerged: number;
  /** 标题 + 首条相同、消息数不同的合并次数 */
  partialMerged: number;
}

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function fnv1a(text: string): string {
  let hash = FNV_OFFSET;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, FNV_PRIME);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function normalizeTitle(value: string | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .slice(0, 200);
}

function normalizeContent(value: string | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .slice(0, 4_000);
}

function messageContent(
  message: DeepSeekConversation["messages"][number] | undefined,
): string {
  if (!message) return "";
  return [message.content, message.thinking ?? ""].filter(Boolean).join(" ");
}

function fingerprint(conversation: DeepSeekConversation): {
  title: string;
  first: string;
  last: string;
  messages: string[];
} {
  const messages = conversation.messages;
  return {
    title: normalizeTitle(conversation.title),
    first: fnv1a(normalizeContent(messageContent(messages[0]))),
    last: fnv1a(normalizeContent(messageContent(messages[messages.length - 1]))),
    messages: messages.map(
      (message) => `${message.role}:${fnv1a(normalizeContent(messageContent(message)))}`,
    ),
  };
}

/** 短对话的每条消息是否恰好是长对话的前缀。 */
function isPrefixVersion(short: string[], long: string[]): boolean {
  if (short.length >= long.length) return false;
  return short.every((hash, index) => hash === long[index]);
}

function canBePartialVersion(
  existing: DeepSeekConversation,
  candidate: DeepSeekConversation,
): boolean {
  if (existing.messages.length === candidate.messages.length) return false;
  const existingHashes = fingerprint(existing).messages;
  const candidateHashes = fingerprint(candidate).messages;
  return existingHashes.length <= candidateHashes.length
    ? isPrefixVersion(existingHashes, candidateHashes)
    : isPrefixVersion(candidateHashes, existingHashes);
}

function mergePair(
  existing: DeepSeekConversation,
  candidate: DeepSeekConversation,
  kind: MergeKind,
): DeepSeekConversation {
  const candidateIsRicher = candidate.messages.length > existing.messages.length;
  const winner: DeepSeekConversation = candidateIsRicher
    ? { ...candidate }
    : { ...existing };
  const mergedFrom =
    Math.max(existing.mergedFrom ?? 1, candidate.mergedFrom ?? 1) + 1;
  winner.mergedFrom = mergedFrom;
  // exact 优先保留；partial 只在没有 exact 时标记
  winner.mergeKind =
    existing.mergeKind === "exact" || candidate.mergeKind === "exact"
      ? "exact"
      : kind;
  if (!winner.category) {
    winner.category = existing.category ?? candidate.category;
  }
  return winner;
}

/**
 * 跨 sessionId 的内容去重。
 *
 * - 标题 + 首条 + 末条内容都相同：完全重复，保留任意一份；
 * - 标题 + 首条相同、消息数不同：视为同一对话的不同完整度版本，保留消息更多的；
 * - 首条相同但消息数相同：不动（可能是同一问题的两次不同回答）。
 */
export function dedupeConversations(
  conversations: DeepSeekConversation[],
): DedupeResult {
  const result: DeepSeekConversation[] = [];
  const seenSessions = new Set<string>();
  const exactIndex = new Map<string, number>();
  const partialIndex = new Map<string, number[]>();
  let exactMerged = 0;
  let partialMerged = 0;

  for (const conversation of conversations) {
    if (seenSessions.has(conversation.sessionId)) continue;
    seenSessions.add(conversation.sessionId);

    const marks = fingerprint(conversation);
    const exactKey = `${marks.title}\u0000${marks.first}\u0000${marks.last}`;
    const partialKey = `${marks.title}\u0000${marks.first}`;

    const exactAt = exactIndex.get(exactKey);
    if (exactAt !== undefined) {
      result[exactAt] = mergePair(result[exactAt], conversation, "exact");
      exactMerged += 1;
      continue;
    }

    const partialCandidates = partialIndex.get(partialKey) ?? [];
    let merged = false;
    for (const candidateAt of partialCandidates) {
      const candidate = result[candidateAt];
      if (candidate.messages.length === conversation.messages.length) continue;
      // 仅当短对话是长对话的完整前缀时才可能是“同一对话的不同完整度版本”。
      // 只凭“首条相同”会把“你好”“菲尔兹奖”这类通用开场白的不同对话误合并。
      if (!canBePartialVersion(candidate, conversation)) continue;
      result[candidateAt] = mergePair(candidate, conversation, "partial");
      partialMerged += 1;
      merged = true;
      break;
    }
    if (merged) continue;

    const index = result.length;
    result.push(conversation);
    exactIndex.set(exactKey, index);
    const list = partialIndex.get(partialKey) ?? [];
    list.push(index);
    partialIndex.set(partialKey, list);
  }

  return {
    conversations: result,
    exactMerged,
    partialMerged,
  };
}

/** 给列表项展示用的短标签。 */
export function mergeBadge(conversation: DeepSeekConversation): string | null {
  if (!conversation.mergedFrom || conversation.mergedFrom < 2) return null;
  return conversation.mergeKind === "exact"
    ? `合并 ×${conversation.mergedFrom}（完全重复）`
    : `合并 ×${conversation.mergedFrom}（保留更完整版本）`;
}
