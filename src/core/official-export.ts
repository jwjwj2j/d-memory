import type {
  DeepSeekConversation,
  DeepSeekMessage,
  MessageAttachment,
  MessageSource,
} from "../types";

/**
 * DeepSeek 官方导出 conversations.json 解析器。
 *
 * 官方结构（2026-10 实测）：
 * - 顶层是对话数组；
 * - 每个对话有 mapping（树），节点为 { id, parent, children, message }；
 * - message.fragments 是片段数组，type 为 REQUEST / THINK / RESPONSE /
 *   SEARCH / TOOL_SEARCH / FILE / TOOL_OPEN。
 *
 * 编辑器会产生分支（重新生成、编辑后继续、同一问题开多个线程）。
 * 导出里没有 current_node 字段，因此这里选择“消息时间最新的叶子”作为
 * 活动分支——这是实测最接近用户最后看到内容的选择。
 */

export interface OfficialFragment {
  type?: string;
  content?: unknown;
  results?: unknown;
  files?: unknown;
}

export interface OfficialMessage {
  model?: string;
  inserted_at?: string;
  fragments?: OfficialFragment[];
}

export interface OfficialNode {
  id?: string;
  parent?: string | null;
  children?: string[];
  message?: OfficialMessage | null;
}

export interface OfficialConversation {
  id?: string;
  title?: string;
  inserted_at?: string;
  updated_at?: string;
  mapping?: Record<string, OfficialNode>;
}

export interface OfficialExportParseOptions {
  includeThinking?: boolean;
  includeSources?: boolean;
  includeAttachments?: boolean;
}

export interface OfficialExportParseResult {
  conversations: DeepSeekConversation[];
  skipped: number;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toTimestampMs(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  return undefined;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** 从树中选出活动路径（根 → 叶子） */
function selectActivePath(mapping: Record<string, OfficialNode>): string[] {
  const keys = Object.keys(mapping).filter((key) => isRecord(mapping[key]));
  if (keys.length === 0) return [];

  const validChildren = (key: string): string[] => {
    const node = mapping[key];
    const children = Array.isArray(node?.children) ? node.children : [];
    return children.map(String).filter((child) => isRecord(mapping[child]));
  };

  const depthOf = (key: string): number => {
    let depth = 0;
    let cursor: string | null | undefined = key;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor) && isRecord(mapping[cursor])) {
      seen.add(cursor);
      depth += 1;
      cursor = mapping[cursor]?.parent ?? null;
    }
    return depth;
  };

  const scoreOf = (key: string): { timestamp: number; depth: number } => {
    const timestamp = toTimestampMs(mapping[key]?.message?.inserted_at) ?? 0;
    return { timestamp, depth: depthOf(key) };
  };

  const leaves = keys.filter((key) => validChildren(key).length === 0);
  const candidates = leaves.length > 0 ? leaves : keys;

  let active = candidates[0];
  let best = scoreOf(active);
  for (const key of candidates) {
    const score = scoreOf(key);
    if (score.timestamp > best.timestamp || (score.timestamp === best.timestamp && score.depth > best.depth)) {
      active = key;
      best = score;
    }
  }

  const path: string[] = [];
  const seen = new Set<string>();
  let cursor: string | null | undefined = active;
  while (cursor && !seen.has(cursor) && isRecord(mapping[cursor])) {
    seen.add(cursor);
    path.push(cursor);
    cursor = mapping[cursor]?.parent ?? null;
  }
  return path.reverse();
}

function collectSources(fragment: OfficialFragment): MessageSource[] {
  if (!Array.isArray(fragment.results)) return [];
  const sources: MessageSource[] = [];
  const seen = new Set<string>();
  for (const item of fragment.results) {
    if (!isRecord(item)) continue;
    const url = asString(item.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    // 站点名/图标/摘要能取到就一起留下，否则导入后来源卡只剩一个首字。
    const site = asString(item.site_name) || asString(item.site);
    const siteIcon = asString(item.site_icon) || asString(item.icon);
    const snippet = asString(item.snippet) || asString(item.description) || asString(item.content);
    const publishedAt = asString(item.published_at) || asString(item.date);
    sources.push({
      title: asString(item.title) || url,
      url,
      ...(site ? { site } : {}),
      ...(siteIcon ? { siteIcon } : {}),
      ...(snippet ? { snippet } : {}),
      ...(publishedAt ? { publishedAt } : {}),
    });
  }
  return sources;
}

function collectAttachments(fragment: OfficialFragment): MessageAttachment[] {
  if (!Array.isArray(fragment.files)) return [];
  const attachments: MessageAttachment[] = [];
  for (const item of fragment.files) {
    if (!isRecord(item)) continue;
    const name = asString(item.file_name) || asString(item.filename) || asString(item.name);
    if (!name) continue;
    const size = typeof item.file_size === "number" ? item.file_size : undefined;
    // 这三个字段决定「原图能不能从 ZIP 里取出来」：
    // export_path 是包内相对路径；file_id 是包内文件名（部分导出用 id 命名）；
    // file_type 让「没有扩展名/名字被改写」的图片也能被认出来。
    const path = asString(item.export_path) || asString(item.path) || asString(item.file_path);
    const fileId = asString(item.file_id) || asString(item.fileId);
    const fileType = asString(item.file_type) || asString(item.mime);
    attachments.push({
      name,
      ...(size === undefined ? {} : { size }),
      ...(path ? { path } : {}),
      ...(fileId ? { fileId } : {}),
      ...(fileType ? { mime: fileType, ...(fileType.startsWith("image/") ? { kind: "image" as const } : {}) } : {}),
    });
  }
  return attachments;
}

function nodeToMessages(
  node: OfficialNode,
  key: string,
  options: Required<OfficialExportParseOptions>,
): DeepSeekMessage[] {
  const fragments = Array.isArray(node.message?.fragments) ? node.message.fragments : [];
  const requests: string[] = [];
  const responses: string[] = [];
  const thoughts: string[] = [];
  const sources: MessageSource[] = [];
  const attachments: MessageAttachment[] = [];
  const seenUrls = new Set<string>();

  for (const fragment of fragments) {
    if (!isRecord(fragment)) continue;
    const type = asString(fragment.type).toUpperCase();
    const content = asString(fragment.content);

    if (type === "REQUEST") {
      if (content) requests.push(content);
    } else if (type === "RESPONSE") {
      if (content) responses.push(content);
    } else if (type === "THINK" && options.includeThinking) {
      if (content) thoughts.push(content);
    } else if ((type === "SEARCH" || type === "TOOL_SEARCH") && options.includeSources) {
      for (const source of collectSources(fragment)) {
        if (seenUrls.has(source.url)) continue;
        seenUrls.add(source.url);
        sources.push(source);
      }
    } else if (type === "FILE" && options.includeAttachments) {
      attachments.push(...collectAttachments(fragment));
    }
  }

  const createdAt = toTimestampMs(node.message?.inserted_at);
  const id = asString(node.id) || key;
  const messages: DeepSeekMessage[] = [];

  const requestText = requests.join("\n\n").trim();
  const responseText = responses.join("\n\n").trim();
  const thinking = thoughts.join("\n\n").trim();
  // FILE 片段属于用户上传：跟 REQUEST 在同一个节点时挂到用户消息上，
  // 不能因此造出一条没有正文的“幽灵”助手消息。
  const userAttachments = requestText ? attachments : [];
  const assistantAttachments = requestText ? [] : attachments;

  if (requestText) {
    messages.push({
      id,
      role: "user",
      content: requestText,
      createdAt,
      ...(userAttachments.length > 0 ? { attachments: userAttachments } : {}),
    });
  }

  if (responseText || thinking || sources.length > 0 || assistantAttachments.length > 0) {
    messages.push({
      id,
      role: "assistant",
      content: responseText,
      createdAt,
      ...(thinking ? { thinking } : {}),
      ...(sources.length > 0 ? { sources } : {}),
      ...(assistantAttachments.length > 0 ? { attachments: assistantAttachments } : {}),
    });
  }

  return messages;
}

function deriveTitle(messages: DeepSeekMessage[]): string {
  const firstUser = messages.find((message) => message.role === "user" && message.content);
  if (!firstUser) return "未命名对话";
  const text = firstUser.content.replace(/\s+/g, " ").trim();
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

function parseConversation(
  raw: OfficialConversation,
  options: Required<OfficialExportParseOptions>,
): DeepSeekConversation | null {
  if (!isRecord(raw)) return null;
  const mapping = raw.mapping;
  if (!isRecord(mapping)) return null;

  const path = selectActivePath(mapping as Record<string, OfficialNode>);
  const messages: DeepSeekMessage[] = [];
  for (const key of path) {
    const node = mapping[key];
    if (!isRecord(node)) continue;
    messages.push(...nodeToMessages(node as OfficialNode, key, options));
  }
  if (messages.length === 0) return null;

  const title = asString(raw.title) || deriveTitle(messages);
  return {
    sessionId: asString(raw.id) || `conv-${messages[0]?.id ?? "unknown"}`,
    title,
    messages,
    createdAt: toTimestampMs(raw.inserted_at),
    updatedAt: toTimestampMs(raw.updated_at),
  };
}

/**
 * 解析官方 conversations.json。
 * 兼容顶层数组或 { conversations: [...] } 两种包裹形式。
 */
export function parseOfficialExport(
  input: unknown,
  options: OfficialExportParseOptions = {},
): OfficialExportParseResult {
  const resolved: Required<OfficialExportParseOptions> = {
    includeThinking: options.includeThinking ?? true,
    includeSources: options.includeSources ?? true,
    includeAttachments: options.includeAttachments ?? true,
  };

  const list = Array.isArray(input)
    ? input
    : isRecord(input) && Array.isArray(input.conversations)
      ? input.conversations
      : [];

  const conversations: DeepSeekConversation[] = [];
  let skipped = 0;

  for (const raw of list) {
    if (!isRecord(raw)) {
      skipped += 1;
      continue;
    }
    const parsed = parseConversation(raw as OfficialConversation, resolved);
    if (parsed) conversations.push(parsed);
    else skipped += 1;
  }

  return { conversations, skipped };
}

/**
 * 单条 mapping 结构的会话（ZIP 里的 `chat_sessions/<id>.json` 也可能是这种形状）。
 * 官网「导出我的数据」的 conversations.json 用 mapping 树，而 ZIP 分片导出沿用同一套
 * 结构；只按 messages/chat_messages 解析会把整条会话当坏包跳过，带图的对话因此整条消失。
 */
export function parseMappingConversation(
  raw: unknown,
  fallbackId?: string,
): DeepSeekConversation | null {
  if (!isRecord(raw) || !isRecord(raw.mapping)) return null;
  const parsed = parseConversation(raw as OfficialConversation, {
    includeThinking: true,
    includeSources: true,
    includeAttachments: true,
  });
  if (!parsed) return null;
  const sessionId = asString(raw.id) || asString(raw.session_id) || parsed.sessionId || fallbackId;
  return sessionId ? { ...parsed, sessionId } : parsed;
}
