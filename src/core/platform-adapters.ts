import type {
  ChatConversation,
  ChatPlatform,
  DeepSeekMessage,
  MessageAttachment,
  MessageRole,
  MessageSource,
} from "../types";
import { normalizeHistoryRecord } from "./deepseek-adapter";
import { parseOfficialExport } from "./official-export";

type JsonRecord = Record<string, unknown>;

export interface UniversalParseOptions {
  /** 用户点击平台图标后显式选择的平台；结构识别优先，识别不出时用它兜底。 */
  expectedPlatform?: ChatPlatform;
  /** 文件名用于兜底识别（chatgpt、claude、kimi、豆包、qwen…）。 */
  fileName?: string;
}

export interface UniversalParseResult {
  conversations: ChatConversation[];
  skipped: number;
  /** 文件内出现过的平台；混入多平台时不填单一值。 */
  platforms: ChatPlatform[];
}

const PLATFORM_HINTS: ReadonlyArray<[RegExp, ChatPlatform]> = [
  [/chat[_\s-]?gpt|openai/i, "chatgpt"],
  [/claude|anthropic/i, "claude"],
  [/gemini|bard|google\s*ai/i, "gemini"],
  [/kimi|moonshot/i, "kimi"],
  [/doubao|豆包|bytedance/i, "doubao"],
  [/yuanbao|元宝|tencent/i, "yuanbao"],
  [/qwen|通义|tongyi|dashscope/i, "qwen"],
  [/glm|zhipu|智谱|chatglm/i, "glm"],
  [/deepseek/i, "deepseek"],
];

const VALID_PLATFORMS = new Set<ChatPlatform>([
  "deepseek",
  "chatgpt",
  "claude",
  "gemini",
  "yuanbao",
  "kimi",
  "doubao",
  "qwen",
  "glm",
]);

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    const text = asString(value).trim();
    if (text) return text;
  }
  return "";
}

function asTimestamp(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string") {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric < 1e11 ? Math.round(numeric * 1000) : Math.round(numeric);
    }
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return undefined;
}

function normalizeRole(value: unknown): MessageRole {
  const role = asString(value).toLowerCase();
  if (role === "user" || role === "human" || role === "USER".toLowerCase()) return "user";
  if (role === "assistant" || role === "ai" || role === "bot" || role === "model") return "assistant";
  if (role === "system") return "system";
  return "other";
}

/** 取文本：字符串、string[]、{text}、{parts:[...]} 都兼容。 */
function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === "string") return item;
        if (isRecord(item)) return asString(item.text) || asString(item.content);
        return "";
      })
      .join("")
      .trim();
  }
  if (isRecord(value)) {
    return firstString(value.text, value.content, value.value) || textOf(value.parts);
  }
  return "";
}

function messageId(node: unknown, index: number): string {
  return isRecord(node) ? firstString(node.id, node.message_id, node.uuid) || `m-${index}` : `m-${index}`;
}

/** 从 mapping 取当前活动分支；没有 current_node 时选消息时间最新的叶子。 */
function mappingPath(mapping: JsonRecord, current: string): string[] {
  const nodes = Object.keys(mapping).filter((key) => isRecord(mapping[key]));
  if (nodes.length === 0) return [];

  const parentOf = (key: string): string => {
    const node = mapping[key];
    return isRecord(node) ? firstString(node.parent, node.parent_id, node.parentId) : "";
  };

  let leaf = current && isRecord(mapping[current]) ? current : "";
  if (!leaf) {
    const leaves = nodes.filter((key) => {
      const node = mapping[key];
      const children = isRecord(node) && Array.isArray(node.children) ? node.children : [];
      return children.length === 0;
    });
    const pool = leaves.length > 0 ? leaves : nodes;
    let bestTime = -Infinity;
    for (const key of pool) {
      const node = mapping[key];
      const message = isRecord(node) && isRecord(node.message) ? node.message : null;
      const time = message ? asTimestamp(message.create_time ?? message.createdAt) ?? 0 : 0;
      if (time >= bestTime) {
        bestTime = time;
        leaf = key;
      }
    }
  }

  if (!leaf) return [];
  const path: string[] = [];
  const seen = new Set<string>();
  let cursor = leaf;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    path.push(cursor);
    cursor = parentOf(cursor);
  }
  return path.reverse();
}

function parseChatGPTMessage(node: JsonRecord, index: number): DeepSeekMessage | null {
  const rawMessage = isRecord(node.message) ? node.message : null;
  if (!rawMessage) return null;
  const author = isRecord(rawMessage.author) ? rawMessage.author : null;
  const role = normalizeRole(author?.role);
  if (role === "system" || role === "other") return null;

  const content = textOf(rawMessage.content);
  const metadata = isRecord(rawMessage.metadata) ? rawMessage.metadata : null;
  const thinking = firstString(metadata?.thinking, rawMessage.thinking);
  if (!content && !thinking) return null;

  const message: DeepSeekMessage = {
    id: messageId(rawMessage, index),
    role,
    content,
  };
  const createdAt = asTimestamp(rawMessage.create_time ?? rawMessage.createdAt);
  if (createdAt) message.createdAt = createdAt;
  if (thinking) message.thinking = thinking;
  return message;
}

function parseChatGPT(item: JsonRecord, fallback: ChatPlatform): ChatConversation | null {
  if (!isRecord(item.mapping)) return null;
  const mapping = item.mapping;
  const path = mappingPath(mapping, firstString(item.current_node, item.currentNode));
  const messages = path
    .map((key, index) => parseChatGPTMessage(mapping[key] as JsonRecord, index))
    .filter((message): message is DeepSeekMessage => message !== null);
  if (messages.length === 0) return null;

  const createdAt =
    asTimestamp(item.create_time ?? item.createdAt) ??
    messages[0]?.createdAt;
  const updatedAt =
    asTimestamp(item.update_time ?? item.updatedAt) ??
    messages[messages.length - 1]?.createdAt;
  return {
    sessionId: firstString(item.id, item.conversation_id) || `chatgpt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: firstString(item.title, item.name) || messages.find((message) => message.role === "user")?.content.slice(0, 60) || "未命名对话",
    messages,
    createdAt,
    updatedAt,
    platform: fallback,
  };
}

function parseClaude(item: JsonRecord, fallback: ChatPlatform): ChatConversation | null {
  const rawMessages = Array.isArray(item.chat_messages)
    ? item.chat_messages
    : Array.isArray(item.messages)
      ? item.messages
      : null;
  if (!rawMessages) return null;

  const messages: DeepSeekMessage[] = [];
  for (const [index, value] of rawMessages.entries()) {
    if (!isRecord(value)) continue;
    const role = normalizeRole(value.sender ?? value.role);
    const content = textOf(value.text ?? value.content);
    if (!content) continue;
    const message: DeepSeekMessage = {
      id: messageId(value, index),
      role,
      content,
    };
    const createdAt = asTimestamp(value.created_at ?? value.createdAt);
    if (createdAt) message.createdAt = createdAt;
    messages.push(message);
  }
  if (messages.length === 0) return null;

  const createdAt =
    asTimestamp(item.created_at ?? item.createdAt) ?? messages[0]?.createdAt;
  const updatedAt =
    asTimestamp(item.updated_at ?? item.updatedAt) ??
    messages[messages.length - 1]?.createdAt;
  return {
    sessionId: firstString(item.uuid, item.id, item.conversation_id) || `claude-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: firstString(item.name, item.title) || messages.find((message) => message.role === "user")?.content.slice(0, 60) || "未命名对话",
    messages,
    createdAt,
    updatedAt,
    platform: "claude",
  };
}

/** 通用适配器也要保留来源与附件：否则「导出 JSON 再导入」会静默丢掉联网来源和图片。 */
function readSources(value: unknown): MessageSource[] {
  if (!Array.isArray(value)) return [];
  const sources: MessageSource[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const url = firstString(item.url, item.link);
    if (!url) continue;
    sources.push({
      url,
      title: firstString(item.title, item.name, item.site) || url,
      ...(firstString(item.site) ? { site: firstString(item.site) } : {}),
      ...(firstString(item.siteIcon, item.site_icon) ? { siteIcon: firstString(item.siteIcon, item.site_icon) } : {}),
      ...(firstString(item.snippet, item.description) ? { snippet: firstString(item.snippet, item.description) } : {}),
      ...(firstString(item.publishedAt, item.published_at) ? { publishedAt: firstString(item.publishedAt, item.published_at) } : {}),
    });
  }
  return sources;
}

function readAttachments(value: unknown): MessageAttachment[] {
  if (!Array.isArray(value)) return [];
  const attachments: MessageAttachment[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const name = firstString(item.name, item.file_name, item.filename);
    if (!name) continue;
    const rawSize = item.size ?? item.file_size;
    const size = typeof rawSize === "number" && Number.isFinite(rawSize) && rawSize >= 0 ? rawSize : undefined;
    const key = firstString(item.key);
    const path = firstString(item.path, item.export_path);
    const fileId = firstString(item.fileId, item.file_id);
    const mime = firstString(item.mime, item.file_type);
    const dataUrl = firstString(item.dataUrl, item.data_url);
    const kind = item.kind === "image" || item.kind === "document" ? item.kind : undefined;
    attachments.push({
      name,
      ...(size === undefined ? {} : { size }),
      ...(key ? { key } : {}),
      ...(path ? { path } : {}),
      ...(fileId ? { fileId } : {}),
      ...(mime ? { mime } : {}),
      ...(kind ? { kind } : {}),
      ...(dataUrl ? { dataUrl } : {}),
    });
  }
  return attachments;
}

/** Kimi / 豆包 / 通义千问等导出结构较杂，用通用 messages 适配器。 */
function parseGeneric(item: JsonRecord, fallback: ChatPlatform): ChatConversation | null {
  const rawMessages = Array.isArray(item.messages)
    ? item.messages
    : Array.isArray(item.message_list)
      ? item.message_list
      : Array.isArray(item.chat_messages)
        ? item.chat_messages
        : null;
  if (!rawMessages) return null;

  const messages: DeepSeekMessage[] = [];
  for (const [index, value] of rawMessages.entries()) {
    if (!isRecord(value)) continue;
    const role = normalizeRole(value.role ?? value.sender ?? value.author);
    const content = textOf(value.content ?? value.text ?? value.message);
    const attachments = readAttachments(value.attachments ?? value.files);
    // 只带附件的消息（常见于「发一张图不说话」）此前被 if(!content) 直接丢掉，
    // 于是导出的对话再导入时图片消息整条消失。
    if (!content && attachments.length === 0) continue;
    const message: DeepSeekMessage = {
      id: messageId(value, index),
      role,
      content,
    };
    const createdAt = asTimestamp(
      value.created_at ?? value.create_time ?? value.inserted_at ?? value.createdAt,
    );
    if (createdAt) message.createdAt = createdAt;
    const thinking = firstString(value.thinking, value.reasoning);
    if (thinking) message.thinking = thinking;
    const sources = readSources(value.sources ?? value.search_results ?? value.references);
    if (sources.length > 0) message.sources = sources;
    if (attachments.length > 0) message.attachments = attachments;
    messages.push(message);
  }
  if (messages.length === 0) return null;

  const createdAt =
    asTimestamp(item.created_at ?? item.create_time ?? item.createdAt) ??
    messages[0]?.createdAt;
  const updatedAt =
    asTimestamp(item.updated_at ?? item.update_time ?? item.updatedAt) ??
    messages[messages.length - 1]?.createdAt;
  return {
    sessionId:
      firstString(item.id, item.uuid, item.session_id, item.conversation_id) ||
      `${fallback}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: firstString(item.title, item.name, item.topic) || messages.find((message) => message.role === "user")?.content.slice(0, 60) || "未命名对话",
    messages,
    createdAt,
    updatedAt,
    platform: fallback,
  };
}

/** DeepSeek 官方单会话 JSON：messages 里是 fragments，而不是 content。 */
function hasFragmentMessages(item: JsonRecord): boolean {
  if (!Array.isArray(item.messages)) return false;
  return item.messages.some((message) => isRecord(message) && Array.isArray(message.fragments));
}

function platformFromFileName(fileName: string): ChatPlatform | undefined {
  for (const [pattern, platform] of PLATFORM_HINTS) {
    if (pattern.test(fileName)) return platform;
  }
  return undefined;
}

/** 从文件结构/文件名/用户选择推断平台；结构优先。 */
export function detectPlatform(
  raw: unknown,
  options: UniversalParseOptions = {},
): ChatPlatform | undefined {
  const records = unwrapList(raw)?.filter(isRecord) ?? (isRecord(raw) ? [raw] : []);
  for (const item of records) {
    if (isRecord(item.mapping)) {
      const nodes = Object.values(item.mapping).filter(isRecord);
      if (nodes.some((node) => isRecord(node.message) && Array.isArray(node.message.fragments))) {
        return "deepseek";
      }
      if (nodes.some((node) => isRecord(node.message) && isRecord(node.message.author))) {
        return "chatgpt";
      }
    }
    if (Array.isArray(item.chat_messages)) return "claude";
    if (hasFragmentMessages(item)) return "deepseek";
    if (Array.isArray(item.messages)) {
      const explicit = asString(item.platform).toLowerCase();
      if (VALID_PLATFORMS.has(explicit as ChatPlatform)) return explicit as ChatPlatform;
      const hint = platformFromFileName(options.fileName ?? "");
      if (hint) return hint;
    }
  }
  return platformFromFileName(options.fileName ?? "") ?? options.expectedPlatform;
}

function unwrapList(raw: unknown): unknown[] | null {
  if (Array.isArray(raw)) return raw;
  if (!isRecord(raw)) return null;
  for (const key of ["conversations", "data", "chats", "items", "sessions"]) {
    if (Array.isArray(raw[key])) return raw[key];
  }
  return null;
}

function readNormalized(item: JsonRecord): ChatConversation | null {
  if (typeof item.sessionId !== "string" || !Array.isArray(item.messages)) return null;
  const platform = VALID_PLATFORMS.has(asString(item.platform) as ChatPlatform)
    ? (item.platform as ChatPlatform)
    : undefined;
  return { ...(item as unknown as ChatConversation), platform };
}

/** 解析单条对话，返回平台标签；无法识别返回 null。 */
export function parseUniversalItem(
  item: unknown,
  fallbackPlatform: ChatPlatform | undefined,
  fileName = "",
): ChatConversation | null {
  if (!isRecord(item)) return null;
  const normalized = readNormalized(item);
  if (normalized) return normalized;

  const hint = detectPlatform(item, { expectedPlatform: fallbackPlatform, fileName }) ?? fallbackPlatform;
  if (isRecord(item.mapping)) {
    const nodes = Object.values(item.mapping).filter(isRecord);
    if (nodes.some((node) => isRecord(node.message) && Array.isArray(node.message.fragments))) {
      const parsed = parseOfficialExport([item]).conversations[0];
      return parsed ? { ...parsed, platform: "deepseek" } : null;
    }
    return parseChatGPT(item, "chatgpt");
  }
  if (Array.isArray(item.chat_messages)) return parseClaude(item, hint ?? "claude");
  if (hasFragmentMessages(item)) {
    const parsed = normalizeHistoryRecord(item, firstString(item.id, item.session_id, item.uuid));
    if (parsed) return { ...parsed, platform: "deepseek" };
  }
  if (Array.isArray(item.messages) || Array.isArray(item.message_list)) {
    return parseGeneric(item, hint ?? "deepseek");
  }
  return null;
}

/** 自动识别并解析整份文件。 */
export function parseUniversalExport(
  raw: unknown,
  options: UniversalParseOptions = {},
): UniversalParseResult {
  const list = unwrapList(raw);
  if (!list) {
    throw new Error("没有找到对话数组；支持 DeepSeek / ChatGPT / Claude / Kimi / 豆包 / 通义千问导出文件。");
  }

  const fallback =
    detectPlatform(raw, options) ?? options.expectedPlatform;
  const conversations: ChatConversation[] = [];
  let skipped = 0;
  for (const item of list) {
    const parsed = parseUniversalItem(item, fallback, options.fileName);
    if (parsed) conversations.push(parsed);
    else skipped += 1;
  }
  if (conversations.length === 0) {
    throw new Error(
      "没有解析出任何对话。请确认文件是平台官方导出的 JSON；若结构较新，请把首条对话结构反馈给开发者。",
    );
  }
  const platforms = Array.from(
    new Set(conversations.map((conversation) => conversation.platform ?? "deepseek")),
  ) as ChatPlatform[];
  return { conversations, skipped, platforms };
}
