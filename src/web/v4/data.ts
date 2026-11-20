import type {
  AppSettings,
  PromptTemplate,
  UniversalConversation,
  UsageStats,
} from "./types";
import { emptyUsageStats } from "./types";
import { deleteAttachment, deleteAttachments, getAttachment, listAttachmentKeys } from "./db";
import { auditAttachments, type AttachmentAudit } from "./attachment-audit";
import { countStreamingMessages, markConversationInterrupted } from "./stream-recovery";
import { parseJsonOffMainThread } from "../off-main-thread";

export interface DatabaseFile {
  version: number;
  conversations: UniversalConversation[];
  templates: PromptTemplate[];
}

const DB_FALLBACK = "ai-memory-v4-database";
const CONFIG_FALLBACK = "ai-memory-v4-settings";
const USAGE_FALLBACK = "ai-memory-v4-usage";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function tauriInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

/** 落盘失败必须让调用方感知：不再吞异常，界面据此提示“保存失败”。 */
export class SaveFailedError extends Error {
  constructor(message = "保存失败，请检查数据目录权限或磁盘空间") {
    super(message);
    this.name = "SaveFailedError";
  }
}

function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocal(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw new SaveFailedError("保存失败：本地存储空间不足或不可写");
  }
}

/* 40MB 级 JSON 在 Worker 中解析，避免冻结主线程；实现见 ../off-main-thread。 */

function normalizeDatabase(value: Partial<DatabaseFile> | null | undefined): DatabaseFile {
  return {
    version: 4,
    conversations: Array.isArray(value?.conversations) ? value.conversations : [],
    templates: Array.isArray(value?.templates) ? value.templates : [],
  };
}

let cache: DatabaseFile | null = null;
export interface LegacyNativeSnapshot {
  conversations: UniversalConversation[];
  templates: PromptTemplate[];
  settings?: Partial<AppSettings>;
}

export function clearDataCache(): void {
  cache = null;
}

/** 读取旧 V4 data.json，仅用于一次性迁移到 database.json/config.json。 */
export async function loadLegacyNativeSnapshot(): Promise<LegacyNativeSnapshot | null> {
  if (!isTauriRuntime()) return null;
  const raw = await tauriInvoke<string | null>("read_data_file");
  if (!raw) return null;
  try {
    const value = await parseJsonOffMainThread<Partial<LegacyNativeSnapshot>>(raw);
    return {
      conversations: Array.isArray(value.conversations) ? value.conversations : [],
      templates: Array.isArray(value.templates) ? value.templates : [],
      ...(value.settings ? { settings: value.settings } : {}),
    };
  } catch {
    return null;
  }
}

export async function loadDatabase(): Promise<DatabaseFile> {
  if (cache) return cache;
  if (!isTauriRuntime()) {
    cache = normalizeDatabase(readLocal<Partial<DatabaseFile>>(DB_FALLBACK, { version: 4 }));
    return cache;
  }
  const raw = await tauriInvoke<string | null>("load_database");
  cache = raw ? normalizeDatabase(await parseJsonOffMainThread<Partial<DatabaseFile>>(raw)) : normalizeDatabase(null);
  return cache;
}

/**
 * 先落盘、成功后才更新内存缓存。失败时抛出 SaveFailedError，
 * 保证界面不会出现「显示已保存、其实没写进磁盘」的假象。
 */
async function commitConversations(
  nextConversations: UniversalConversation[],
  command: "save_conversation" | "save_conversations",
  single?: UniversalConversation,
): Promise<void> {
  const db = await loadDatabase();
  if (isTauriRuntime()) {
    if (command === "save_conversation" && single) {
      await tauriInvoke("save_conversation", { conversation: single });
    } else {
      await tauriInvoke("save_conversations", { conversations: nextConversations });
    }
    cache = { ...db, conversations: nextConversations };
    return;
  }
  const next: DatabaseFile = { ...db, conversations: nextConversations };
  writeLocal(DB_FALLBACK, next);
  cache = next;
}

export async function listConversations(): Promise<UniversalConversation[]> {
  const db = await loadDatabase();
  return db.conversations
    .filter((item) => !item.isDeleted)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** 回收站：只返回 isDeleted=true 的对话，按删除时间倒序。 */
export async function listDeletedConversations(): Promise<UniversalConversation[]> {
  const db = await loadDatabase();
  return db.conversations
    .filter((item) => item.isDeleted)
    .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
}

/** 收集对话里所有图片附件的本地 key，彻底删除时一并清理。 */
export function collectAttachmentKeys(conversation: UniversalConversation): string[] {
  const keys = new Set<string>();
  for (const message of conversation.messages) {
    for (const attachment of message.attachments ?? []) {
      if (attachment.key) keys.add(attachment.key);
    }
  }
  return [...keys];
}

/** 对话内已写入本地附件库的图片总字节数（同一个 key 只计一次，不读 Blob）。 */
export function conversationAttachmentBytes(conversation: UniversalConversation): number {
  const seen = new Map<string, number>();
  for (const message of conversation.messages) {
    for (const attachment of message.attachments ?? []) {
      if (!attachment.key || seen.has(attachment.key)) continue;
      seen.set(attachment.key, typeof attachment.size === "number" ? attachment.size : 0);
    }
  }
  let total = 0;
  for (const size of seen.values()) total += size;
  return total;
}

/** 人类可读的字节数，用于回收站「含 X MB 图片」。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** 附件库里已经没有任何对话引用的图片 key（重复导入/删除后残留的旧图）。 */
export async function listUnreferencedAttachmentKeys(): Promise<string[]> {
  const db = await loadDatabase();
  const referenced = new Set<string>();
  for (const conversation of db.conversations) {
    for (const key of collectAttachmentKeys(conversation)) referenced.add(key);
  }
  const stored = await listAttachmentKeys();
  return stored.filter((key) => !referenced.has(key));
}

export type AttachmentKind = "image" | "document";

export interface AttachmentInventoryItem {
  key: string;
  name: string;
  size: number;
  mime: string;
  kind: AttachmentKind;
}

export interface AttachmentInventory {
  count: number;
  totalBytes: number;
  images: number;
  documents: number;
  items: AttachmentInventoryItem[];
}

/** 按 MIME 与扩展名判定图片/文档；旧记录缺 MIME 时靠扩展名。 */
export function attachmentKind(name: string, mime: string): AttachmentKind {
  if (mime.toLowerCase().startsWith("image/")) return "image";
  const ext = (name.split(".").pop() ?? "").toLowerCase();
  return ["png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "heic", "avif", "svg"].includes(ext)
    ? "image"
    : "document";
}

/** 「3 张图片 / 1 个文档，共 12.4 MB」；空清单给出可读的零值。 */
export function inventorySummaryText(inventory: AttachmentInventory): string {
  if (inventory.count === 0) return "没有未引用的附件";
  const parts: string[] = [];
  if (inventory.images > 0) parts.push(`${inventory.images} 张图片`);
  if (inventory.documents > 0) parts.push(`${inventory.documents} 个文档`);
  return `${parts.join(" / ")}，共 ${formatBytes(inventory.totalBytes)}`;
}

/** 可复制的清单：一行一个附件，带原始字节数，便于用户核对后再删。 */
export function inventoryListText(inventory: AttachmentInventory): string {
  if (inventory.items.length === 0) return "";
  return inventory.items
    .map((item) => `${item.kind === "image" ? "图片" : "文档"}	${item.name}	${formatBytes(item.size)}	${item.size} B	${item.key}`)
    .join("\n");
}

/** 盘点未引用附件：先读元数据算字节，不碰被引用的附件。 */
export async function inspectUnreferencedAttachments(): Promise<AttachmentInventory> {
  const keys = await listUnreferencedAttachmentKeys();
  const items: AttachmentInventoryItem[] = [];
  for (const key of keys) {
    const stored = await getAttachment(key);
    if (!stored) continue;
    const size = Number.isFinite(stored.size) ? Math.max(0, stored.size) : 0;
    items.push({
      key,
      name: stored.name || key,
      size,
      mime: stored.mime ?? "",
      kind: attachmentKind(stored.name ?? "", stored.mime ?? ""),
    });
  }
  const totalBytes = items.reduce((sum, item) => sum + item.size, 0);
  return {
    count: items.length,
    totalBytes,
    images: items.filter((item) => item.kind === "image").length,
    documents: items.filter((item) => item.kind === "document").length,
    items,
  };
}

/** 只读扫描附件库与对话引用，不删除任何记录。 */
export async function inspectAttachmentHealth(): Promise<AttachmentAudit> {
  const [db, storedKeys] = await Promise.all([loadDatabase(), listAttachmentKeys()]);
  return auditAttachments(db.conversations, storedKeys);
}

/** 冷启动：把上次进程死亡时仍在 streaming 的回答标成 interrupted，保留已写正文。 */
export async function markInterruptedStreams(): Promise<number> {
  const db = await loadDatabase();
  const changed: UniversalConversation[] = [];
  let interrupted = 0;
  for (const conversation of db.conversations) {
    interrupted += countStreamingMessages(conversation);
    if (markConversationInterrupted(conversation)) changed.push(conversation);
  }
  for (const conversation of changed) await putConversation(conversation);
  return interrupted;
}

/** 清理未引用图片，返回清理数量。 */
export async function purgeUnreferencedAttachments(): Promise<number> {
  const keys = await listUnreferencedAttachmentKeys();
  if (keys.length === 0) return 0;
  await deleteAttachments(keys);
  return keys.length;
}

/** 软删除：标记 isDeleted=true 和 deletedAt，不物理抹除。 */
export async function softDeleteConversation(id: string): Promise<void> {
  const db = await loadDatabase();
  const target = db.conversations.find((item) => item.id === id);
  if (!target) return;
  const updated: UniversalConversation = {
    ...target,
    isDeleted: true,
    deletedAt: Date.now(),
  };
  await putConversation(updated);
}

/** 恢复：清除 isDeleted / deletedAt；对话已被彻底删除时返回 false。 */
export async function restoreConversation(id: string): Promise<boolean> {
  const db = await loadDatabase();
  const target = db.conversations.find((item) => item.id === id);
  if (!target) return false;
  const { isDeleted: _removed, deletedAt: _removedAt, ...rest } = target;
  await putConversation(rest as UniversalConversation);
  return true;
}

/** 物理删除（回收站里的「彻底删除」/「清空回收站」用）。 */
export async function purgeConversation(id: string): Promise<void> {
  const db = await loadDatabase();
  const target = db.conversations.find((item) => item.id === id);
  const attachmentKeys = target ? collectAttachmentKeys(target) : [];
  const next = db.conversations.filter((item) => item.id !== id);
  if (isTauriRuntime()) {
    await tauriInvoke("delete_conversation", { id });
    cache = { ...db, conversations: next };
  } else {
    const nextDb: DatabaseFile = { ...db, conversations: next };
    writeLocal(DB_FALLBACK, nextDb);
    cache = nextDb;
  }
  // 回收站清空后图片 Blob 不应继续占空间；失败不影响对话本身的删除。
  for (const key of attachmentKeys) {
    try {
      await deleteAttachment(key);
    } catch {
      // 附件可能已不存在，忽略。
    }
  }
}

/**
 * 启动时自动清理：删除超过 olderThanMs（默认 3 天）的软删除对话。
 * 返回被清理的数量。
 */
export async function purgeExpiredDeleted(olderThanMs: number = 3 * 24 * 60 * 60 * 1000): Promise<number> {
  const db = await loadDatabase();
  const now = Date.now();
  const expired = db.conversations.filter(
    (item) => item.isDeleted && (item.deletedAt ?? 0) > 0 && now - (item.deletedAt ?? 0) > olderThanMs,
  );
  if (expired.length === 0) return 0;
  for (const item of expired) {
    await purgeConversation(item.id);
  }
  return expired.length;
}

export async function putConversation(conversation: UniversalConversation): Promise<void> {
  const db = await loadDatabase();
  const next = db.conversations.slice();
  const index = next.findIndex((item) => item.id === conversation.id);
  if (index >= 0) next[index] = conversation;
  else next.push(conversation);
  await commitConversations(next, "save_conversation", conversation);
}

export async function putConversations(items: UniversalConversation[]): Promise<void> {
  if (items.length === 0) return;
  const db = await loadDatabase();
  const byId = new Map(db.conversations.map((item) => [item.id, item]));
  for (const item of items) byId.set(item.id, item);
  await commitConversations([...byId.values()], "save_conversations");
}

export async function deleteConversation(id: string): Promise<void> {
  const db = await loadDatabase();
  const next = db.conversations.filter((item) => item.id !== id);
  if (isTauriRuntime()) {
    await tauriInvoke("delete_conversation", { id });
    cache = { ...db, conversations: next };
    return;
  }
  const nextDb: DatabaseFile = { ...db, conversations: next };
  writeLocal(DB_FALLBACK, nextDb);
  cache = nextDb;
}

export async function listPromptTemplates(): Promise<PromptTemplate[]> {
  const db = await loadDatabase();
  return [...db.templates].sort((a, b) => b.createdAt - a.createdAt);
}

async function persistTemplates(nextTemplates: PromptTemplate[]): Promise<void> {
  const db = await loadDatabase();
  if (isTauriRuntime()) {
    await tauriInvoke("save_templates", { templates: nextTemplates });
    cache = { ...db, templates: nextTemplates };
    return;
  }
  const next: DatabaseFile = { ...db, templates: nextTemplates };
  writeLocal(DB_FALLBACK, next);
  cache = next;
}

export async function putPromptTemplate(template: PromptTemplate): Promise<void> {
  const db = await loadDatabase();
  const next = db.templates.slice();
  const index = next.findIndex((item) => item.id === template.id);
  if (index >= 0) next[index] = template;
  else next.push(template);
  await persistTemplates(next);
}

export async function deletePromptTemplate(id: string): Promise<void> {
  const db = await loadDatabase();
  await persistTemplates(db.templates.filter((item) => item.id !== id));
}

/* ------------------------------- 设置 ------------------------------- */

export async function loadNativeSettings(): Promise<AppSettings | null> {
  // Web 端设置已由 main.ts 从脱敏镜像 + 加密 Key 仓合并得到；
  // 这里再读同一个 localStorage 键会用空 Key 覆盖内存里的完整配置。
  if (!isTauriRuntime()) return null;
  const raw = await tauriInvoke<string | null>("load_config");
  if (!raw) return null;
  return JSON.parse(raw) as AppSettings;
}

export async function saveNativeSettings(settings: AppSettings): Promise<void> {
  if (isTauriRuntime()) {
    await tauriInvoke("save_config", { content: JSON.stringify(settings) });
  } else {
    writeLocal(CONFIG_FALLBACK, settings);
  }
}

/* ------------------------------- 统计 ------------------------------- */

export async function loadUsageStats(): Promise<UsageStats> {
  if (!isTauriRuntime()) return { ...emptyUsageStats(), ...readLocal<Partial<UsageStats>>(USAGE_FALLBACK, {}) };
  const raw = await tauriInvoke<string | null>("load_usage_stats");
  if (!raw) return emptyUsageStats();
  return { ...emptyUsageStats(), ...(JSON.parse(raw) as Partial<UsageStats>) };
}

export async function saveUsageStats(stats: UsageStats): Promise<void> {
  if (isTauriRuntime()) await tauriInvoke("save_usage_stats", { content: JSON.stringify(stats) });
  else writeLocal(USAGE_FALLBACK, stats);
}


export async function removeLegacyNativeSnapshot(): Promise<void> {
  if (!isTauriRuntime()) return;
  await tauriInvoke("remove_legacy_data_file");
}
