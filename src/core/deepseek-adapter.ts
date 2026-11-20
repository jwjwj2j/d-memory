import type {
  DeepSeekConversation,
  DeepSeekMessage,
  MessageAttachment,
  MessageRole,
  MessageSource,
} from "../types";

/**
 * DeepSeek 网页端 IndexedDB 记录 → 统一会话结构。
 *
 * 真实结构（从 Chrome IndexedDB 实测）：
 *   db:    deepseek-chat
 *   store: history-message
 *   value: { id, data: { chat_session: { id, title, inserted_at, updated_at,
 *                    chat_messages: [{ message_id, role: "USER"|"ASSISTANT",
 *                                      content, inserted_at, ... }] } } }
 *
 * 该文件保持纯函数、无浏览器 API，便于单元测试。
 */

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    const text = asString(value).trim();
    if (text) return text;
  }
  return "";
}

function firstRecord(...values: unknown[]): JsonRecord | undefined {
  for (const value of values) {
    if (isRecord(value)) return value;
  }
  return undefined;
}

function firstArray(...values: unknown[]): unknown[] | undefined {
  for (const value of values) {
    if (Array.isArray(value)) return value;
  }
  return undefined;
}

/**
 * 从字符串 / 对象 / 数组 / fragments 中提取正文。
 * DeepSeek 的 content 多数是字符串，但多模态或新版本可能是对象。
 */
export function extractText(value: unknown, depth = 0): string {
  if (depth > 4) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => extractText(item, depth + 1))
      .filter((text) => text.trim().length > 0)
      .join("\n");
  }
  if (!isRecord(value)) return "";

  const direct = value.text ?? value.content ?? value.value ?? value.reasoning_content;
  if (direct !== undefined) {
    const text = extractText(direct, depth + 1);
    if (text.trim()) return text;
  }

  if (Array.isArray(value.fragments)) {
    const text = value.fragments
      .map((fragment) => extractText(fragment, depth + 1))
      .filter((item) => item.trim().length > 0)
      .join("\n");
    if (text.trim()) return text;
  }

  return "";
}

/**
 * DeepSeek 的 inserted_at / updated_at 是秒级浮点数；也兼容毫秒和 ISO 字符串。
 */
export function toTimestampMs(value: unknown): number | undefined {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return undefined;
    return Math.round(value < 1e11 ? value * 1000 : value);
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return undefined;
    if (/^\d+(\.\d+)?$/.test(text)) return toTimestampMs(Number(text));
    const parsed = Date.parse(text);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  return undefined;
}

/** USER / ASSISTANT / SYSTEM → 小写统一角色 */
export function normalizeRole(value: unknown): MessageRole {
  const role = asString(value).trim().toLowerCase();
  if (role === "user" || role === "human" || role === "client") return "user";
  if (role === "assistant" || role === "ai" || role === "bot" || role === "model") return "assistant";
  if (role === "system" || role === "developer") return "system";
  return "other";
}

/**
 * 新版 DeepSeek 把正文放在 fragments 数组里，而不是 message.content：
 *   fragments: [
 *     { type: "REQUEST",  content: "用户问题" },
 *     { type: "THINK",    content: "思考过程" },
 *     { type: "SEARCH",   results: [{ url, title }] },
 *     { type: "RESPONSE", content: "回答正文" },
 *     { type: "FILE",     files: [{ file_name, file_size }] },
 *     { type: "TIP",      content: "AI 生成内容提示" },
 *   ]
 * 旧版字段（content/text）继续保留兼容。
 */
interface ParsedFragments {
  requestText: string;
  responseText: string;
  thinking: string;
  sources: MessageSource[];
  attachments: MessageAttachment[];
}

function collectSources(value: unknown): MessageSource[] {
  if (!Array.isArray(value)) return [];
  const sources: MessageSource[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const url = firstString(item.url, item.link, item.source_url);
    if (!url) continue;
    // 官方载荷除了标题还带站点名/图标/摘要/发布时间；此前只留 title+url，
    // 卡片就只能显示首字、也没有摘要，看起来像「来源信息缺一半」。
    const site = firstString(item.site_name, item.site, item.sitename);
    const siteIcon = firstString(item.site_icon, item.icon, item.favicon);
    const snippet = firstString(item.snippet, item.summary, item.description, item.content);
    const publishedAt = firstString(item.published_at, item.publish_time, item.date);
    sources.push({
      url,
      title: firstString(item.title, item.name, item.site_name) || url,
      ...(site ? { site } : {}),
      ...(siteIcon ? { siteIcon } : {}),
      ...(snippet ? { snippet } : {}),
      ...(publishedAt ? { publishedAt } : {}),
    });
  }
  return sources;
}

function collectAttachments(value: unknown): MessageAttachment[] {
  if (!Array.isArray(value)) return [];
  const attachments: MessageAttachment[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const name = firstString(item.file_name, item.filename, item.name, item.file_id, item.id);
    if (!name) continue;
    const rawSize = item.file_size ?? item.size;
    const size = typeof rawSize === "number" && Number.isFinite(rawSize) && rawSize >= 0 ? rawSize : undefined;
    // export_path 指向 ZIP 里的原始文件（chat_sessions/<id>_files/...），导入图片时靠它取字节。
    const path = firstString(item.export_path, item.path, item.file_path);
    const fileId = firstString(item.file_id, item.fileId, item.id);
    const fileType = firstString(item.file_type, item.mime);
    attachments.push({
      name,
      ...(size === undefined ? {} : { size }),
      ...(path ? { path } : {}),
      ...(fileId ? { fileId } : {}),
      ...(fileType
        ? { mime: fileType, ...(fileType.startsWith("image/") ? { kind: "image" as const } : {}) }
        : {}),
    });
  }
  return attachments;
}

function dedupeSources(sources: MessageSource[]): MessageSource[] {
  const seen = new Set<string>();
  return sources.filter((source) => {
    if (seen.has(source.url)) return false;
    seen.add(source.url);
    return true;
  });
}

function dedupeAttachments(attachments: MessageAttachment[]): MessageAttachment[] {
  const seen = new Set<string>();
  return attachments.filter((attachment) => {
    const key = `${attachment.name}:${attachment.size ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function parseFragments(raw: unknown): ParsedFragments | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;

  let requestText = "";
  let responseText = "";
  let thinking = "";
  const sources: MessageSource[] = [];
  const attachments: MessageAttachment[] = [];

  for (const item of raw) {
    if (!isRecord(item)) continue;
    const type = asString(item.type).trim().toUpperCase();
    const content = extractText(item.content).trim();

    if (type === "REQUEST") requestText += `${requestText ? "\n\n" : ""}${content}`;
    else if (type === "RESPONSE") responseText += `${responseText ? "\n\n" : ""}${content}`;
    else if (type === "THINK") thinking += `${thinking ? "\n\n" : ""}${content}`;
    else if (
      type === "SEARCH" ||
      type === "TOOL_SEARCH" ||
      type === "TOOL_OPEN" ||
      type === "READ_LINK"
    ) {
      // SEARCH / TOOL_SEARCH 把结果放在 results；TOOL_OPEN / READ_LINK 可能直接带 url。
      sources.push(...collectSources(item.results));
      const url = firstString(item.url, item.link, item.source_url);
      if (url) sources.push({ url, title: firstString(item.title, item.name, item.site_name) || url });
    } else if (type === "FILE") attachments.push(...collectAttachments(item.files));
    // TIP（AI 生成提示）、CONTENT_RISK（合规水印）没有可归档正文，忽略。
  }

  return {
    requestText: requestText.trim(),
    responseText: responseText.trim(),
    thinking: thinking.trim(),
    sources: dedupeSources(sources),
    attachments: dedupeAttachments(attachments),
  };
}

function messageFromFragments(raw: JsonRecord, fragments: ParsedFragments): DeepSeekMessage | null {
  let role = normalizeRole(raw.role ?? raw.author ?? raw.sender);
  if (role === "other") {
    if (fragments.responseText) role = "assistant";
    else if (fragments.requestText) role = "user";
  }

  const primary =
    role === "assistant"
      ? fragments.responseText || fragments.requestText
      : role === "user"
        ? fragments.requestText || fragments.responseText
        : [fragments.requestText, fragments.responseText].filter(Boolean).join("\n\n");

  if (!primary && !fragments.thinking && fragments.sources.length === 0 && fragments.attachments.length === 0) {
    return null;
  }

  const message: DeepSeekMessage = { role, content: primary };
  if (fragments.thinking) message.thinking = fragments.thinking;
  if (fragments.sources.length > 0) message.sources = fragments.sources;
  if (fragments.attachments.length > 0) message.attachments = fragments.attachments;

  const id = firstString(raw.message_id, raw.id, raw.uuid);
  if (id) message.id = id;

  const createdAt = toTimestampMs(
    raw.inserted_at ?? raw.created_at ?? raw.create_time ?? raw.createdAt ?? raw.timestamp
  );
  if (createdAt) message.createdAt = createdAt;

  return message;
}

function normalizeMessage(raw: unknown): DeepSeekMessage | null {
  if (!isRecord(raw)) return null;

  const fragments = parseFragments(raw.fragments);
  if (fragments) {
    const fromFragments = messageFromFragments(raw, fragments);
    if (fromFragments) return fromFragments;
  }

  const content = [raw.content, raw.text, raw.message, raw.answer]
    .map((value) => extractText(value))
    .find((text) => text.trim().length > 0)
    ?.trim();
  if (!content) return null;

  const message: DeepSeekMessage = {
    role: normalizeRole(raw.role ?? raw.author ?? raw.sender),
    content,
  };

  const id = firstString(raw.message_id, raw.id, raw.uuid);
  if (id) message.id = id;

  const createdAt = toTimestampMs(
    raw.inserted_at ?? raw.created_at ?? raw.create_time ?? raw.createdAt ?? raw.timestamp
  );
  if (createdAt) message.createdAt = createdAt;

  return message;
}

/**
 * chat_messages 里包含所有重新生成/续聊产生的分支；用 chat_session.current_message_id
 * 从当前叶子沿 parent_id 回溯，得到界面正在展示的那条路径。缺失时退回全部消息。
 */
function selectActiveBranch(rawMessages: unknown[], session: JsonRecord): unknown[] {
  if (rawMessages.length < 2) return rawMessages;

  const byId = new Map<string, JsonRecord>();
  for (const item of rawMessages) {
    if (!isRecord(item)) continue;
    const id = firstString(item.message_id, item.id);
    if (id) byId.set(id, item);
  }

  const currentId = firstString(session.current_message_id, session.currentMessageId);
  if (!currentId || !byId.has(currentId)) return rawMessages;

  const path: unknown[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined = currentId;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const item = byId.get(cursor);
    if (!item) break;
    path.push(item);
    cursor = firstString(item.parent_id, item.parentId) || undefined;
  }

  return path.length >= 2 ? path.reverse() : rawMessages;
}

function dedupeMessages(messages: DeepSeekMessage[]): DeepSeekMessage[] {
  const seen = new Set<string>();
  const result: DeepSeekMessage[] = [];
  for (const message of messages) {
    const key = message.id
      ? `id:${message.id}`
      : `${message.role}:${message.createdAt ?? ""}:${message.content}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(message);
  }
  return result;
}

function sortMessages(messages: DeepSeekMessage[]): DeepSeekMessage[] {
  if (messages.length < 2) return messages;
  if (messages.some((message) => message.createdAt === undefined)) return messages;
  return [...messages].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
}

function deriveTitle(messages: DeepSeekMessage[]): string {
  const source = messages.find((message) => message.role === "user") ?? messages[0];
  const text = (source?.content ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "未命名对话";
  return text.length > 32 ? `${text.slice(0, 32)}…` : text;
}

function unwrapData(raw: JsonRecord): JsonRecord {
  if (isRecord(raw.data)) return raw.data;
  if (typeof raw.data === "string") {
    try {
      const parsed: unknown = JSON.parse(raw.data);
      if (isRecord(parsed)) return parsed;
    } catch {
      // 不是 JSON 字符串，继续按原始记录处理
    }
  }
  return raw;
}

/** 把 IndexedDB 的 key（可能是数组）转成稳定的 sessionId 兜底值 */
export function keyToString(key: unknown): string | undefined {
  if (typeof key === "string") return key;
  if (typeof key === "number") return String(key);
  if (Array.isArray(key)) {
    const parts = key.map((item) => keyToString(item)).filter((item): item is string => Boolean(item));
    return parts.length > 0 ? parts.join(":") : undefined;
  }
  return undefined;
}

/**
 * 归一化一条 history-message 记录。
 * 结构不匹配、没有正文或没有消息时返回 null。
 */
export function normalizeHistoryRecord(raw: unknown, fallbackKey?: string): DeepSeekConversation | null {
  if (!isRecord(raw)) return null;

  const data = unwrapData(raw);
  const session = firstRecord(data.chat_session, data.session, data.conversation, data.chat) ?? data;

  const rawMessages = firstArray(
    data.chat_messages,
    session.chat_messages,
    data.messages,
    session.messages,
    data.history,
    session.history,
    data.chatMessages,
    session.chatMessages
  );
  const activeMessages = rawMessages ? selectActiveBranch(rawMessages, session) : [];
  // 当前分支的 path 顺序才是界面顺序；DeepSeek 的 inserted_at 可能让助手消息
  // 比对应的用户消息早几毫秒，不能再按时间重排。只有回退到全部消息时才排序。
  const usedActiveBranch = activeMessages !== rawMessages;

  let messages = dedupeMessages(
    activeMessages
      .map((message) => normalizeMessage(message))
      .filter((message): message is DeepSeekMessage => message !== null)
  );
  if (!usedActiveBranch) messages = sortMessages(messages);

  // 兜底：如果整个记录本身就是一条消息（结构变化时仍能救回一部分数据）
  if (messages.length === 0) {
    const single = normalizeMessage(raw);
    if (single) messages = [single];
  }

  if (messages.length === 0) return null;

  const sessionId =
    firstString(session.id, data.id, raw.id, fallbackKey) || `session-${messages[0].id ?? "unknown"}`;
  const title =
    firstString(session.title, data.title, raw.title).replace(/\s+/g, " ").trim() ||
    deriveTitle(messages);

  const createdAt =
    toTimestampMs(
      session.inserted_at ??
        data.inserted_at ??
        raw.inserted_at ??
        session.created_at ??
        data.created_at ??
        raw.created_at
    ) ?? messages[0]?.createdAt;

  const updatedAt = toTimestampMs(
    session.updated_at ??
      data.updated_at ??
      raw.updated_at ??
      session.update_time ??
      data.update_time ??
      raw.update_time
  );

  const conversation: DeepSeekConversation = { sessionId, title, messages };
  if (createdAt) conversation.createdAt = createdAt;
  if (updatedAt) conversation.updatedAt = updatedAt;
  const currentMessageId = firstString(
    session.current_message_id,
    session.currentMessageId,
    data.current_message_id,
    data.currentMessageId
  );
  if (currentMessageId) conversation.currentMessageId = currentMessageId;
  return conversation;
}
