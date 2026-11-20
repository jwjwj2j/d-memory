/**
 * 引用追问：把一段回复变成 Markdown 引用块，随下一条用户消息发出。
 * 只影响用户消息正文，不新增消息类型，也不改记忆/请求组装。
 */
import { truncateByCodePoints } from "./text-boundary";

/** 引用块最多带多少码点；整篇答案塞进去只会挤占本次提问的预算。 */
export const QUOTE_MAX_CODE_POINTS = 500;

/** 只做空白与长度规整，不拼 `>`；输入框预览也需要同一份文本。 */
export function clipQuoteText(text: string, max = QUOTE_MAX_CODE_POINTS): string {
  return truncateByCodePoints(text.replace(/\n{3,}/g, "\n\n").trim(), max);
}

/** 空引用返回空串；多行逐行加 `>`，保证渲染出来仍是一整块引用。 */
export function buildQuoteBlock(text: string, max = QUOTE_MAX_CODE_POINTS): string {
  const clipped = clipQuoteText(text, max);
  if (!clipped) return "";
  const lines = clipped.split("\n").map((line) => (line ? `> ${line}` : ">"));
  return `${lines.join("\n")}\n\n`;
}
