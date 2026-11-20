import type JSZip from "jszip";
import type {
  ChatPlatform,
  DeepSeekConversation,
  DeepSeekMessage,
  MessageAttachment,
  MessageRole,
} from "../types";
import { normalizeHistoryRecord } from "../core/deepseek-adapter";
import { parseMappingConversation } from "../core/official-export";
import { parseUniversalItem } from "../core/platform-adapters";
import { classifyConversation } from "../core/classifier-rules";
import { dedupeConversations } from "./dedup";
import { OFF_MAIN_THREAD_THRESHOLD, parseJsonOffMainThread } from "./off-main-thread";

/** 一个导入来源：一次导入的文件及其对话。 */
export interface WebSource {
  id: string;
  fileName: string;
  importedAt: number;
  sourceSize?: number;
  skipped?: number;
  /** 这份来源主要来自哪个平台；混合来源不填。 */
  platform?: ChatPlatform;
  /** 文件内容 SHA-256（十六进制）；用于识别“同一文件改名后重复导入”。 */
  contentHash?: string;
  /**
   * 从本工具导出的 ZIP/文件夹重新导入时携带的来源映射。
   * data.json 里只有合并后的对话，靠它还原“按来源浏览”。
   */
  provenance?: SourceProvenance[];
  conversations: DeepSeekConversation[];
}

export interface SourceProvenance {
  id: string;
  fileName: string;
  importedAt: number;
  sourceSize?: number;
  skipped?: number;
  conversationIds: string[];
}

/**
 * 网页端持有的数据集：多个来源 + 合并去重后的对话。
 *
 * 来源保留各自完整的对话，用来支持「按来源浏览」和「移除来源」；
 * conversations 是按 sessionId 去重后的视图，供搜索、列表和导出使用。
 */
export interface WebDataset {
  sources: WebSource[];
  conversations: DeepSeekConversation[];
  duplicates: number;
}

export type ImportProgress = (text: string) => void;

/** ZIP 里读出的单个附件字节；由调用方负责落库（例如写入 IndexedDB）。 */
export interface ImportedAttachment {
  key: string;
  name: string;
  size: number;
  mime: string;
  bytes: Uint8Array;
}

export interface ImportDatasetOptions {
  platform?: ChatPlatform;
  /** 每读出一张图片就回调一次；不传则不提取图片，保持纯元数据导入。 */
  onAttachment?: (attachment: ImportedAttachment) => void | Promise<void>;
}

type JsonRecord = Record<string, unknown>;

const IMAGE_PATH = /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i;

function attachmentMime(name: string): string {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  if (ext === "gif") return "image/gif";
  if (ext === "bmp") return "image/bmp";
  if (ext === "avif") return "image/avif";
  if (ext === "svg") return "image/svg+xml";
  return "application/octet-stream";
}

function buildZipEntryIndex(zip: JSZip): Map<string, JSZip.JSZipObject> {
  const byBase = new Map<string, JSZip.JSZipObject>();
  zip.forEach((path, entry) => {
    if (!entry.dir) byBase.set(zipBaseName(path), entry);
  });
  return byBase;
}

function findZipEntry(
  zip: JSZip,
  path: string,
  byBase: Map<string, JSZip.JSZipObject>,
): JSZip.JSZipObject | undefined {
  const normalized = path.replace(/^\.?\//, "");
  try {
    const direct = zip.file(normalized);
    if (direct) return direct;
  } catch {
    // 非法路径继续尝试按文件名匹配。
  }
  return byBase.get(zipBaseName(normalized));
}

/** 只提取图片；一张损坏不影响对话入库。 */
async function extractConversationImages(
  zip: JSZip,
  conversation: DeepSeekConversation,
  onAttachment: NonNullable<ImportDatasetOptions["onAttachment"]>,
  byBase: Map<string, JSZip.JSZipObject>,
): Promise<void> {
  const stored = new Set<string>();
  const failed = new Set<string>();
  for (const message of conversation.messages) {
    for (const attachment of message.attachments ?? []) {
      if (attachment.key && stored.has(attachment.key)) continue;
      // 官方导出的图片不一定带扩展名（file_name 可能被改写，包内按 file_id 命名），
      // 所以「是不是图片」优先看 FILE 片段给的类型，最后才退回扩展名。
      const isImage =
        attachment.kind === "image" ||
        /^image\//i.test(attachment.mime ?? "") ||
        IMAGE_PATH.test(attachment.path ?? "") ||
        IMAGE_PATH.test(attachment.name);
      if (!isImage) continue;
      const entry = findAttachmentEntry(zip, attachment, byBase);
      if (!entry) continue;
      const name = attachment.name || zipBaseName(entry.name);
      const key = attachment.path ?? entry.name;
      if (failed.has(key)) continue;
      try {
        const bytes = await entry.async("uint8array");
        await onAttachment({
          key,
          name,
          size: attachment.size ?? bytes.byteLength,
          mime: attachment.mime && /^image\//i.test(attachment.mime) ? attachment.mime : attachmentMime(name),
          bytes,
        });
        stored.add(key);
        attachment.key = key;
      } catch {
        failed.add(key);
      }
    }
  }
}

/**
 * 在包里定位附件条目：先按 export_path，再按原文件名，最后按 file_id。
 * 三者都要试——不同批次的导出，包内文件名与 FILE 片段里的名字对不上。
 */
function findAttachmentEntry(
  zip: JSZip,
  attachment: MessageAttachment,
  byBase: Map<string, JSZip.JSZipObject>,
): JSZip.JSZipObject | undefined {
  if (attachment.path) {
    const direct = findZipEntry(zip, attachment.path, byBase);
    if (direct) return direct;
  }
  if (attachment.name) {
    const byName = byBase.get(zipBaseName(attachment.name)) ?? findZipEntry(zip, attachment.name, byBase);
    if (byName) return byName;
  }
  if (attachment.fileId) {
    // 包内常见命名：`<file_id>.png`，或 `<file_id>` 本身。
    const exact = byBase.get(attachment.fileId);
    if (exact) return exact;
    for (const [base, entry] of byBase) {
      if (base.startsWith(`${attachment.fileId}.`)) return entry;
    }
  }
  return undefined;
}

const VALID_ROLES = new Set<MessageRole>(["user", "assistant", "system", "other"]);

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asTimestamp(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string" && value.trim()) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric < 1e11 ? Math.round(numeric * 1000) : Math.round(numeric);
    }
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return undefined;
}

function normalizeMessage(value: unknown): DeepSeekMessage | null {
  if (!isRecord(value)) return null;
  const role = asString(value.role) as MessageRole;
  const content = asString(value.content);
  const thinking = asString(value.thinking);

  const sources = Array.isArray(value.sources)
    ? value.sources
        .filter(isRecord)
        .map((source) => ({ title: asString(source.title), url: asString(source.url) }))
        .filter((source) => source.url)
    : [];
  const attachments = Array.isArray(value.attachments)
    ? value.attachments
        .filter(isRecord)
        .map((attachment) => ({
          name: asString(attachment.name),
          size: typeof attachment.size === "number" ? attachment.size : undefined,
          path: asString(attachment.path) || undefined,
          key: asString(attachment.key) || undefined,
          mime: asString(attachment.mime) || undefined,
          kind:
            attachment.kind === "image"
              ? ("image" as const)
              : attachment.kind === "document"
                ? ("document" as const)
                : undefined,
          pages:
            typeof attachment.pages === "number" &&
            Number.isFinite(attachment.pages) &&
            attachment.pages >= 0
              ? Math.floor(attachment.pages)
              : undefined,
        }))
        .filter((attachment) => attachment.name)
    : [];

  // 正文、思考、来源、附件都没有的消息才丢弃。
  // 只带 SEARCH / FILE 元数据的助手消息也是有效数据，往返导入时不能丢。
  if (!content && !thinking && sources.length === 0 && attachments.length === 0) return null;

  const message: DeepSeekMessage = {
    role: VALID_ROLES.has(role) ? role : "other",
    content,
  };

  if (typeof value.id === "string" && value.id) message.id = value.id;
  const createdAt = asTimestamp(value.createdAt);
  if (createdAt) message.createdAt = createdAt;
  if (thinking) message.thinking = thinking;
  if (sources.length > 0) message.sources = sources;
  if (attachments.length > 0) message.attachments = attachments;

  return message;
}

/** 校验并规范化一份已经是我们自己格式的对话（例如 ZIP 里的 data.json）。 */
function normalizeStoredConversation(value: unknown): DeepSeekConversation | null {
  if (!isRecord(value)) return null;
  const sessionId = asString(value.sessionId);
  if (!sessionId || !Array.isArray(value.messages)) return null;

  const messages = value.messages
    .map(normalizeMessage)
    .filter((message): message is DeepSeekMessage => message !== null);
  if (messages.length === 0) return null;

  const conversation: DeepSeekConversation = {
    sessionId,
    title: asString(value.title) || "未命名对话",
    messages,
  };
  const createdAt = asTimestamp(value.createdAt);
  const updatedAt = asTimestamp(value.updatedAt);
  if (createdAt) conversation.createdAt = createdAt;
  if (updatedAt) conversation.updatedAt = updatedAt;
  if (typeof value.category === "string" && value.category.trim()) {
    conversation.category = value.category.trim();
  }
  const platform = asString(value.platform);
  if (["deepseek", "chatgpt", "claude", "kimi", "doubao", "qwen"].includes(platform)) {
    conversation.platform = platform as ChatPlatform;
  }
  return conversation;
}

function createSourceId(): string {
  return `src-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function parseProvenance(raw: unknown): SourceProvenance[] {
  if (!isRecord(raw) || !Array.isArray(raw.sources)) return [];
  const result: SourceProvenance[] = [];
  for (const item of raw.sources) {
    if (!isRecord(item)) continue;
    const conversationIds = Array.isArray(item.conversationIds)
      ? item.conversationIds.filter((id): id is string => typeof id === "string" && Boolean(id))
      : [];
    if (conversationIds.length === 0) continue;
    result.push({
      id: asString(item.id) || `prov-${result.length + 1}`,
      fileName: asString(item.fileName) || "导入的来源",
      importedAt: asTimestamp(item.importedAt) ?? Date.now(),
      sourceSize: typeof item.sourceSize === "number" ? item.sourceSize : undefined,
      skipped: typeof item.skipped === "number" ? item.skipped : undefined,
      conversationIds,
    });
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* 平台适配器与自动嗅探                                                */
/* ------------------------------------------------------------------ */

export type ImportAdapterId = "deepseek" | "chatgpt" | "claude" | "generic";

/** 分片大小：每 20 条让出一次主线程，避免大文件解析时 UI 卡死。 */
const IMPORT_CHUNK_SIZE = 20;

const ADAPTER_LABELS: Record<ImportAdapterId, string> = {
  deepseek: "DeepSeek",
  chatgpt: "ChatGPT",
  claude: "Claude",
  generic: "通用",
};

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** 取出各平台导出常见的顶层对话数组。 */
function extractConversationList(raw: unknown): unknown[] | null {
  if (Array.isArray(raw)) return raw;
  if (!isRecord(raw)) return null;
  for (const key of ["conversations", "data", "chats", "items", "sessions"]) {
    if (Array.isArray(raw[key])) return raw[key] as unknown[];
  }
  return null;
}

function hasFragments(value: unknown): boolean {
  return isRecord(value) && Array.isArray(value.fragments);
}

/** 单个会话 JSON（不是一个数组）也视为一条对话。 */
function looksLikeConversation(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    typeof value.sessionId === "string" ||
    Array.isArray(value.messages) ||
    Array.isArray(value.chat_messages) ||
    isRecord(value.mapping)
  );
}

function unwrapConversationList(raw: unknown): unknown[] | null {
  return extractConversationList(raw) ?? (looksLikeConversation(raw) ? [raw] : null);
}

/**
 * 容器自动嗅探：只看 JSON 根节点特征，不依赖文件名。
 * - mapping + message.fragments → DeepSeek 官方导出
 * - mapping + message.author   → ChatGPT conversations.json
 * - chat_messages              → Claude 导出
 * - messages + fragments       → DeepSeek 单会话 JSON
 */
export function sniffJsonAdapter(raw: unknown): ImportAdapterId {
  const list = unwrapConversationList(raw) ?? [];
  for (const item of list) {
    if (!isRecord(item)) continue;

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
    if (Array.isArray(item.messages) && item.messages.some(hasFragments)) return "deepseek";
  }
  return "generic";
}

function parseConversationItem(
  item: unknown,
  expectedPlatform: ChatPlatform | undefined,
  fileName: string,
): DeepSeekConversation | null {
  if (isRecord(item) && typeof item.sessionId === "string" && Array.isArray(item.messages)) {
    return normalizeStoredConversation(item);
  }
  // 不同平台的官方导出结构差异较大，由适配器按结构识别。
  return parseUniversalItem(item, expectedPlatform, fileName);
}

interface ParsedConversationList {
  conversations: DeepSeekConversation[];
  skipped: number;
}

async function parseConversationListAsync(
  list: unknown[],
  expectedPlatform: ChatPlatform | undefined,
  fileName: string,
  onProgress: ImportProgress | undefined,
  adapterLabel: string,
): Promise<ParsedConversationList> {
  // 同 sessionId 时后出现的覆盖先出现的（Q10）。
  const bySession = new Map<string, DeepSeekConversation>();
  let skipped = 0;
  const total = list.length;

  for (const [index, item] of list.entries()) {
    const parsed = parseConversationItem(item, expectedPlatform, fileName);
    if (parsed) bySession.set(parsed.sessionId, parsed);
    else skipped += 1;

    if ((index + 1) % IMPORT_CHUNK_SIZE === 0 || index === total - 1) {
      onProgress?.(`正在解析 ${adapterLabel} 对话 (${index + 1}/${total})…`);
      if (index < total - 1) await yieldToMainThread();
    }
  }

  return { conversations: Array.from(bySession.values()), skipped };
}

function parseConversationListSync(
  list: unknown[],
  expectedPlatform: ChatPlatform | undefined,
  fileName: string,
): ParsedConversationList {
  const bySession = new Map<string, DeepSeekConversation>();
  let skipped = 0;
  for (const item of list) {
    const parsed = parseConversationItem(item, expectedPlatform, fileName);
    if (parsed) bySession.set(parsed.sessionId, parsed);
    else skipped += 1;
  }
  return { conversations: Array.from(bySession.values()), skipped };
}

async function categorizeConversationsAsync(
  conversations: DeepSeekConversation[],
  onProgress: ImportProgress | undefined,
): Promise<DeepSeekConversation[]> {
  const categorized: DeepSeekConversation[] = [];
  const total = conversations.length;
  for (const [index, conversation] of conversations.entries()) {
    // 官方导出没有分类；本工具导出的 data.json 会保留分类。两种都补齐。
    categorized.push({
      ...conversation,
      category: conversation.category?.trim() || classifyConversation(conversation).category,
    });
    if ((index + 1) % IMPORT_CHUNK_SIZE === 0 || index === total - 1) {
      onProgress?.(`正在整理分类 (${index + 1}/${total})…`);
      if (index < total - 1) await yieldToMainThread();
    }
  }
  return categorized;
}

function buildSource(
  conversations: DeepSeekConversation[],
  skipped: number,
  raw: unknown,
  fileName: string,
  sourceSize?: number,
  contentHash?: string,
): WebSource {
  if (conversations.length === 0) {
    throw new Error(
      "没有解析出任何对话。请确认文件是平台官方导出的 JSON，或本工具导出的 ZIP；若平台结构更新，请反馈首条对话结构。",
    );
  }

  const categorized = [...conversations].sort(
    (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.title.localeCompare(b.title, "zh-CN"),
  );
  const provenance = parseProvenance(raw);
  const platforms = Array.from(
    new Set(categorized.map((conversation) => conversation.platform ?? "deepseek")),
  );

  return {
    id: createSourceId(),
    fileName,
    importedAt: Date.now(),
    sourceSize,
    skipped,
    contentHash,
    ...(platforms.length === 1 ? { platform: platforms[0] } : {}),
    ...(provenance.length ? { provenance } : {}),
    conversations: categorized,
  };
}

async function parseNormalizedOrOfficial(
  raw: unknown,
  fileName: string,
  sourceSize?: number,
  contentHash?: string,
  expectedPlatform?: ChatPlatform,
  onProgress?: ImportProgress,
): Promise<WebSource> {
  if (!isRecord(raw) && !Array.isArray(raw)) {
    throw new Error("文件内容不是有效的 JSON 对象或数组。");
  }

  const list = unwrapConversationList(raw);
  if (!list) {
    throw new Error("没有找到对话数组；导入支持 DeepSeek / ChatGPT / Claude 官方导出文件。");
  }

  const adapter = sniffJsonAdapter(raw);
  onProgress?.(`已识别 ${ADAPTER_LABELS[adapter]} 导出，共 ${list.length} 条对话…`);
  const parsed = await parseConversationListAsync(
    list,
    expectedPlatform,
    fileName,
    onProgress,
    ADAPTER_LABELS[adapter],
  );
  const categorized = await categorizeConversationsAsync(parsed.conversations, onProgress);
  return buildSource(categorized, parsed.skipped, raw, fileName, sourceSize, contentHash);
}

/** 直接对已读入内存的字节做 SHA-256，避免同一文件被读两遍。 */
async function hashBytes(buffer: ArrayBuffer): Promise<string | undefined> {
  try {
    if (!crypto?.subtle) return undefined;
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return undefined;
  }
}

/** UTF-8 优先；解出替换字符（GBK 导出）时再按 GBK 解一次。 */
function decodeJsonBytes(bytes: ArrayBuffer | ArrayBufferView): {
  text: string;
  fallbackText?: string;
} {
  const text = new TextDecoder("utf-8").decode(bytes);
  if (!text.includes("\uFFFD")) return { text };
  try {
    return { text, fallbackText: new TextDecoder("gbk").decode(bytes) };
  } catch {
    return { text };
  }
}

async function parseImportedJson(text: string, fallbackText?: string): Promise<unknown> {
  // GBK 字节按 UTF-8 解码会变成 U+FFFD（合法字符，JSON 往往仍能 parse 成功），
  // 所以不能「先试 UTF-8、失败再回退」，必须优先用检测到替换字符时解出的 GBK 文本。
  const candidates =
    fallbackText && fallbackText !== text ? [fallbackText, text] : [text];
  let firstError: unknown;
  for (const candidate of candidates) {
    try {
      return await parseJsonOffMainThread(candidate);
    } catch (error) {
      if (firstError === undefined) firstError = error;
    }
  }
  throw firstError ?? new Error("JSON 解析失败");
}

async function importJsonFile(
  file: File,
  onProgress: ImportProgress,
  contentHash?: string,
  expectedPlatform?: ChatPlatform,
  buffer?: ArrayBuffer,
): Promise<WebSource> {
  onProgress(`正在读取 ${file.name}…`);
  const bytes = buffer ?? (await file.arrayBuffer().catch(() => undefined));
  const decoded: { text: string; fallbackText?: string } = bytes
    ? decodeJsonBytes(bytes)
    : { text: await file.text() };
  onProgress("正在识别平台并解析 JSON…");
  if (bytes && bytes.byteLength > OFF_MAIN_THREAD_THRESHOLD) onProgress("正在解析大文件…");
  let raw: unknown;
  try {
    raw = await parseImportedJson(decoded.text, decoded.fallbackText);
  } catch {
    throw new Error("JSON 解析失败；文件可能不完整或不是平台官方导出。");
  }
  return parseNormalizedOrOfficial(
    raw,
    file.name,
    file.size,
    contentHash,
    expectedPlatform,
    onProgress,
  );
}

/* ------------------------------------------------------------------ */
/* ZIP 适配器：新版 DeepSeek 官方导出 / 本工具备份                     */
/* ------------------------------------------------------------------ */

const DEEPSEEK_ZIP_INDEX = "chat_session_index.json";

function listZipEntries(zip: JSZip, predicate: (path: string) => boolean): JSZip.JSZipObject[] {
  const entries: JSZip.JSZipObject[] = [];
  zip.forEach((path, entry) => {
    if (!entry.dir && predicate(path)) entries.push(entry);
  });
  return entries;
}

function zipBaseName(path: string): string {
  return path.split("/").pop()?.replace(/\.json$/i, "") ?? path;
}

function looksLikeZip(buffer?: ArrayBuffer): boolean {
  if (!buffer || buffer.byteLength < 4) return false;
  const header = new Uint8Array(buffer, 0, 4);
  return header[0] === 0x50 && header[1] === 0x4b && (header[2] === 0x03 || header[2] === 0x05 || header[2] === 0x07);
}

interface DeepSeekIndexMeta {
  title?: string;
  createdAt?: number;
  updatedAt?: number;
}

/** 读取新版导出包的 chat_session_index.json，拿到标题与时间兜底值。 */
async function readDeepSeekIndex(
  indexEntry: JSZip.JSZipObject,
): Promise<Map<string, DeepSeekIndexMeta>> {
  const bytes = await indexEntry.async("uint8array");
  const decoded = decodeJsonBytes(bytes);
  const raw = await parseImportedJson(decoded.text, decoded.fallbackText);
  const list = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.sessions)
      ? raw.sessions
      : isRecord(raw) && Array.isArray(raw.chat_sessions)
        ? raw.chat_sessions
        : [];

  const meta = new Map<string, DeepSeekIndexMeta>();
  for (const item of list) {
    if (!isRecord(item)) continue;
    const id = asString(item.id) || asString(item.session_id);
    if (!id) continue;
    meta.set(id, {
      title: asString(item.title).trim() || undefined,
      createdAt: asTimestamp(item.inserted_at ?? item.created_at),
      updatedAt: asTimestamp(item.updated_at ?? item.update_time),
    });
  }
  return meta;
}

/**
 * 新版 DeepSeek 官方导出：chat_session_index.json + chat_sessions/<uuid>.json。
 *
 * 性能红线：
 * - 只用 forEach 遍历目录，不解压附件（`*_files/` 目录直接跳过）；
 * - 逐个会话解压、解析，解压完的对象离开作用域后交给 GC；
 * - 每 20 个会话 await 一次，刷新进度并让出主线程。
 */
async function importDeepSeekZip(
  zip: JSZip,
  indexEntry: JSZip.JSZipObject,
  file: File,
  onProgress: ImportProgress,
  options: ImportDatasetOptions = {},
  contentHash?: string,
): Promise<WebSource> {
  onProgress("正在读取对话索引…");
  const indexMeta = await readDeepSeekIndex(indexEntry);

  // 附件目录（chat_sessions/<id>_files/）里的 JSON 是附件元数据，不属于会话。
  const jsonEntries = listZipEntries(
    zip,
    (path) =>
      path.toLowerCase().endsWith(".json") &&
      path !== indexEntry.name &&
      !path.includes("_files/"),
  );
  const sessionEntries = jsonEntries.filter((entry) => entry.name.includes("chat_sessions/"));
  const entries = sessionEntries.length > 0 ? sessionEntries : jsonEntries;

  const bySession = new Map<string, DeepSeekConversation>();
  let skipped = 0;
  const total = entries.length;
  const onAttachment = options.onAttachment;
  const byBase = onAttachment ? buildZipEntryIndex(zip) : undefined;
  let imageCount = 0;
  const trackAttachment = onAttachment
    ? async (attachment: ImportedAttachment): Promise<void> => {
        await onAttachment(attachment);
        imageCount += 1;
        if (imageCount % 10 === 0) onProgress(`正在提取图片 (${imageCount})…`);
      }
    : undefined;
  onProgress(`正在解压 (0/${total})…`);

  for (const [index, entry] of entries.entries()) {
    const fallbackId = zipBaseName(entry.name);
    try {
      const bytes = await entry.async("uint8array");
      const decoded = decodeJsonBytes(bytes);
      const raw = await parseImportedJson(decoded.text, decoded.fallbackText);
      const conversation = normalizeHistoryRecord(raw, fallbackId) ?? parseMappingConversation(raw, fallbackId);
      if (!conversation) {
        skipped += 1;
      } else {
        const meta = indexMeta.get(conversation.sessionId) ?? indexMeta.get(fallbackId);
        const enriched: DeepSeekConversation = { ...conversation, platform: "deepseek" };
        // 索引里的标题就是列表里显示的名字，优先于会话文件里的兜底标题。
        if (meta?.title) enriched.title = meta.title;
        if (!enriched.createdAt && meta?.createdAt) enriched.createdAt = meta.createdAt;
        if (!enriched.updatedAt && meta?.updatedAt) enriched.updatedAt = meta.updatedAt;
        // Q10：同 sessionId 直接用新数据覆盖旧数据。
        bySession.set(enriched.sessionId, enriched);
        // 图片原图写入本地附件库；没有回调时保持纯元数据导入。
        if (trackAttachment && byBase) {
          await extractConversationImages(zip, enriched, trackAttachment, byBase);
        }
      }
    } catch {
      // Q10：单会话损坏跳过，不中断整包导入。
      skipped += 1;
    }

    if ((index + 1) % IMPORT_CHUNK_SIZE === 0 || index === total - 1) {
      onProgress(`正在解压 (${index + 1}/${total})…`);
      if (index < total - 1) await yieldToMainThread();
    }
  }

  const conversations = await categorizeConversationsAsync(Array.from(bySession.values()), onProgress);
  return buildSource(conversations, skipped, undefined, file.name, file.size, contentHash);
}

async function importZipFile(
  file: File,
  onProgress: ImportProgress,
  options: ImportDatasetOptions = {},
  contentHash?: string,
  buffer?: ArrayBuffer,
): Promise<WebSource> {
  onProgress(`正在读取 ${file.name}…`);
  // 直接复用已读入的字节，避免 0.4GB 文件被读两遍造成双份内存峰值。
  const JSZipLib = (await import("jszip")).default;
  const zip = await JSZipLib.loadAsync(buffer ?? file);
  onProgress("正在扫描 ZIP 目录…");

  const indexEntry =
    zip.file(DEEPSEEK_ZIP_INDEX) ??
    listZipEntries(zip, (path) => path.split("/").pop() === DEEPSEEK_ZIP_INDEX)[0] ??
    null;
  if (indexEntry) {
    return importDeepSeekZip(zip, indexEntry, file, onProgress, options, contentHash);
  }

  const dataEntry = zip.file("data.json") ?? zip.file("conversations.json");
  if (!dataEntry) {
    throw new Error(
      "这个 ZIP 里没有 chat_session_index.json、data.json 或 conversations.json，无法识别。请导入平台官方导出包，或使用新版工具重新导出 ZIP。",
    );
  }

  onProgress("正在解压 data.json…");
  // 按字节读：GBK 导出的 data.json 用 async("string") 会固定按 UTF-8 解码成乱码。
  const zipBytes = await dataEntry.async("uint8array");
  const decoded = decodeJsonBytes(zipBytes);
  onProgress("正在解析对话…");
  let raw: unknown;
  try {
    raw = await parseImportedJson(decoded.text, decoded.fallbackText);
  } catch {
    throw new Error("ZIP 内的 data.json 解析失败，文件可能已损坏。");
  }
  return parseNormalizedOrOfficial(
    raw,
    file.name,
    file.size,
    contentHash,
    options.platform,
    onProgress,
  );
}

/** 解析已经 JSON.parse 过的对象（手机端 Worker 解析后复用同一套平台识别）。 */
export function importDatasetValue(
  raw: unknown,
  fileName: string,
  sourceSize?: number,
  contentHash?: string,
  expectedPlatform?: ChatPlatform,
): WebSource {
  if (!isRecord(raw) && !Array.isArray(raw)) {
    throw new Error("文件内容不是有效的 JSON 对象或数组。");
  }
  const list = unwrapConversationList(raw);
  if (!list) {
    throw new Error("没有找到对话数组；导入支持 DeepSeek / ChatGPT / Claude 官方导出文件。");
  }
  const parsed = parseConversationListSync(list, expectedPlatform, fileName);
  const categorized = parsed.conversations.map((conversation) => ({
    ...conversation,
    category: conversation.category?.trim() || classifyConversation(conversation).category,
  }));
  return buildSource(categorized, parsed.skipped, raw, fileName, sourceSize, contentHash);
}

/** 根据文件头/扩展名选择解析器；支持 .json 与 .zip（官方导出包或本工具备份）。 */
export async function importDatasetFile(
  file: File,
  onProgress: ImportProgress = () => {},
  options: ImportDatasetOptions = {},
): Promise<WebSource> {
  // 只读一次文件：哈希与解析共用同一份字节，避免大文件被读两遍。
  const buffer = await file.arrayBuffer().catch(() => undefined);
  const contentHash = buffer ? await hashBytes(buffer) : undefined;
  const lower = file.name.toLowerCase();
  if (
    lower.endsWith(".zip") ||
    file.type === "application/zip" ||
    file.type === "application/x-zip-compressed" ||
    looksLikeZip(buffer)
  ) {
    return importZipFile(file, onProgress, options, contentHash, buffer);
  }
  if (lower.endsWith(".json") || file.type === "application/json" || file.type === "") {
    return importJsonFile(file, onProgress, contentHash, options.platform, buffer);
  }
  throw new Error("只支持 .json（平台官方导出）或 .zip（官方导出包 / 本工具备份）文件。");
}

/** 把带 provenance 的一次导入拆成多个来源，恢复“按来源浏览”。 */
export function expandImportedSource(source: WebSource): WebSource[] {
  if (!source.provenance?.length) return [source];
  const byId = new Map(source.conversations.map((conversation) => [conversation.sessionId, conversation]));
  const expanded: WebSource[] = [];
  const multi = source.provenance.length > 1;
  for (const [index, entry] of source.provenance.entries()) {
    const conversations = entry.conversationIds
      .map((id) => byId.get(id))
      .filter((conversation): conversation is DeepSeekConversation => Boolean(conversation));
    if (conversations.length === 0) continue;
    const platforms = Array.from(new Set(conversations.map((conversation) => conversation.platform ?? "deepseek")));
    expanded.push({
      id: createSourceId(),
      fileName: multi ? `${entry.fileName}（来源 ${index + 1}）` : entry.fileName,
      importedAt: entry.importedAt,
      sourceSize: entry.sourceSize,
      skipped: entry.skipped,
      ...(platforms.length === 1 ? { platform: platforms[0] as ChatPlatform } : {}),
      contentHash: source.contentHash ? `${source.contentHash}:${entry.id}` : undefined,
      conversations,
    });
  }
  return expanded.length ? expanded : [source];
}

/* ------------------------------------------------------------------ */
/* 多来源合并                                                          */
/* ------------------------------------------------------------------ */

function conversationScore(conversation: DeepSeekConversation): number {
  // 先比消息完整度；消息数相同再比更新时间。这样重新导出的短分支
  // 不会覆盖另一份来源里更完整的历史。
  return conversation.messages.length * 1e13 + (conversation.updatedAt ?? conversation.createdAt ?? 0);
}

function sameConversationSet(a: WebSource, b: WebSource): boolean {
  if (a.conversations.length !== b.conversations.length) return false;
  const ids = new Set(a.conversations.map((conversation) => conversation.sessionId));
  return b.conversations.every((conversation) => ids.has(conversation.sessionId));
}

/** 判断两个来源是否是同一份文件（内容哈希优先；旧缓存无哈希时回退到名称/大小/对话集合）。 */
export function isSameSource(a: WebSource, b: WebSource): boolean {
  if (a.contentHash && b.contentHash) return a.contentHash === b.contentHash;
  if (a.fileName !== b.fileName) return false;
  if (a.sourceSize !== b.sourceSize) return false;
  return sameConversationSet(a, b);
}

/**
 * 按 sessionId 合并来源：重复对话保留消息更多 / 更新的一份。
 * preferredSources 指定某个对话优先使用哪个来源的版本。
 * duplicates 统计被合并掉的重复对话数量。
 */
export function mergeSources(
  sources: WebSource[],
  preferredSources: Record<string, string> = {},
): { conversations: DeepSeekConversation[]; duplicates: number } {
  const merged = new Map<string, DeepSeekConversation>();
  const winnerSource = new Map<string, string>();
  const seenCounts = new Map<string, number>();
  let duplicates = 0;

  for (const source of sources) {
    for (const conversation of source.conversations) {
      const existing = merged.get(conversation.sessionId);
      if (!existing) {
        merged.set(conversation.sessionId, conversation);
        winnerSource.set(conversation.sessionId, source.id);
        seenCounts.set(conversation.sessionId, 1);
        continue;
      }
      duplicates += 1;
      const seen = (seenCounts.get(conversation.sessionId) ?? 1) + 1;
      seenCounts.set(conversation.sessionId, seen);
      const preferred = preferredSources[conversation.sessionId];
      const currentSource = winnerSource.get(conversation.sessionId);
      const preferNew = preferred === source.id;
      const preferExisting = Boolean(currentSource && preferred === currentSource);
      const better = conversationScore(conversation) > conversationScore(existing);
      if ((!preferExisting && preferNew) || (!preferred && better)) {
        // 保留已有手动分类；新版本没带分类时不要把旧分类冲掉。
        if (!conversation.category?.trim() && existing.category?.trim()) {
          merged.set(conversation.sessionId, { ...conversation, category: existing.category });
        } else {
          merged.set(conversation.sessionId, conversation);
        }
        winnerSource.set(conversation.sessionId, source.id);
      }
      // 同一个 sessionId 出现在多个来源里，也应在列表上显示“已合并”。
      // 计数必须按本次合并重新算，不能在已有 mergedFrom 上累加，
      // 否则刷新/重建数据集会把 ×2 变成 ×3、×4……
      const winner = merged.get(conversation.sessionId);
      if (winner) {
        winner.mergedFrom = seen;
        winner.mergeKind = "exact";
      }
    }
  }

  const deduped = dedupeConversations(Array.from(merged.values()));
  const conversations = deduped.conversations.sort(
    (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.title.localeCompare(b.title, "zh-CN"),
  );
  return {
    conversations,
    duplicates: duplicates + deduped.exactMerged + deduped.partialMerged,
  };
}

export interface MergeOptions {
  preferredSources?: Record<string, string>;
}

/** 从来源数组构建完整数据集。 */
export function makeDataset(sources: WebSource[], options: MergeOptions = {}): WebDataset {
  const { conversations, duplicates } = mergeSources(sources, options.preferredSources);
  return { sources, conversations, duplicates };
}

/** 追加来源；完全相同的文件不会重复加入。 */
export function appendSource(dataset: WebDataset, source: WebSource): WebDataset {
  if (dataset.sources.some((existing) => isSameSource(existing, source))) return dataset;
  return makeDataset([...dataset.sources, source]);
}

export function removeSource(dataset: WebDataset, sourceId: string): WebDataset {
  return makeDataset(dataset.sources.filter((source) => source.id !== sourceId));
}

/** 把旧版单数据集缓存迁移成一个来源。 */
export function sourceFromLegacy(value: {
  fileName: string;
  importedAt: number;
  sourceSize?: number;
  skipped?: number;
  conversations: DeepSeekConversation[];
}): WebSource {
  return {
    id: createSourceId(),
    fileName: value.fileName,
    importedAt: value.importedAt,
    sourceSize: value.sourceSize,
    skipped: value.skipped,
    conversations: value.conversations,
  };
}
