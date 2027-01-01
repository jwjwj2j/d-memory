import type { ChatPlatform } from "../../../types";
import { parseJsonOffMainThread } from "../../off-main-thread";
import type { PromptTemplate, UniversalConversation } from "../types";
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

export type TauriInvokeFn = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

async function defaultTauriInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

function toSaveError(action: string, error: unknown): SaveFailedError {
  if (error instanceof SaveFailedError) return error;
  const detail = error instanceof Error ? error.message : String(error ?? "");
  return new SaveFailedError(detail ? `${action}：${detail}` : action);
}

function parseMaybeJson<T>(raw: unknown): T | null {
  if (raw == null) return null;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }
  return raw as T;
}

function normalizeSummaryRow(raw: unknown): ConversationSummaryRow | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const id = typeof rec.id === "string" ? rec.id : "";
  if (!id) return null;
  const title = typeof rec.title === "string" ? rec.title : "";
  const platform = (typeof rec.platform === "string" ? rec.platform : "deepseek") as ChatPlatform;
  const source = rec.source === "api" ? "api" : "import";
  const createdAt = Number(rec.createdAt ?? rec.created_at ?? 0) || 0;
  const updatedAt = Number(rec.updatedAt ?? rec.updated_at ?? 0) || 0;
  const messageCount = Number(rec.messageCount ?? rec.message_count ?? 0) || 0;
  const model = typeof rec.model === "string" && rec.model ? rec.model : undefined;
  const category = typeof rec.category === "string" && rec.category ? rec.category : undefined;
  const starred = typeof rec.starred === "boolean" ? rec.starred : undefined;
  const pinned = typeof rec.pinned === "boolean" ? rec.pinned : undefined;
  const isDeletedRaw = rec.isDeleted ?? rec.is_deleted;
  const isDeleted = typeof isDeletedRaw === "boolean" ? isDeletedRaw : undefined;
  const deletedAtRaw = rec.deletedAt ?? rec.deleted_at;
  const deletedAt = typeof deletedAtRaw === "number" && Number.isFinite(deletedAtRaw) ? deletedAtRaw : undefined;
  const parentRaw = rec.parentSessionId ?? rec.parent_session_id;
  const parentSessionId = typeof parentRaw === "string" && parentRaw ? parentRaw : undefined;

  return {
    id,
    title,
    platform,
    source,
    ...(model ? { model } : {}),
    createdAt,
    updatedAt,
    ...(category ? { category } : {}),
    ...(starred !== undefined ? { starred } : {}),
    ...(pinned !== undefined ? { pinned } : {}),
    ...(isDeleted !== undefined ? { isDeleted } : {}),
    ...(deletedAt !== undefined ? { deletedAt } : {}),
    ...(parentSessionId ? { parentSessionId } : {}),
    messageCount,
  };
}

function normalizeFtsHit(raw: unknown): FullTextSearchHit | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const conversationId = String(rec.conversationId ?? rec.conversation_id ?? "");
  if (!conversationId) return null;
  const title = typeof rec.title === "string" ? rec.title : "";
  const snippet = typeof rec.snippet === "string" ? rec.snippet : "";
  const rawScore = Number(rec.score ?? rec.rank ?? 0);
  const score = Number.isFinite(rawScore) ? Math.abs(rawScore) : 0;
  const msgIdRaw = rec.messageId ?? rec.message_id;
  const messageId = typeof msgIdRaw === "string" && msgIdRaw ? msgIdRaw : undefined;
  const msgIdxRaw = rec.messageIndex ?? rec.message_index;
  const messageIndex =
    typeof msgIdxRaw === "number" && Number.isFinite(msgIdxRaw) && msgIdxRaw >= 0
      ? Math.floor(msgIdxRaw)
      : undefined;
  const updatedAtRaw = rec.updatedAt ?? rec.updated_at;
  const updatedAt =
    typeof updatedAtRaw === "number" && Number.isFinite(updatedAtRaw) ? updatedAtRaw : undefined;

  return {
    conversationId,
    title,
    snippet,
    score,
    ...(messageId ? { messageId } : {}),
    ...(messageIndex !== undefined ? { messageIndex } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}

export class TauriStorageRepository implements StorageRepository {
  private readonly invokeFn: TauriInvokeFn;

  constructor(invokeFn: TauriInvokeFn = defaultTauriInvoke) {
    this.invokeFn = invokeFn;
  }

  async loadDatabase(): Promise<DatabaseFile> {
    const raw = await this.invokeFn<string | DatabaseFile | null>("load_database");
    if (!raw) return normalizeDatabase(null);
    if (typeof raw === "string") {
      return normalizeDatabase(await parseJsonOffMainThread<Partial<DatabaseFile>>(raw));
    }
    return normalizeDatabase(raw);
  }

  async listSummaries(options?: ListSummariesOptions): Promise<ConversationSummaryRow[]> {
    const includeDeleted = Boolean(options?.includeDeleted);
    try {
      const raw = await this.invokeFn<unknown>("list_conversation_summaries", {
        includeDeleted,
      });
      const parsed = parseMaybeJson<unknown[]>(raw);
      if (Array.isArray(parsed)) {
        const rows = parsed
          .map((item) => normalizeSummaryRow(item))
          .filter((row): row is ConversationSummaryRow => row !== null)
          .filter((row) => includeDeleted || !row.isDeleted);
        return sortSummariesDesc(rows);
      }
    } catch {
      // 旧版运行时尚未注册 SQLite 摘要命令，静默回退到全量加载。
    }
    const db = await this.loadDatabase();
    const filtered = includeDeleted ? db.conversations : db.conversations.filter((item) => !item.isDeleted);
    return sortSummariesDesc(filtered.map(toConversationSummary));
  }

  async getConversation(id: string): Promise<UniversalConversation | undefined> {
    try {
      const raw = await this.invokeFn<unknown>("get_conversation_by_id", { id });
      const parsed = parseMaybeJson<UniversalConversation>(raw);
      if (parsed && typeof parsed === "object" && typeof parsed.id === "string") {
        return parsed;
      }
      if (raw === null) return undefined;
    } catch {
      // 旧版运行时回退到 loadDatabase。
    }
    const db = await this.loadDatabase();
    return db.conversations.find((item) => item.id === id);
  }

  async putConversation(conversation: UniversalConversation): Promise<void> {
    try {
      await this.invokeFn("save_conversation", { conversation });
    } catch (error) {
      throw toSaveError("保存对话失败", error);
    }
  }

  async putConversations(conversations: UniversalConversation[]): Promise<void> {
    if (conversations.length === 0) return;
    try {
      await this.invokeFn("save_conversations", { conversations });
    } catch (error) {
      throw toSaveError("批量保存对话失败", error);
    }
  }

  async deleteConversation(id: string): Promise<void> {
    try {
      await this.invokeFn("delete_conversation", { id });
    } catch (error) {
      throw toSaveError("删除对话失败", error);
    }
  }

  async listTemplates(): Promise<PromptTemplate[]> {
    const db = await this.loadDatabase();
    return [...db.templates].sort((a, b) => b.createdAt - a.createdAt);
  }

  async putTemplate(template: PromptTemplate): Promise<void> {
    const db = await this.loadDatabase();
    const next = db.templates.slice();
    const index = next.findIndex((item) => item.id === template.id);
    if (index >= 0) next[index] = template;
    else next.push(template);
    try {
      await this.invokeFn("save_templates", { templates: next });
    } catch (error) {
      throw toSaveError("保存提示词模板失败", error);
    }
  }

  async deleteTemplate(id: string): Promise<void> {
    const db = await this.loadDatabase();
    const next = db.templates.filter((item) => item.id !== id);
    try {
      await this.invokeFn("save_templates", { templates: next });
    } catch (error) {
      throw toSaveError("删除提示词模板失败", error);
    }
  }

  async searchFullText(query: string, limit = 20): Promise<FullTextSearchHit[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    try {
      const raw = await this.invokeFn<unknown>("search_conversations_fts", {
        query: trimmed,
        limit: safeLimit,
      });
      const parsed = parseMaybeJson<unknown[]>(raw);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => normalizeFtsHit(item))
          .filter((hit): hit is FullTextSearchHit => hit !== null);
      }
    } catch {
      // 旧版运行时不支持 FTS5 命令，回退到本地全文搜索。
    }
    const db = await this.loadDatabase();
    return localFullTextSearch(db.conversations, trimmed, safeLimit);
  }

  /** 桌面端 SQLite 一致性快照备份（VACUUM INTO）。 */
  async backupSqliteSnapshot(targetPath: string): Promise<string> {
    try {
      return await this.invokeFn<string>("backup_sqlite_snapshot", { targetPath });
    } catch (error) {
      throw toSaveError("创建 SQLite 快照备份失败", error);
    }
  }
}
