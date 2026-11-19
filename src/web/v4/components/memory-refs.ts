import { escapeHtml } from "../../html";
import type { MemoryReference } from "../types";

/**
 * 普通对话底部的本地记忆来源条。
 *
 * 只在明确搜索（AI 搜索页）里才出现编号，普通对话不显示 `[1]`、`[2]`：
 * 来源条只回答「这条回答参考了哪几条本地记录」，编号对用户没有信息量，
 * 反而会在每条回答下面都挂一排下标。
 */
export function memoryRefsHtml(refs: readonly MemoryReference[]): string {
  if (refs.length === 0) return "";
  const pills = refs
    .map(
      (ref, index) =>
        `<button type="button" class="message-ref-pill" data-memory-conversation="${escapeHtml(ref.conversationId)}" data-cite-index="${index + 1}" title="来自《${escapeHtml(ref.title)}》">来自《${escapeHtml(ref.title)}》</button>`,
    )
    .join("");
  return `<div class="message-refs">${pills}</div>`;
}
