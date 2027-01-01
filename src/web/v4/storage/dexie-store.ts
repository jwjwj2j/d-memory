import Dexie, { type Table } from "dexie";
import type { PromptTemplate, UniversalConversation } from "../types";
import {
  localFullTextSearch,
  SaveFailedError,
  sortSummariesDesc,
  toConversationSummary,
  type ConversationSummaryRow,
  type DatabaseFile,
  type FullTextSearchHit,
  type ListSummariesOptions,
  type StorageRepository,
} from "./repository";

export const DEFAULT_DEXIE_DB_NAME = "ai-memory-v5-dexie";
export const LEGACY_LOCALSTORAGE_KEY = "ai-memory-v4-database";
export const LEGACY_IDB_NAME = "ai-memory-v4";
export const MIGRATION_META_KEY = "v4_migration_done";

const LEGACY_CONVERSATIONS_STORE = "conversations";
const LEGACY_TEMPLATES_STORE = "prompt_templates";
const BULK_CHUNK_SIZE = 300;

export interface DexieMetaRecord {
  key: string;
  value: unknown;
  migratedAt?: number;
  migratedConversations?: number;
  migratedTemplates?: number;
}

class AiMemoryDexieDatabase extends Dexie {
  conversations!: Table<UniversalConversation, string>;
  templates!: Table<PromptTemplate, string>;
  meta!: Table<DexieMetaRecord, string>;

  constructor(name: string) {
    super(name);
    // 仅对字符串/数值字段建索引（不索引 boolean），保证 Safari / file:// / fake-indexeddb 全兼容。
    this.version(1).stores({
      conversations: "&id, updatedAt, createdAt, source, platform, category",
      templates: "&id, createdAt",
      meta: "&key",
    });
  }
}

export interface DexieStorageOptions {
  dbName?: string;
  legacyLocalStorageKey?: string;
  legacyIdbName?: string;
}

function toSaveError(action: string, error: unknown): SaveFailedError {
  if (error instanceof SaveFailedError) return error;
  const detail = error instanceof Error ? error.message : String(error ?? "");
  return new SaveFailedError(detail ? `${action}：${detail}` : action);
}

function readLegacyLocalStorage(key: string): {
  conversations: UniversalConversation[];
  templates: PromptTemplate[];
} {
  if (typeof localStorage === "undefined") {
    return { conversations: [], templates: [] };
  }
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { conversations: [], templates: [] };
    const parsed = JSON.parse(raw) as Partial<DatabaseFile> | null;
    if (!parsed || typeof parsed !== "object") {
      return { conversations: [], templates: [] };
    }
    const conversations = Array.isArray(parsed.conversations)
      ? parsed.conversations.filter((item): item is UniversalConversation => Boolean(item && typeof item.id === "string"))
      : [];
    const templates = Array.isArray(parsed.templates)
      ? parsed.templates.filter((item): item is PromptTemplate => Boolean(item && typeof item.id === "string"))
      : [];
    return { conversations, templates };
  } catch {
    return { conversations: [], templates: [] };
  }
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

async function legacyIdbExists(dbName: string): Promise<boolean | null> {
  if (typeof indexedDB === "undefined") return false;
  if (typeof indexedDB.databases !== "function") return null;
  try {
    const list = await indexedDB.databases();
    return list.some((info) => info.name === dbName);
  } catch {
    return null;
  }
}

async function readLegacyIndexedDb(dbName: string): Promise<{
  conversations: UniversalConversation[];
  templates: PromptTemplate[];
}> {
  if (typeof indexedDB === "undefined") {
    return { conversations: [], templates: [] };
  }
  const exists = await legacyIdbExists(dbName);
  if (exists === false) {
    return { conversations: [], templates: [] };
  }

  return new Promise((resolve) => {
    let abortedNewDb = false;
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(dbName);
    } catch {
      resolve({ conversations: [], templates: [] });
      return;
    }

    request.onupgradeneeded = (event) => {
      // 旧库不存在时立即中止，绝不创建空壳 ai-memory-v4 影响 db.ts 附件库初始化。
      if (event.oldVersion === 0) {
        abortedNewDb = true;
        try {
          request.transaction?.abort();
        } catch {
          // 忽略中止异常
        }
      }
    };

    request.onerror = () => {
      resolve({ conversations: [], templates: [] });
    };

    request.onblocked = () => {
      resolve({ conversations: [], templates: [] });
    };

    request.onsuccess = async () => {
      const db = request.result;
      if (abortedNewDb) {
        db.close();
        resolve({ conversations: [], templates: [] });
        return;
      }
      try {
        const hasConversations = db.objectStoreNames.contains(LEGACY_CONVERSATIONS_STORE);
        const hasTemplates = db.objectStoreNames.contains(LEGACY_TEMPLATES_STORE);
        if (!hasConversations && !hasTemplates) {
          resolve({ conversations: [], templates: [] });
          return;
        }
        const storeNames: string[] = [];
        if (hasConversations) storeNames.push(LEGACY_CONVERSATIONS_STORE);
        if (hasTemplates) storeNames.push(LEGACY_TEMPLATES_STORE);

        const tx = db.transaction(storeNames, "readonly");
        const conversationsPromise = hasConversations
          ? idbRequest(tx.objectStore(LEGACY_CONVERSATIONS_STORE).getAll() as IDBRequest<UniversalConversation[]>)
          : Promise.resolve<UniversalConversation[]>([]);
        const templatesPromise = hasTemplates
          ? idbRequest(tx.objectStore(LEGACY_TEMPLATES_STORE).getAll() as IDBRequest<PromptTemplate[]>)
          : Promise.resolve<PromptTemplate[]>([]);

        const [rawConversations, rawTemplates] = await Promise.all([conversationsPromise, templatesPromise]);
        const conversations = Array.isArray(rawConversations)
          ? rawConversations.filter((item): item is UniversalConversation => Boolean(item && typeof item.id === "string"))
          : [];
        const templates = Array.isArray(rawTemplates)
          ? rawTemplates.filter((item): item is PromptTemplate => Boolean(item && typeof item.id === "string"))
          : [];
        resolve({ conversations, templates });
      } catch {
        resolve({ conversations: [], templates: [] });
      } finally {
        db.close();
      }
    };
  });
}

function mergeByUpdatedAt(
  sources: UniversalConversation[][],
): UniversalConversation[] {
  const byId = new Map<string, UniversalConversation>();
  for (const list of sources) {
    for (const item of list) {
      if (!item || typeof item.id !== "string") continue;
      const existing = byId.get(item.id);
      if (!existing || (item.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
        byId.set(item.id, item);
      }
    }
  }
  return [...byId.values()];
}

function mergeTemplates(sources: PromptTemplate[][]): PromptTemplate[] {
  const byId = new Map<string, PromptTemplate>();
  for (const list of sources) {
    for (const item of list) {
      if (!item || typeof item.id !== "string") continue;
      const existing = byId.get(item.id);
      if (!existing || (item.createdAt ?? 0) >= (existing.createdAt ?? 0)) {
        byId.set(item.id, item);
      }
    }
  }
  return [...byId.values()];
}

/**
 * Web 端 Dexie.js IndexedDB 存储实现（`ai-memory-v5-dexie`）。
 * 彻底摆脱 5MB localStorage 上限，支持 `file://` 离线单文件运行与一次性无损迁移。
 */
export class DexieStorageRepository implements StorageRepository {
  private readonly db: AiMemoryDexieDatabase;
  private readonly legacyLocalStorageKey: string;
  private readonly legacyIdbName: string;
  private migrationPromise: Promise<void> | null = null;

  constructor(options: DexieStorageOptions = {}) {
    this.db = new AiMemoryDexieDatabase(options.dbName ?? DEFAULT_DEXIE_DB_NAME);
    this.legacyLocalStorageKey = options.legacyLocalStorageKey ?? LEGACY_LOCALSTORAGE_KEY;
    this.legacyIdbName = options.legacyIdbName ?? LEGACY_IDB_NAME;
  }

  private async ensureMigrated(): Promise<void> {
    if (!this.migrationPromise) {
      this.migrationPromise = this.runMigration().catch((error) => {
        this.migrationPromise = null;
        throw error;
      });
    }
    await this.migrationPromise;
  }

  private async runMigration(): Promise<void> {
    const marker = await this.db.meta.get(MIGRATION_META_KEY);
    if (marker?.value === true) return;

    const [legacyIdb, existingConversations, existingTemplates] = await Promise.all([
      readLegacyIndexedDb(this.legacyIdbName),
      this.db.conversations.toArray(),
      this.db.templates.toArray(),
    ]);
    const legacyLocal = readLegacyLocalStorage(this.legacyLocalStorageKey);

    // 合并优先级：旧 IDB < 旧 localStorage（v4 最新写入源）< 当前 Dexie 已有记录。
    const mergedConversations = mergeByUpdatedAt([
      legacyIdb.conversations,
      legacyLocal.conversations,
      existingConversations,
    ]);
    const mergedTemplates = mergeTemplates([
      legacyIdb.templates,
      legacyLocal.templates,
      existingTemplates,
    ]);

    await this.db.transaction("rw", this.db.conversations, this.db.templates, this.db.meta, async () => {
      const innerMarker = await this.db.meta.get(MIGRATION_META_KEY);
      if (innerMarker?.value === true) return;

      for (let offset = 0; offset < mergedConversations.length; offset += BULK_CHUNK_SIZE) {
        await this.db.conversations.bulkPut(mergedConversations.slice(offset, offset + BULK_CHUNK_SIZE));
      }
      if (mergedTemplates.length > 0) {
        await this.db.templates.bulkPut(mergedTemplates);
      }
      await this.db.meta.put({
        key: MIGRATION_META_KEY,
        value: true,
        migratedAt: Date.now(),
        migratedConversations: mergedConversations.length,
        migratedTemplates: mergedTemplates.length,
      });
    });
  }

  async isMigrated(): Promise<boolean> {
    const marker = await this.db.meta.get(MIGRATION_META_KEY);
    return marker?.value === true;
  }

  async loadDatabase(): Promise<DatabaseFile> {
    await this.ensureMigrated();
    const [conversations, templates] = await Promise.all([
      this.db.conversations.toArray(),
      this.db.templates.toArray(),
    ]);
    return {
      version: 4,
      conversations,
      templates,
    };
  }

  async listSummaries(options?: ListSummariesOptions): Promise<ConversationSummaryRow[]> {
    await this.ensureMigrated();
    const includeDeleted = Boolean(options?.includeDeleted);
    const conversations = await this.db.conversations.toArray();
    const filtered = includeDeleted ? conversations : conversations.filter((item) => !item.isDeleted);
    return sortSummariesDesc(filtered.map(toConversationSummary));
  }

  async getConversation(id: string): Promise<UniversalConversation | undefined> {
    await this.ensureMigrated();
    return this.db.conversations.get(id);
  }

  async putConversation(conversation: UniversalConversation): Promise<void> {
    await this.ensureMigrated();
    try {
      await this.db.conversations.put(conversation);
    } catch (error) {
      throw toSaveError("保存对话失败（IndexedDB 写入异常）", error);
    }
  }

  async putConversations(conversations: UniversalConversation[]): Promise<void> {
    if (conversations.length === 0) return;
    await this.ensureMigrated();
    try {
      await this.db.transaction("rw", this.db.conversations, async () => {
        for (let offset = 0; offset < conversations.length; offset += BULK_CHUNK_SIZE) {
          await this.db.conversations.bulkPut(conversations.slice(offset, offset + BULK_CHUNK_SIZE));
        }
      });
    } catch (error) {
      throw toSaveError("批量保存对话失败（IndexedDB 写入异常）", error);
    }
  }

  async deleteConversation(id: string): Promise<void> {
    await this.ensureMigrated();
    try {
      await this.db.conversations.delete(id);
    } catch (error) {
      throw toSaveError("删除对话失败（IndexedDB 写入异常）", error);
    }
  }

  async listTemplates(): Promise<PromptTemplate[]> {
    await this.ensureMigrated();
    const all = await this.db.templates.toArray();
    return all.sort((a, b) => b.createdAt - a.createdAt);
  }

  async putTemplate(template: PromptTemplate): Promise<void> {
    await this.ensureMigrated();
    try {
      await this.db.templates.put(template);
    } catch (error) {
      throw toSaveError("保存提示词模板失败（IndexedDB 写入异常）", error);
    }
  }

  async deleteTemplate(id: string): Promise<void> {
    await this.ensureMigrated();
    try {
      await this.db.templates.delete(id);
    } catch (error) {
      throw toSaveError("删除提示词模板失败（IndexedDB 写入异常）", error);
    }
  }

  async searchFullText(query: string, limit = 20): Promise<FullTextSearchHit[]> {
    await this.ensureMigrated();
    const trimmed = query.trim();
    if (!trimmed) return [];
    const conversations = await this.db.conversations.toArray();
    return localFullTextSearch(conversations, trimmed, limit);
  }

  close(): void {
    this.db.close();
  }

  async deleteDatabase(): Promise<void> {
    this.migrationPromise = null;
    await this.db.delete();
  }
}
