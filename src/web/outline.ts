import type { DeepSeekConversation } from "../types";
import { codePointLength, truncateByCodePoints } from "./v4/text-boundary";

export interface OutlineItem {
  /** 对应 conversation.messages 的下标，用于滚动定位。 */
  messageIndex: number;
  /** 列表里展示的短标题，最多 15 个字符 + 省略号。 */
  label: string;
  /** 清洗后的完整用户提问，用于 title 提示。 */
  fullText: string;
}

const MAX_LABEL_LENGTH = 15;

/** 这些短句没有导航价值，不进入大纲。 */
const IGNORED_SHORT_MESSAGES =
  /^(?:你好|您好|hi|hello|hey|继续|谢谢|感谢|好的|好|ok|okay|嗯|在吗|在么|测试|test|收到|明白|行|可以)[\s!！?？。.,，、~～…]*$/i;

function cleanText(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/~~~[\s\S]*?~~~/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/[#>*_~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 从用户提问生成大纲项。规则：
 * - 只看 role === "user" 且有正文的消息；
 * - 过滤“你好 / 继续 / 谢谢”等无意义短句；
 * - 超过 15 个字符截断，并加省略号；
 * - 保留消息下标，点击后可以 scrollIntoView 到气泡。
 */
export function buildOutline(conversation: Pick<DeepSeekConversation, "messages">): OutlineItem[] {
  const items: OutlineItem[] = [];
  for (const [messageIndex, message] of conversation.messages.entries()) {
    if (message.role !== "user") continue;
    const fullText = cleanText(message.content ?? "");
    if (!fullText) continue;
    if (IGNORED_SHORT_MESSAGES.test(fullText)) continue;
    if (codePointLength(fullText) < 2) continue;
    const label =
      codePointLength(fullText) > MAX_LABEL_LENGTH
        ? truncateByCodePoints(fullText, MAX_LABEL_LENGTH)
        : fullText;
    items.push({ messageIndex, label, fullText });
  }
  return items;
}
