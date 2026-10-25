/**
 * 真实 DeepSeek IndexedDB 结构 fixture。
 * 结构依据本机 Chrome 中 chat.deepseek.com 的 LevelDB 实际记录整理。
 */

export interface FixtureMessage {
  id?: string | number;
  role?: string;
  content?: unknown;
  insertedAt?: number;
}

export interface FixtureOptions {
  sessionId?: string;
  title?: string;
  insertedAt?: number;
  updatedAt?: number;
  messages?: FixtureMessage[];
  /** chat_messages 放在 data 下（兄弟节点），还是 chat_session 内部 */
  messagesLocation?: "inside" | "sibling";
  includeData?: boolean;
}

const DEFAULT_MESSAGES: FixtureMessage[] = [
  {
    id: 101,
    role: "USER",
    content: "帮我看看这个 API 报错：请求返回 401",
    insertedAt: 1730000001.5,
  },
  {
    id: 102,
    role: "ASSISTANT",
    content: "先检查请求头里的 Authorization 是否带上了 Bearer 前缀。",
    insertedAt: 1730000005.75,
  },
];

function toRawMessage(message: FixtureMessage): Record<string, unknown> {
  return {
    message_id: message.id ?? null,
    parent_id: null,
    model: "",
    role: message.role ?? "USER",
    thinking_enabled: false,
    ban_edit: false,
    ban_regenerate: false,
    status: "FINISHED",
    incomplete_message: 0,
    accumulated_token_usage: 0,
    feedback: null,
    inserted_at: message.insertedAt ?? null,
    search_enabled: false,
    fragments: [],
    content: message.content ?? "",
  };
}

export function makeMessages(messages: FixtureMessage[] = DEFAULT_MESSAGES): Record<string, unknown>[] {
  return messages.map(toRawMessage);
}

export function makeHistoryRecord(options: FixtureOptions = {}): Record<string, unknown> {
  const sessionId = options.sessionId ?? "2d12fcb-2428-4b91-9a4c-97df1958a0f3";
  const messages = makeMessages(options.messages ?? DEFAULT_MESSAGES);
  const messagesLocation = options.messagesLocation ?? "inside";

  const chatSession: Record<string, unknown> = {
    id: sessionId,
    title: options.title ?? "API 联调记录",
    title_type: "SYSTEM",
    model_type: "default",
    pinned: false,
    updated_at: options.updatedAt ?? 1730000100.25,
    seq_id: 42,
    agent: "chat",
    version: 3,
    is_empty: false,
    current_message_id: 102,
    inserted_at: options.insertedAt ?? 1730000000.5,
    chat_messages: messagesLocation === "inside" ? messages : undefined,
  };

  if (messagesLocation === "sibling") {
    delete chatSession.chat_messages;
  }

  const data: Record<string, unknown> = { chat_session: chatSession };
  if (messagesLocation === "sibling") data.chat_messages = messages;

  if (options.includeData === false) {
    return { id: sessionId, title: options.title ?? "API 联调记录", chat_messages: messages };
  }

  return { id: sessionId, data };
}
