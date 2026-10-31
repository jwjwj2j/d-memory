import JSZip from "jszip";
import type {
  ChatPlatform,
  DeepSeekConversation,
  DeepSeekMessage,
  MessageRole,
} from "../types";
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

type JsonRecord = Record<string, unknown>;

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

function parseNormalizedOrOfficial(
  raw: unknown,
  fileName: string,
  sourceSize?: number,
  contentHash?: string,
  expectedPlatform?: ChatPlatform,
): WebSource {
  if (!isRecord(raw) && !Array.isArray(raw)) {
    throw new Error("文件内容不是有效的 JSON 对象或数组。");
  }

  const list = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.conversations)
      ? raw.conversations
      : isRecord(raw) && Array.isArray(raw.data)
        ? raw.data
        : isRecord(raw) && Array.isArray(raw.chats)
          ? raw.chats
          : null;
  if (!list) {
    throw new Error("没有找到对话数组；支持 DeepSeek / ChatGPT / Claude / Kimi / 豆包 / 通义千问导出文件。");
  }

  const conversations: DeepSeekConversation[] = [];
  let skipped = 0;

  for (const item of list) {
    if (isRecord(item) && typeof item.sessionId === "string" && Array.isArray(item.messages)) {
      const normalized = normalizeStoredConversation(item);
      if (normalized) conversations.push(normalized);
      else skipped += 1;
      continue;
    }

    // 不同平台的官方导出结构差异较大，由适配器按结构识别。
    const parsed = parseUniversalItem(item, expectedPlatform, fileName);
    if (parsed) conversations.push(parsed);
    else skipped += 1;
  }

  if (conversations.length === 0) {
    throw new Error(
      "没有解析出任何对话。请确认文件是平台官方导出的 JSON，或本工具导出的 ZIP；若平台结构更新，请反馈首条对话结构。",
    );
  }

  // 官方导出没有分类；本工具导出的 data.json 会保留分类。两种都补齐。
  const categorized = conversations.map((conversation) => ({
    ...conversation,
    category: conversation.category?.trim() || classifyConversation(conversation).category,
  }));

  categorized.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.title.localeCompare(b.title, "zh-CN"));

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
  if (bytes && bytes.byteLength > OFF_MAIN_THREAD_THRESHOLD) onProgress("正在解析 40MB 级文件…");
  let raw: unknown;
  try {
    raw = await parseImportedJson(decoded.text, decoded.fallbackText);
  } catch {
    throw new Error("JSON 解析失败；文件可能不完整或不是平台官方导出。");
  }
  onProgress("正在整理对话与消息…");
  return parseNormalizedOrOfficial(raw, file.name, file.size, contentHash, expectedPlatform);
}

async function importZipFile(
  file: File,
  onProgress: ImportProgress,
  contentHash?: string,
  expectedPlatform?: ChatPlatform,
): Promise<WebSource> {
  onProgress(`正在读取 ${file.name}…`);
  const zip = await JSZip.loadAsync(file);
  const dataEntry = zip.file("data.json") ?? zip.file("conversations.json");
  if (!dataEntry) {
    throw new Error(
      "这个 ZIP 里没有 data.json 或 conversations.json，无法全文搜索。请直接导入平台官方 JSON，或使用新版工具重新导出 ZIP。",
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
  return parseNormalizedOrOfficial(raw, file.name, file.size, contentHash, expectedPlatform);
}

/** 解析已经 JSON.parse 过的对象（手机端 Worker 解析后复用同一套平台识别）。 */
export function importDatasetValue(
  raw: unknown,
  fileName: string,
  sourceSize?: number,
  contentHash?: string,
  expectedPlatform?: ChatPlatform,
): WebSource {
  return parseNormalizedOrOfficial(raw, fileName, sourceSize, contentHash, expectedPlatform);
}

/** 根据扩展名/文件头选择解析器；支持 .json 与 .zip。 */
export async function importDatasetFile(
  file: File,
  onProgress: ImportProgress = () => {},
  options: { platform?: ChatPlatform } = {},
): Promise<WebSource> {
  // 只读一次文件：哈希与解析共用同一份字节，避免 40MB 文件被读两遍。
  const buffer = await file.arrayBuffer().catch(() => undefined);
  const contentHash = buffer ? await hashBytes(buffer) : undefined;
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".zip") || file.type === "application/zip" || file.type === "application/x-zip-compressed") {
    return importZipFile(file, onProgress, contentHash, options.platform);
  }
  if (lower.endsWith(".json") || file.type === "application/json" || file.type === "") {
    return importJsonFile(file, onProgress, contentHash, options.platform, buffer);
  }
  throw new Error("只支持 .json（平台官方导出）或 .zip（本工具导出）文件。");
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
