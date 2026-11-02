/**
 * 消息数组变更的纯函数。
 *
 * 不碰 DOM、不落库；main 负责调用、持久化并触发重渲染。
 * 单删使用“问答对”范围，批量删除使用精确索引，两者共享 removeMessages。
 */
import type { UniversalMessage } from "./types";

export interface MessageRange {
  start: number;
  end: number;
}

export type MessageRemoval =
  | { kind: "range"; range: MessageRange }
  | { kind: "exact"; indexes: readonly number[] };

/** 单条消息对应的问答对范围：user → 到下一 assistant；assistant → 最近 user；其余只删自己。 */
export function messagePairRange(messages: UniversalMessage[], index: number): MessageRange | null {
  if (!Number.isInteger(index) || index < 0 || index >= messages.length) return null;
  const role = messages[index].role;

  if (role === "user") {
    let end = index;
    for (let i = index + 1; i < messages.length; i += 1) {
      end = i;
      if (messages[i].role === "assistant") break;
    }
    return { start: index, end };
  }

  if (role === "assistant") {
    for (let i = index - 1; i >= 0; i -= 1) {
      if (messages[i].role === "user") return { start: i, end: index };
    }
    // 没有配对的用户提问：只删这条回答，避免误删前面的其他回答。
    return { start: index, end: index };
  }

  return { start: index, end: index };
}

/** 从消息数组删除选中范围，始终返回新数组。 */
export function removeMessages(messages: UniversalMessage[], removal: MessageRemoval): UniversalMessage[] {
  if (removal.kind === "range") {
    const start = Math.max(0, removal.range.start);
    const end = Math.min(messages.length - 1, removal.range.end);
    if (start > end) return messages.slice();
    return messages.filter((_, i) => i < start || i > end);
  }

  const indexes = new Set(
    removal.indexes.filter((index) => Number.isInteger(index) && index >= 0 && index < messages.length),
  );
  if (indexes.size === 0) return messages.slice();
  return messages.filter((_, i) => !indexes.has(i));
}
