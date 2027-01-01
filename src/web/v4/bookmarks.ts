import { truncateByCodePoints } from "./text-boundary";
import type { UniversalConversation, UniversalRole } from "./types";

export interface BookmarkedMessage {
  conversationId: string;
  conversationTitle: string;
  messageIndex: number;
  messageId: string;
  role: UniversalRole;
  content: string;
  snippet: string;
  createdAt: number;
  model?: string;
}

/** 收集所有被星标的消息，按时间倒序排列（忽略回收站对话）。 */
export function collectBookmarkedMessages(
  conversations: readonly UniversalConversation[],
  limit = 100,
): BookmarkedMessage[] {
  const results: BookmarkedMessage[] = [];
  for (const conversation of conversations) {
    if (conversation.isDeleted) continue;
    const title = conversation.title.trim() || "未命名对话";
    conversation.messages.forEach((message, messageIndex) => {
      if (!message.starred) return;
      const content = message.content.trim();
      if (!content) return;
      results.push({
        conversationId: conversation.id,
        conversationTitle: title,
        messageIndex,
        messageId: message.id,
        role: message.role,
        content,
        snippet: truncateByCodePoints(content.replace(/\s+/g, " "), 140),
        createdAt: message.createdAt || conversation.updatedAt,
        model: message.model ?? conversation.model,
      });
    });
  }
  results.sort((a, b) => b.createdAt - a.createdAt);
  return limit > 0 ? results.slice(0, limit) : results;
}

/** 切换单条消息的星标状态，返回新对话副本与最新状态（不可变更新）。 */
export function toggleMessageStar(
  conversation: UniversalConversation,
  messageIndex: number,
  now = Date.now(),
): { conversation: UniversalConversation; starred: boolean } | null {
  if (messageIndex < 0 || messageIndex >= conversation.messages.length) return null;
  const target = conversation.messages[messageIndex];
  const nextStarred = !target.starred;
  const messages = conversation.messages.map((message, index) => {
    if (index !== messageIndex) return message;
    if (nextStarred) return { ...message, starred: true };
    const { starred: _removed, ...rest } = message;
    return rest;
  });
  return {
    conversation: { ...conversation, messages, updatedAt: now },
    starred: nextStarred,
  };
}

/** 把精选摘录导出为可直接导入笔记软件的 Markdown 文档。 */
export function exportBookmarksMarkdown(items: readonly BookmarkedMessage[]): string {
  const header = [
    "# 精选摘录",
    "",
    `> 共 ${items.length} 条星标内容 · 由 AI 记忆中枢本地导出`,
    "",
  ];
  if (items.length === 0) return `${header.join("\n")}暂无星标摘录。\n`;
  const sections = items.map((item, index) => {
    const roleLabel = item.role === "user" ? "提问" : item.role === "assistant" ? "回答" : "系统";
    const meta = [roleLabel, item.model].filter(Boolean).join(" · ");
    return [
      `## ${index + 1}. ${item.conversationTitle}`,
      "",
      `_${meta}_`,
      "",
      item.content,
      "",
      "---",
      "",
    ].join("\n");
  });
  return `${header.join("\n")}${sections.join("\n").trimEnd()}\n`;
}
