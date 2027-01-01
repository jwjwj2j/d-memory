import type { UniversalConversation } from "./types";

export type BacklinkKind = "parent" | "branch" | "referenced-by";

export interface ConversationBacklink {
  kind: BacklinkKind;
  conversationId: string;
  title: string;
  updatedAt: number;
  count: number;
  /** 引用方对话中首次引用目标的消息索引，便于跳转定位。 */
  messageIndex?: number;
}

/**
 * 纯本地派生某段对话的关联与双向反链：
 * 1. 父对话（parentSessionId）
 * 2. 由本对话派生的子分支
 * 3. 其他对话里通过 `memoryRefs` 引用过本对话的反向链接
 */
export function computeConversationBacklinks(
  conversations: readonly UniversalConversation[],
  targetConversationId: string,
): ConversationBacklink[] {
  const active = conversations.filter((item) => !item.isDeleted);
  const target = active.find((item) => item.id === targetConversationId);
  if (!target) return [];

  const links: ConversationBacklink[] = [];

  if (target.parentSessionId) {
    const parent = active.find((item) => item.id === target.parentSessionId);
    if (parent) {
      links.push({
        kind: "parent",
        conversationId: parent.id,
        title: parent.title.trim() || "未命名对话",
        updatedAt: parent.updatedAt,
        count: 1,
      });
    }
  }

  const branches = active
    .filter((item) => item.parentSessionId === targetConversationId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  for (const branch of branches) {
    links.push({
      kind: "branch",
      conversationId: branch.id,
      title: branch.title.trim() || "未命名分支",
      updatedAt: branch.updatedAt,
      count: branch.messages.length,
    });
  }

  const refBacklinks: ConversationBacklink[] = [];
  for (const conversation of active) {
    if (conversation.id === targetConversationId) continue;
    let count = 0;
    let firstMessageIndex: number | undefined;
    conversation.messages.forEach((message, index) => {
      const hits = (message.memoryRefs ?? []).filter((ref) => ref.conversationId === targetConversationId);
      if (hits.length > 0) {
        count += hits.length;
        if (firstMessageIndex === undefined) firstMessageIndex = index;
      }
    });
    if (count > 0) {
      refBacklinks.push({
        kind: "referenced-by",
        conversationId: conversation.id,
        title: conversation.title.trim() || "未命名对话",
        updatedAt: conversation.updatedAt,
        count,
        messageIndex: firstMessageIndex,
      });
    }
  }
  refBacklinks.sort((a, b) => b.count - a.count || b.updatedAt - a.updatedAt);
  links.push(...refBacklinks);

  return links;
}

export function backlinkKindLabel(kind: BacklinkKind): string {
  if (kind === "parent") return "父对话";
  if (kind === "branch") return "派生分支";
  return "被引用";
}
