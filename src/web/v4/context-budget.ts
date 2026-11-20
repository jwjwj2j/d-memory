/**
 * 输入区上下文预算：发送前给一个粗略估算，帮助用户在触发压缩前先看到长度。
 *
 * 不是计费口径：只复用 `estimateMessageTokens` 的本地估算，不引入分词器。
 */
import { estimateMessageTokens, type ChatMessage } from "./api";

export type BudgetLevel = "ok" | "warn" | "over";

export interface BudgetView {
  usedTokens: number;
  limitTokens: number;
  percent: number;
  level: BudgetLevel;
  text: string;
}

/** 70% 开始提示，超过预算则标红。 */
export const BUDGET_WARN_PERCENT = 70;

function compact(value: number): string {
  if (value < 1000) return String(Math.round(value));
  if (value < 10_000) return `${(value / 1000).toFixed(1)}k`;
  return `${Math.round(value / 1000)}k`;
}

/** 估算本轮输入 + 已有历史的 token；limit 为 0 表示不裁剪，不显示预算。 */
export function buildBudgetView(messages: ChatMessage[], limitTokens: number): BudgetView | null {
  if (!Number.isFinite(limitTokens) || limitTokens <= 0) return null;
  const usedTokens = messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
  const percent = Math.round((usedTokens / limitTokens) * 100);
  const level: BudgetLevel = percent >= 100 ? "over" : percent >= BUDGET_WARN_PERCENT ? "warn" : "ok";
  return {
    usedTokens,
    limitTokens,
    percent,
    level,
    text: `≈ ${compact(usedTokens)} / ${compact(limitTokens)}`,
  };
}
