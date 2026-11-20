import type { UniversalConversation } from "./types";

/**
 * 冷启动恢复：只改内存里的标记，不写库。
 * 返回是否有回答从 streaming 变成 interrupted；没有变化时不触发落盘。
 */
export function markConversationInterrupted(conversation: UniversalConversation): boolean {
  let changed = false;
  for (const message of conversation.messages) {
    if (message.streamState === "streaming") {
      message.streamState = "interrupted";
      changed = true;
    }
  }
  return changed;
}

/** 统计仍然带 streaming 标记的回答数，供启动提示。 */
export function countStreamingMessages(conversation: UniversalConversation): number {
  return conversation.messages.filter((message) => message.streamState === "streaming").length;
}
