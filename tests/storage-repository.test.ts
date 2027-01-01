import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearDataCache,
  deleteConversation,
  deletePromptTemplate,
  getConversationById,
  listConversations,
  listConversationSummaries,
  listDeletedConversations,
  listPromptTemplates,
  loadDatabase,
  purgeConversation,
  purgeExpiredDeleted,
  putConversation,
  putConversations,
  putPromptTemplate,
  restoreConversation,
  SaveFailedError,
  searchConversationsFullText,
  setStorageRepository,
  softDeleteConversation,
} from "../src/web/v4/data";
import {
  DexieStorageRepository,
  LEGACY_LOCALSTORAGE_KEY,
  TauriStorageRepository,
  type StorageRepository,
} from "../src/web/v4/storage";
import type { PromptTemplate, UniversalConversation } from "../src/web/v4/types";

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

let idSeq = 0;

function uniqueName(prefix: string): string {
  idSeq += 1;
  return `${prefix}-${Date.now()}-${idSeq}`;
}

function makeConversation(overrides: Partial<UniversalConversation> = {}): UniversalConversation {
  idSeq += 1;
  const now = 1_730_000_000_000 + idSeq * 1000;
  return {
    id: overrides.id ?? `conv-${idSeq}`,
    title: overrides.title ?? `测试对话 ${idSeq}`,
    platform: overrides.platform ?? "deepseek",
    source: overrides.source ?? "api",
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
    messages: overrides.messages ?? [
      { id: `m-${idSeq}-1`, role: "user", content: "你好，帮我整理架构笔记", createdAt: now },
      { id: `m-${idSeq}-2`, role: "assistant", content: "好的，这是整理后的结构化笔记", createdAt: now + 10 },
    ],
    ...overrides,
  };
}

function makeTemplate(overrides: Partial<PromptTemplate> = {}): PromptTemplate {
  idSeq += 1;
  return {
    id: overrides.id ?? `tpl-${idSeq}`,
    title: overrides.title ?? `模板 ${idSeq}`,
    content: overrides.content ?? "请用简洁条目总结以下内容",
    createdAt: overrides.createdAt ?? 1_730_000_000_000 + idSeq * 100,
    ...overrides,
  };
}

async function seedLegacyIdb(
  dbName: string,
  conversations: UniversalConversation[],
  templates: PromptTemplate[],
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open(dbName, 3);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("conversations")) {
        db.createObjectStore("conversations", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("prompt_templates")) {
        db.createObjectStore("prompt_templates", { keyPath: "id" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(["conversations", "prompt_templates"], "readwrite");
      for (const c of conversations) tx.objectStore("conversations").put(c);
      for (const t of templates) tx.objectStore("prompt_templates").put(t);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("seed failed"));
      };
    };
    req.onerror = () => reject(req.error ?? new Error("open failed"));
  });
}

async function deleteIdb(dbName: string): Promise<void> {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(dbName);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

describe("DexieStorageRepository", () => {
  const createdDbs: DexieStorageRepository[] = [];
  const legacyIdbsToClean: string[] = [];

  beforeEach(() => {
    vi.stubGlobal("localStorage", new MemoryStorage());
  });

  afterEach(async () => {
    setStorageRepository(null);
    clearDataCache();
    while (createdDbs.length > 0) {
      const repo = createdDbs.pop()!;
      await repo.deleteDatabase();
    }
    while (legacyIdbsToClean.length > 0) {
      await deleteIdb(legacyIdbsToClean.pop()!);
    }
    vi.unstubAllGlobals();
  });

  function createRepo(options: { dbName?: string; legacyLocalStorageKey?: string; legacyIdbName?: string } = {}) {
    const repo = new DexieStorageRepository({
      dbName: options.dbName ?? uniqueName("dexie-test"),
      legacyLocalStorageKey: options.legacyLocalStorageKey ?? uniqueName("legacy-ls"),
      legacyIdbName: options.legacyIdbName ?? uniqueName("legacy-idb-absent"),
    });
    createdDbs.push(repo);
    return repo;
  }

  it("supports full conversation & template CRUD and summary projection", async () => {
    const repo = createRepo();
    const c1 = makeConversation({ id: "c1", title: "第一篇", updatedAt: 1000, pinned: true });
    const c2 = makeConversation({ id: "c2", title: "第二篇", updatedAt: 2000, starred: true });
    const cDeleted = makeConversation({ id: "c3", title: "回收站条目", updatedAt: 3000, isDeleted: true, deletedAt: 3500 });

    await repo.putConversation(c1);
    await repo.putConversation(c2);
    await repo.putConversation(cDeleted);

    expect(await repo.getConversation("c1")).toMatchObject({ id: "c1", title: "第一篇", pinned: true });
    expect(await repo.getConversation("missing")).toBeUndefined();

    // 默认 listSummaries 过滤已删除对话并按 updatedAt 倒序
    const activeSummaries = await repo.listSummaries();
    expect(activeSummaries.map((s) => s.id)).toEqual(["c2", "c1"]);
    expect(activeSummaries[0].messageCount).toBe(2);

    // includeDeleted: true 返回全部对话摘要
    const allSummaries = await repo.listSummaries({ includeDeleted: true });
    expect(allSummaries.map((s) => s.id)).toEqual(["c3", "c2", "c1"]);

    // 更新单条对话
    await repo.putConversation({ ...c1, title: "第一篇（已更新）", updatedAt: 4000 });
    expect((await repo.getConversation("c1"))?.title).toBe("第一篇（已更新）");
    expect((await repo.listSummaries()).map((s) => s.id)).toEqual(["c1", "c2"]);

    // 删除对话
    await repo.deleteConversation("c2");
    expect(await repo.getConversation("c2")).toBeUndefined();

    // 模板 CRUD
    const t1 = makeTemplate({ id: "t1", title: "旧模板", createdAt: 100 });
    const t2 = makeTemplate({ id: "t2", title: "新模板", createdAt: 200 });
    await repo.putTemplate(t1);
    await repo.putTemplate(t2);
    expect((await repo.listTemplates()).map((t) => t.id)).toEqual(["t2", "t1"]);

    await repo.deleteTemplate("t2");
    expect((await repo.listTemplates()).map((t) => t.id)).toEqual(["t1"]);

    const fullDb = await repo.loadDatabase();
    expect(fullDb.version).toBe(4);
    expect(fullDb.conversations.map((c) => c.id).sort()).toEqual(["c1", "c3"]);
    expect(fullDb.templates.map((t) => t.id)).toEqual(["t1"]);
  });

  it("auto-migrates legacy localStorage data once without losing data or re-importing deleted rows", async () => {
    const dbName = uniqueName("dexie-ls-migrate");
    const lsKey = LEGACY_LOCALSTORAGE_KEY;
    const legacyConv1 = makeConversation({ id: "ls-1", title: "旧 localStorage 对话 1", updatedAt: 5000 });
    const legacyConv2 = makeConversation({ id: "ls-2", title: "旧 localStorage 对话 2", updatedAt: 6000 });
    const legacyTpl = makeTemplate({ id: "ls-tpl-1", title: "旧模板", createdAt: 500 });

    localStorage.setItem(
      lsKey,
      JSON.stringify({
        version: 4,
        conversations: [legacyConv1, legacyConv2],
        templates: [legacyTpl],
      }),
    );

    const repo1 = createRepo({ dbName, legacyLocalStorageKey: lsKey });
    const db = await repo1.loadDatabase();
    expect(await repo1.isMigrated()).toBe(true);
    expect(db.conversations.map((c) => c.id).sort()).toEqual(["ls-1", "ls-2"]);
    expect(db.templates.map((t) => t.id)).toEqual(["ls-tpl-1"]);

    // 用户在 Dexie 中删除 ls-1 后重启，迁移不会重复执行、也不会复活已删对话
    await repo1.deleteConversation("ls-1");
    repo1.close();

    const repo2 = new DexieStorageRepository({
      dbName,
      legacyLocalStorageKey: lsKey,
      legacyIdbName: uniqueName("legacy-idb-absent"),
    });
    const dbAfterRestart = await repo2.loadDatabase();
    expect(dbAfterRestart.conversations.map((c) => c.id)).toEqual(["ls-2"]);
    repo2.close();
  });

  it("merges legacy IndexedDB (ai-memory-v4) and localStorage without data loss, keeping newer updatedAt", async () => {
    const dbName = uniqueName("dexie-dual-migrate");
    const legacyIdbName = uniqueName("legacy-ai-memory-v4");
    const lsKey = uniqueName("legacy-ls-dual");
    legacyIdbsToClean.push(legacyIdbName);

    const idbOnly = makeConversation({ id: "only-idb", title: "仅存在于旧 IDB", updatedAt: 1000 });
    const conflictOld = makeConversation({ id: "conflict", title: "旧版本", updatedAt: 2000 });
    const conflictNew = makeConversation({ id: "conflict", title: "较新版本", updatedAt: 9000 });
    const lsOnly = makeConversation({ id: "only-ls", title: "仅存在于 localStorage", updatedAt: 3000 });

    const idbTpl = makeTemplate({ id: "tpl-idb", title: "IDB 模板", createdAt: 100 });
    const lsTpl = makeTemplate({ id: "tpl-ls", title: "LS 模板", createdAt: 200 });

    await seedLegacyIdb(legacyIdbName, [idbOnly, conflictOld], [idbTpl]);
    localStorage.setItem(
      lsKey,
      JSON.stringify({
        version: 4,
        conversations: [conflictNew, lsOnly],
        templates: [lsTpl],
      }),
    );

    const repo = createRepo({ dbName, legacyLocalStorageKey: lsKey, legacyIdbName });
    const db = await repo.loadDatabase();

    expect(db.conversations.map((c) => c.id).sort()).toEqual(["conflict", "only-idb", "only-ls"]);
    expect(db.conversations.find((c) => c.id === "conflict")?.title).toBe("较新版本");
    expect(db.templates.map((t) => t.id).sort()).toEqual(["tpl-idb", "tpl-ls"]);
  });

  it("handles large-batch upsert (1000+ conversations) cleanly and supports delta updates", async () => {
    const repo = createRepo();
    const total = 1000;
    const batch: UniversalConversation[] = [];
    for (let i = 0; i < total; i += 1) {
      batch.push(
        makeConversation({
          id: `bulk-${i}`,
          title: `批量对话 #${i}`,
          updatedAt: 1_730_000_000_000 + i,
          messages: [{ id: `bm-${i}`, role: "user", content: `消息内容 ${i}`, createdAt: i }],
        }),
      );
    }

    await repo.putConversations(batch);
    const summaries = await repo.listSummaries();
    expect(summaries).toHaveLength(total);
    expect(summaries[0].id).toBe("bulk-999");

    // 增量更新 50 条，其余 950 条原样保留
    const delta = batch.slice(0, 50).map((c) => ({
      ...c,
      title: `${c.title} [updated]`,
      updatedAt: c.updatedAt + 10_000_000,
    }));
    await repo.putConversations(delta);

    const db = await repo.loadDatabase();
    expect(db.conversations).toHaveLength(total);
    expect((await repo.getConversation("bulk-0"))?.title).toBe("批量对话 #0 [updated]");
    expect((await repo.getConversation("bulk-500"))?.title).toBe("批量对话 #500");
  });

  it("performs offline full-text search with relevance ranking and skips soft-deleted conversations", async () => {
    const repo = createRepo();
    await repo.putConversations([
      makeConversation({
        id: "hit-title",
        title: "SQLite WAL 与 FTS5 全文索引设计",
        updatedAt: 2000,
        messages: [{ id: "m1", role: "user", content: "讨论数据库架构", createdAt: 1 }],
      }),
      makeConversation({
        id: "hit-body",
        title: "前端性能优化记录",
        updatedAt: 3000,
        messages: [
          { id: "m2", role: "user", content: "普通问题", createdAt: 1 },
          { id: "m3", role: "assistant", content: "这里详细讲解 SQLite FTS5 如何加速全文检索", createdAt: 2 },
        ],
      }),
      makeConversation({
        id: "hit-deleted",
        title: "SQLite FTS5 已删除对话",
        updatedAt: 5000,
        isDeleted: true,
        deletedAt: 5000,
        messages: [{ id: "m4", role: "user", content: "SQLite FTS5 不应该出现在搜索结果里", createdAt: 1 }],
      }),
    ]);

    const hits = await repo.searchFullText("SQLite FTS5", 10);
    expect(hits.map((h) => h.conversationId)).toEqual(["hit-title", "hit-body"]);
    expect(hits.some((h) => h.conversationId === "hit-deleted")).toBe(false);
    expect(hits[1].messageIndex).toBe(1);
    expect(hits[1].snippet).toContain("SQLite");

    // 空查询返回空数组
    expect(await repo.searchFullText("   ")).toEqual([]);
    // 限制条数生效
    expect(await repo.searchFullText("SQLite", 1)).toHaveLength(1);
  });
});

describe("data.ts unified delegation, soft delete/trash & cache safety", () => {
  let repo: DexieStorageRepository;

  beforeEach(() => {
    vi.stubGlobal("localStorage", new MemoryStorage());
    repo = new DexieStorageRepository({
      dbName: uniqueName("data-delegate"),
      legacyLocalStorageKey: uniqueName("data-ls"),
      legacyIdbName: uniqueName("data-legacy-idb"),
    });
    setStorageRepository(repo);
  });

  afterEach(async () => {
    setStorageRepository(null);
    clearDataCache();
    await repo.deleteDatabase();
    vi.unstubAllGlobals();
  });

  it("supports softDelete -> listDeleted -> restore -> purge -> purgeExpiredDeleted lifecycle", async () => {
    const active = makeConversation({ id: "a1", title: "活跃对话", updatedAt: 1000 });
    const toTrash = makeConversation({ id: "t1", title: "待进回收站", updatedAt: 2000 });
    const expired = makeConversation({
      id: "e1",
      title: "过期软删",
      updatedAt: 1500,
      isDeleted: true,
      deletedAt: Date.now() - 5 * 24 * 60 * 60 * 1000,
    });

    await putConversations([active, toTrash, expired]);
    expect((await listConversations()).map((c) => c.id)).toEqual(["t1", "a1"]);
    expect((await listDeletedConversations()).map((c) => c.id)).toEqual(["e1"]);

    // 软删除 t1
    await softDeleteConversation("t1");
    expect((await listConversations()).map((c) => c.id)).toEqual(["a1"]);
    expect((await listDeletedConversations()).map((c) => c.id)).toEqual(["t1", "e1"]);

    // 恢复 t1
    expect(await restoreConversation("t1")).toBe(true);
    expect(await restoreConversation("non-existent")).toBe(false);
    expect((await listConversations()).map((c) => c.id)).toEqual(["t1", "a1"]);

    // 清理超期软删对话（仅 e1 超过 3 天）
    expect(await purgeExpiredDeleted()).toBe(1);
    expect(await listDeletedConversations()).toEqual([]);
    expect(await getConversationById("e1")).toBeUndefined();

    // 物理删除 t1
    await purgeConversation("t1");
    expect((await listConversations()).map((c) => c.id)).toEqual(["a1"]);

    // 同步测试 data.ts 新暴露的摘要、FTS 与模板接口
    expect((await listConversationSummaries()).map((s) => s.id)).toEqual(["a1"]);
    const ftsHits = await searchConversationsFullText("活跃对话");
    expect(ftsHits[0]?.conversationId).toBe("a1");

    const tpl = makeTemplate({ id: "pt1", title: "摘要模板" });
    await putPromptTemplate(tpl);
    expect((await listPromptTemplates()).map((t) => t.id)).toEqual(["pt1"]);
    await deletePromptTemplate("pt1");
    expect(await listPromptTemplates()).toEqual([]);

    await deleteConversation("a1");
    expect((await loadDatabase()).conversations).toEqual([]);
  });

  it("does not mutate memory cache if repository persistence fails", async () => {
    const initial = makeConversation({ id: "safe-1", title: "原始标题" });
    const failingRepo: StorageRepository = {
      loadDatabase: async () => ({ version: 4, conversations: [initial], templates: [] }),
      listSummaries: async () => [],
      getConversation: async () => initial,
      putConversation: async () => {
        throw new SaveFailedError("磁盘已满");
      },
      putConversations: async () => {
        throw new SaveFailedError("磁盘已满");
      },
      deleteConversation: async () => {
        throw new SaveFailedError("磁盘已满");
      },
      listTemplates: async () => [],
      putTemplate: async () => {
        throw new SaveFailedError("磁盘已满");
      },
      deleteTemplate: async () => {
        throw new SaveFailedError("磁盘已满");
      },
      searchFullText: async () => [],
    };
    setStorageRepository(failingRepo);

    await loadDatabase();
    await expect(putConversation({ ...initial, title: "未落盘标题" })).rejects.toBeInstanceOf(SaveFailedError);
    expect((await loadDatabase()).conversations[0].title).toBe("原始标题");
  });
});

describe("TauriStorageRepository", () => {
  it("uses SQLite IPC commands when available and normalizes FTS5 rank & summaries", async () => {
    const c1 = makeConversation({ id: "sq-1", title: "Rust SQLite 迁移", updatedAt: 2000 });
    const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];

    const repo = new TauriStorageRepository(async <T,>(command: string, args?: Record<string, unknown>): Promise<T> => {
      calls.push({ command, args });
      switch (command) {
        case "list_conversation_summaries":
          return [
            {
              id: "sq-1",
              title: "Rust SQLite 迁移",
              platform: "deepseek",
              source: "api",
              createdAt: 1000,
              updatedAt: 2000,
              messageCount: 2,
              starred: false,
              pinned: true,
              isDeleted: false,
            },
          ] as T;
        case "get_conversation_by_id":
          return (args?.id === "sq-1" ? c1 : null) as T;
        case "search_conversations_fts":
          return [
            {
              conversationId: "sq-1",
              title: "Rust SQLite 迁移",
              snippet: "使用 rusqlite WAL + FTS5",
              rank: -2.45,
              messageId: "m-1",
              messageIndex: 0,
              updatedAt: 2000,
            },
          ] as T;
        case "backup_sqlite_snapshot":
          return String(args?.targetPath ?? "") as T;
        case "load_database":
          return JSON.stringify({ version: 4, conversations: [c1], templates: [] }) as T;
        default:
          return undefined as T;
      }
    });

    const summaries = await repo.listSummaries();
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({ id: "sq-1", messageCount: 2, pinned: true });
    expect(calls[0]).toEqual({ command: "list_conversation_summaries", args: { includeDeleted: false } });

    expect(await repo.getConversation("sq-1")).toEqual(c1);
    expect(await repo.getConversation("missing")).toBeUndefined();

    const hits = await repo.searchFullText("SQLite", 5);
    expect(hits).toEqual([
      {
        conversationId: "sq-1",
        title: "Rust SQLite 迁移",
        snippet: "使用 rusqlite WAL + FTS5",
        score: 2.45,
        messageId: "m-1",
        messageIndex: 0,
        updatedAt: 2000,
      },
    ]);

    await repo.putConversation(c1);
    await repo.putConversations([c1]);
    await repo.deleteConversation("sq-1");
    await repo.putTemplate(makeTemplate({ id: "t-sql" }));
    expect(await repo.backupSqliteSnapshot("/tmp/snap.db")).toBe("/tmp/snap.db");
    expect(calls.map((c) => c.command)).toContain("save_conversation");
    expect(calls.map((c) => c.command)).toContain("save_conversations");
    expect(calls.map((c) => c.command)).toContain("delete_conversation");
    expect(calls.map((c) => c.command)).toContain("save_templates");
  });

  it("gracefully falls back to load_database & localFullTextSearch on older Tauri runtimes", async () => {
    const c1 = makeConversation({
      id: "old-1",
      title: "旧运行时回退测试",
      updatedAt: 1000,
      messages: [{ id: "om-1", role: "user", content: "确认全文搜索回退可用", createdAt: 1000 }],
    });

    const repo = new TauriStorageRepository(async <T,>(command: string): Promise<T> => {
      if (command === "load_database") {
        return JSON.stringify({ version: 4, conversations: [c1], templates: [] }) as T;
      }
      throw new Error(`Command ${command} not found`);
    });

    const summaries = await repo.listSummaries();
    expect(summaries.map((s) => s.id)).toEqual(["old-1"]);
    expect((await repo.getConversation("old-1"))?.title).toBe("旧运行时回退测试");

    const hits = await repo.searchFullText("全文搜索回退");
    expect(hits).toHaveLength(1);
    expect(hits[0].conversationId).toBe("old-1");
  });
});
