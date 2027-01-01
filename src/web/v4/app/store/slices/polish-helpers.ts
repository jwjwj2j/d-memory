import { attachmentKind, type AttachmentKind } from "../../../data";
import type { StoredAttachment } from "../../../db";
import { resolveConversationStatus, type SessionStatusInfo } from "../../../session-status";
import type {
  MemoryReference,
  MessageAlternative,
  UniversalConversation,
  UniversalMessage,
} from "../../../types";

export function selectConversationStatus(
  state: { streamingConversationId: string | null; errorConversationIds: string[] },
  conversation: UniversalConversation | undefined,
): SessionStatusInfo {
  return resolveConversationStatus(
    conversation,
    state.streamingConversationId,
    new Set(state.errorConversationIds),
  );
}

export interface EditAndResendResult {
  ok: true;
  updatedUserMessage: UniversalMessage;
  assistantMessage: UniversalMessage;
  nextConversation: UniversalConversation;
  truncatedCount: number;
}

export interface EditAndResendError {
  ok: false;
  reason: "empty" | "invalid-index" | "not-user-message";
  error: string;
}

/**
 * 校验并准备「编辑并重发」：保留 0..messageIndex-1，更新该用户消息，
 * 截断其后的全部消息并追加一个新的 streaming 助手占位消息。
 */
export function prepareEditAndResend(
  conversation: UniversalConversation,
  messageIndex: number,
  newContent: string,
  options: {
    now: number;
    assistantMessageId: string;
    model?: string;
    providerName?: string;
  },
): EditAndResendResult | EditAndResendError {
  const trimmed = newContent.trim();
  if (!trimmed) {
    return { ok: false, reason: "empty", error: "消息内容不能为空" };
  }
  const target = conversation.messages[messageIndex];
  if (!target) {
    return { ok: false, reason: "invalid-index", error: "找不到要编辑的消息" };
  }
  if (target.role !== "user") {
    return { ok: false, reason: "not-user-message", error: "仅支持编辑用户发送的消息" };
  }

  const updatedUserMessage: UniversalMessage = {
    ...target,
    content: trimmed,
    createdAt: options.now,
  };

  const assistantMessage: UniversalMessage = {
    id: options.assistantMessageId,
    role: "assistant",
    content: "",
    createdAt: options.now + 1,
    source: "api",
    ...(options.model ? { model: options.model } : {}),
    ...(options.providerName ? { providerName: options.providerName } : {}),
    streamState: "streaming",
  };

  const prefix = conversation.messages.slice(0, messageIndex);
  const truncatedCount = Math.max(0, conversation.messages.length - messageIndex - 1);

  return {
    ok: true,
    updatedUserMessage,
    assistantMessage,
    truncatedCount,
    nextConversation: {
      ...conversation,
      messages: [...prefix, updatedUserMessage, assistantMessage],
      updatedAt: options.now,
    },
  };
}

/** 从现有消息提取候选版本列表；旧消息无 alternatives 时以当前正文作为第 1 版。 */
export function seedMessageAlternatives(target: UniversalMessage): MessageAlternative[] {
  if (target.alternatives && target.alternatives.length > 0) {
    return [...target.alternatives];
  }
  return [
    {
      id: target.id,
      content: target.content,
      createdAt: target.createdAt,
      ...(target.model ? { model: target.model } : {}),
    },
  ];
}

/** 追加一个新的回答变体并切换到该版本。 */
export function appendMessageAlternative(
  existing: MessageAlternative[],
  entry: MessageAlternative,
): { alternatives: MessageAlternative[]; activeVariant: number } {
  const alternatives = [...existing, entry];
  return { alternatives, activeVariant: alternatives.length - 1 };
}

/** 将语音转写结果安全拼入当前输入框草稿。 */
export function appendTranscriptToDraft(existingDraft: string | undefined, transcript: string): string {
  const clean = transcript.trim();
  const base = existingDraft ?? "";
  if (!clean) return base;
  if (!base.trim()) return clean;
  if (/\s$/.test(base)) return `${base}${clean}`;
  return `${base}\n${clean}`;
}

/** 合并 TF-IDF 与 SQLite FTS5 / 本地全文检索结果，按 conversationId+messageIndex 去重并保留更高分。 */
export function mergeSearchHits(
  tfidfHits: MemoryReference[],
  ftsHits: MemoryReference[],
): MemoryReference[] {
  const byKey = new Map<string, MemoryReference>();
  for (const ref of [...tfidfHits, ...ftsHits]) {
    const key = `${ref.conversationId}::${ref.messageIndex ?? -1}`;
    const prev = byKey.get(key);
    if (!prev || ref.score > prev.score) {
      byKey.set(key, prev ? { ...prev, ...ref, score: Math.max(prev.score, ref.score) } : ref);
    }
  }
  return [...byKey.values()].sort((a, b) => b.score - a.score);
}

export interface AttachmentOwnerRef {
  id: string;
  title: string;
  isDeleted: boolean;
}

export interface AttachmentOverviewRow {
  key: string;
  name: string;
  size: number;
  mime: string;
  kind: AttachmentKind;
  createdAt: number;
  owners: AttachmentOwnerRef[];
  /** 没有任何对话（含回收站）引用此附件。 */
  isOrphan: boolean;
  /** 仅被回收站对话引用，主列表中已无活跃引用。 */
  isTrashOnly: boolean;
}

export type AttachmentSortMode = "size-desc" | "size-asc" | "date-desc" | "date-asc";

/** 将附件库元数据与全部对话关联，生成可排序、可跳转的附件总览行。 */
export function buildAttachmentOverviewRows(
  stored: Array<Pick<StoredAttachment, "key" | "name" | "size" | "mime" | "createdAt">>,
  conversations: UniversalConversation[],
): AttachmentOverviewRow[] {
  const ownerMap = new Map<string, AttachmentOwnerRef[]>();
  const ownerSeen = new Map<string, Set<string>>();

  for (const conv of conversations) {
    const title = conv.title?.trim() || "未命名对话";
    const isDeleted = Boolean(conv.isDeleted);
    for (const msg of conv.messages) {
      for (const att of msg.attachments ?? []) {
        if (!att.key) continue;
        let seen = ownerSeen.get(att.key);
        if (!seen) {
          seen = new Set<string>();
          ownerSeen.set(att.key, seen);
        }
        if (seen.has(conv.id)) continue;
        seen.add(conv.id);
        const list = ownerMap.get(att.key) ?? [];
        list.push({ id: conv.id, title, isDeleted });
        ownerMap.set(att.key, list);
      }
    }
  }

  return stored.map((item) => {
    const owners = ownerMap.get(item.key) ?? [];
    const activeOwners = owners.filter((o) => !o.isDeleted);
    const mime = item.mime ?? "";
    const name = item.name || item.key;
    return {
      key: item.key,
      name,
      size: Number.isFinite(item.size) ? Math.max(0, item.size) : 0,
      mime,
      kind: attachmentKind(name, mime),
      createdAt: Number.isFinite(item.createdAt) ? item.createdAt : 0,
      owners,
      isOrphan: owners.length === 0,
      isTrashOnly: owners.length > 0 && activeOwners.length === 0,
    };
  });
}

/** 对附件总览行按大小或日期排序。 */
export function sortAttachmentOverviewRows(
  rows: AttachmentOverviewRow[],
  sortBy: AttachmentSortMode,
): AttachmentOverviewRow[] {
  const copy = [...rows];
  copy.sort((a, b) => {
    if (sortBy === "size-desc") return b.size - a.size || b.createdAt - a.createdAt;
    if (sortBy === "size-asc") return a.size - b.size || b.createdAt - a.createdAt;
    if (sortBy === "date-asc") return a.createdAt - b.createdAt || b.size - a.size;
    return b.createdAt - a.createdAt || b.size - a.size;
  });
  return copy;
}
