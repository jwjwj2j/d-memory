import type { UniversalConversation } from "./types";

export type SessionStatus = "streaming" | "interrupted" | "error" | "idle";

export interface SessionStatusInfo {
  status: SessionStatus;
  label: string;
}

/**
 * 推导单个对话在侧栏与标签页中的实时运行状态。
 * 优先级：正在流式生成 > 请求出错 > 冷启动中断/触顶待续写 > 空闲。
 */
export function resolveConversationStatus(
  conversation: UniversalConversation | undefined,
  streamingConversationId: string | null | undefined,
  errorConversationIds?: ReadonlySet<string>,
): SessionStatusInfo {
  if (!conversation) return { status: "idle", label: "" };
  if (streamingConversationId && conversation.id === streamingConversationId) {
    return { status: "streaming", label: "正在生成" };
  }
  if (errorConversationIds?.has(conversation.id)) {
    return { status: "error", label: "生成出错" };
  }
  const last = conversation.messages[conversation.messages.length - 1];
  if (last?.role === "assistant" && (last.streamState === "interrupted" || last.terminal === "length")) {
    return {
      status: "interrupted",
      label: last.streamState === "interrupted" ? "上次生成已中断" : "输出触顶，可继续生成",
    };
  }
  return { status: "idle", label: "" };
}
