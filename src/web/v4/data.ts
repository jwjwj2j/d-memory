import type {
  AppSettings,
  PromptTemplate,
  UniversalConversation,
  UsageStats,
} from "./types";
import { emptyUsageStats } from "./types";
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

/** 恢复：清除 isDeleted / deletedAt。 */
export async function restoreConversation(id: string): Promise<void> {
  const db = await loadDatabase();
  const target = db.conversations.find((item) => item.id === id);
  if (!target) return;
  const { isDeleted: _removed, deletedAt: _removedAt, ...rest } = target;
  await putConversation(rest as UniversalConversation);
}

/** 物理删除（回收站里的「彻底删除」/「清空回收站」用）。 */
export async function purgeConversation(id: string): Promise<void> {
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
  if (!isTauriRuntime()) return readLocal<AppSettings | null>(CONFIG_FALLBACK, null);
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
