import type { MemoryReference } from "./types";

/**
 * AI 搜索摘要的系统提示词与材料拼装。
 *
 * 摘要正文不再要求编号：结果卡自己带 `[1]`，正文里再叠一层角标只会让
 * 每次搜索都多一排下标。这里只描述「怎么总结」，不描述「怎么标号」。
 */
export const SEARCH_SUMMARY_SYSTEM_PROMPT =
  "你是一个本地记忆搜索助手。请只依据用户提供的本地记忆片段回答搜索意图；如果片段不足，要明确说明，不要编造。" +
  "不要输出 [1]、[2] 这类编号或角标，来源由页面上的结果卡承载。" +
  "输出简洁、可执行的中文总结。";

export function buildSearchSummaryContext(query: string, refs: readonly MemoryReference[]): string {
  const material = refs
    .map((ref, index) => `[${index + 1}]《${ref.title}》\n${ref.snippet}`)
    .join("\n\n");
  return `搜索意图：${query}\n\n本地记忆：\n${material || "（无匹配）"}`;
}

/**
 * 对话数据的轻量版本：条数 + 最大更新时间 + 消息总数。
 * 只用于判断摘要是否过期，不序列化全文，也不替代权限/删除检查。
 */
export function conversationRevision(
  conversations: readonly { updatedAt: number; messages: readonly unknown[] }[],
): string {
  let maxUpdatedAt = 0;
  let messageCount = 0;
  for (const conversation of conversations) {
    maxUpdatedAt = Math.max(maxUpdatedAt, Number(conversation.updatedAt) || 0);
    messageCount += conversation.messages.length;
  }
  return `${conversations.length}:${maxUpdatedAt}:${messageCount}`;
}
