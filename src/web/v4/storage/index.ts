import type { PromptTemplate, UniversalConversation } from "../types";
import { DexieStorageRepository, LEGACY_LOCALSTORAGE_KEY } from "./dexie-store";
import {
  localFullTextSearch,
  normalizeDatabase,
  SaveFailedError,
  sortSummariesDesc,
  toConversationSummary,
  type ConversationSummaryRow,
  type DatabaseFile,
  type FullTextSearchHit,
  type ListSummariesOptions,
  type StorageRepository,
} from "./repository";
import { TauriStorageRepository } from "./tauri-store";

export * from "./repository";
export * from "./dexie-store";
export * from "./tauri-store";

/**
 * 兜底存储（仅在无 Tauri 且无 IndexedDB 的极少数受限环境或裸 Node 单测中使用）。
 */
export class FallbackStorageRepository implements StorageRepository {
  private readonly storageKey: string;
  private memoryDb: DatabaseFile | null = null;

  constructor(storageKey = LEGACY_LOCALSTORAGE_KEY) {
    this.storageKey = storageKey;
  }

  private read(): DatabaseFile {
    if (typeof localStorage !== "undefined") {
      try {
        const raw = localStorage.getItem(this.storageKey);
        return normalizeDatabase(raw ? (JSON.parse(raw) as Partial<DatabaseFile>) : null);
      } catch {
        return normalizeDatabase(null);
      }
    }
    if (!this.memoryDb) this.memoryDb = normalizeDatabase(null);
    return {
      version: this.memoryDb.version,
      conversations: [...this.memoryDb.conversations],
      templates: [...this.memoryDb.templates],
    };
  }

  private write(db: DatabaseFile): void {
    if (typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(this.storageKey, JSON.stringify(db));
        return;
      } catch {
        throw new SaveFailedError("保存失败：本地存储空间不足或不可写");
      }
    }
    this.memoryDb = {
      version: db.version,
      conversations: [...db.conversations],
      templates: [...db.templates],
    };
  }

  async loadDatabase(): Promise<DatabaseFile> {
    return this.read();
  }

  async listSummaries(options?: ListSummariesOptions): Promise<ConversationSummaryRow[]> {
    const includeDeleted = Boolean(options?.includeDeleted);
    const list = this.read().conversations;
    const filtered = includeDeleted ? list : list.filter((item) => !item.isDeleted);
    return sortSummariesDesc(filtered.map(toConversationSummary));
  }

  async getConversation(id: string): Promise<UniversalConversation | undefined> {
    return this.read().conversations.find((item) => item.id === id);
  }

  async putConversation(conversation: UniversalConversation): Promise<void> {
    const db = this.read();
    const next = db.conversations.slice();
    const idx = next.findIndex((item) => item.id === conversation.id);
    if (idx >= 0) next[idx] = conversation;
    else next.push(conversation);
    this.write({ ...db, conversations: next });
  }

  async putConversations(conversations: UniversalConversation[]): Promise<void> {
    if (conversations.length === 0) return;
    const db = this.read();
    const byId = new Map(db.conversations.map((item) => [item.id, item]));
    for (const item of conversations) byId.set(item.id, item);
    this.write({ ...db, conversations: [...byId.values()] });
  }

  async deleteConversation(id: string): Promise<void> {
    const db = this.read();
    this.write({ ...db, conversations: db.conversations.filter((item) => item.id !== id) });
  }

  async listTemplates(): Promise<PromptTemplate[]> {
    return [...this.read().templates].sort((a, b) => b.createdAt - a.createdAt);
  }

  async putTemplate(template: PromptTemplate): Promise<void> {
    const db = this.read();
    const next = db.templates.slice();
    const idx = next.findIndex((item) => item.id === template.id);
    if (idx >= 0) next[idx] = template;
    else next.push(template);
    this.write({ ...db, templates: next });
  }

  async deleteTemplate(id: string): Promise<void> {
    const db = this.read();
    this.write({ ...db, templates: db.templates.filter((item) => item.id !== id) });
  }

  async searchFullText(query: string, limit = 20): Promise<FullTextSearchHit[]> {
    return localFullTextSearch(this.read().conversations, query, limit);
  }
}

export function createDefaultStorageRepository(isTauri: boolean): StorageRepository {
  if (isTauri) return new TauriStorageRepository();
  if (typeof indexedDB !== "undefined") return new DexieStorageRepository();
  return new FallbackStorageRepository();
}
