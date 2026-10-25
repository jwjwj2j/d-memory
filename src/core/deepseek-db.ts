import type { DeepSeekConversation, DiagnosticInfo } from "../types";
import { keyToString, normalizeHistoryRecord } from "./deepseek-adapter";

/**
 * 只读取 DeepSeek 已知的库和对象存储，避免误读页面里的其他数据
 * （例如 applog_sdk_event_store 之类的埋点数据）。
 */

export const DEEPSEEK_DB_NAME = "deepseek-chat";
export const DEEPSEEK_STORE_NAME = "history-message";

export class DeepSeekSchemaError extends Error {
  readonly diagnostic: DiagnosticInfo;

  constructor(message: string, diagnostic: DiagnosticInfo) {
    super(message);
    this.name = "DeepSeekSchemaError";
    this.diagnostic = diagnostic;
  }
}

interface DiagnosticInput {
  databases: string[];
  databaseListSupported: boolean;
  targetDatabaseFound: boolean;
  stores: string[];
  recordCount: number;
  conversationCount: number;
  skippedCount: number;
  notes: string[];
}

function makeDiagnostic(input: DiagnosticInput): DiagnosticInfo {
  const lines: string[] = [];

  lines.push("=== 数据库 ===");
  if (input.databaseListSupported) {
    if (input.databases.length === 0) {
      lines.push("（没有枚举到任何数据库）");
    } else {
      for (const name of input.databases) {
        lines.push(`• ${name}${name === DEEPSEEK_DB_NAME ? "（目标）" : ""}`);
      }
    }
  } else {
    lines.push("（当前浏览器不支持枚举数据库，已直接尝试打开 deepseek-chat）");
  }

  lines.push("");
  lines.push("=== 对象存储 ===");
  if (input.stores.length === 0) {
    lines.push("（未读取到）");
  } else {
    for (const name of input.stores) {
      lines.push(`• ${name}${name === DEEPSEEK_STORE_NAME ? "（目标）" : ""}`);
    }
  }

  lines.push("");
  lines.push("=== 统计 ===");
  lines.push(`记录 ${input.recordCount} 条 / 识别 ${input.conversationCount} 条 / 跳过 ${input.skippedCount} 条`);

  if (input.notes.length > 0) {
    lines.push("");
    lines.push("=== 提示 ===");
    for (const note of input.notes) lines.push(`• ${note}`);
  }

  return { ...input, rawText: lines.join("\n") };
}

async function listDatabaseNames(factory: IDBFactory): Promise<{ supported: boolean; names: string[] }> {
  try {
    if (typeof factory.databases === "function") {
      const databases = await factory.databases();
      return {
        supported: true,
        names: databases.map((database) => database.name).filter((name): name is string => Boolean(name)),
      };
    }
  } catch {
    // Firefox 旧版本、隐私模式等场景可能拒绝枚举
  }
  return { supported: false, names: [] };
}

function openDatabase(factory: IDBFactory, name: string): Promise<{ db: IDBDatabase; created: boolean }> {
  return new Promise((resolve, reject) => {
    let created = false;
    const request = factory.open(name);

    request.onupgradeneeded = () => {
      // 目标库不存在时，open() 会创建一个空库；仅在“枚举不可用”的兜底路径会走到这里
      created = true;
    };
    request.onsuccess = () => resolve({ db: request.result, created });
    request.onerror = () => reject(request.error ?? new Error(`无法打开数据库 ${name}`));
    request.onblocked = () =>
      reject(new Error(`数据库 ${name} 被其他标签页占用，请关闭其他 DeepSeek 页面后重试`));
  });
}

interface RawRecord {
  key: IDBValidKey;
  value: unknown;
}

function readAllRecords(db: IDBDatabase, storeName: string): Promise<RawRecord[]> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, "readonly");
    const store = transaction.objectStore(storeName);
    const records: RawRecord[] = [];
    const request = store.openCursor();

    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      records.push({ key: cursor.key, value: cursor.value });
      cursor.continue();
    };
    request.onerror = () => reject(request.error ?? new Error(`读取 ${storeName} 失败`));
    transaction.oncomplete = () => resolve(records);
    transaction.onerror = () => reject(transaction.error ?? new Error(`读取 ${storeName} 失败`));
    transaction.onabort = () => reject(transaction.error ?? new Error(`读取 ${storeName} 被中止`));
  });
}

export interface ReadIndexedDBResult {
  conversations: DeepSeekConversation[];
  diagnostic: DiagnosticInfo;
}

/**
 * 读取并归一化 DeepSeek 本地对话。
 * @param factory 便于测试注入 fake-indexeddb；浏览器中默认使用 indexedDB
 */
export async function readFromIndexedDB(factory: IDBFactory = indexedDB): Promise<ReadIndexedDBResult> {
  const databaseList = await listDatabaseNames(factory);
  const notes: string[] = [];

  if (!databaseList.supported) {
    notes.push("当前浏览器不支持枚举 IndexedDB 数据库，已直接尝试打开 deepseek-chat。");
  } else if (!databaseList.names.includes(DEEPSEEK_DB_NAME)) {
    throw new DeepSeekSchemaError(
      "未找到 deepseek-chat 数据库。请确认已登录 chat.deepseek.com、至少打开过一个对话，然后刷新页面重试。",
      makeDiagnostic({
        databases: databaseList.names,
        databaseListSupported: true,
        targetDatabaseFound: false,
        stores: [],
        recordCount: 0,
        conversationCount: 0,
        skippedCount: 0,
        notes: ["页面可能尚未把对话写入本地存储，或浏览器使用了不同的存储分区。"],
      })
    );
  }

  const { db, created } = await openDatabase(factory, DEEPSEEK_DB_NAME);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    db.close();
  };

  try {
    const stores = Array.from(db.objectStoreNames);

    if (!stores.includes(DEEPSEEK_STORE_NAME)) {
      close();
      if (created) factory.deleteDatabase(DEEPSEEK_DB_NAME);
      throw new DeepSeekSchemaError(
        `数据库 deepseek-chat 中未找到 history-message 存储（现有存储：${
          stores.join("、") || "无"
        }）。DeepSeek 可能更新了数据结构。`,
        makeDiagnostic({
          databases: databaseList.names,
          databaseListSupported: databaseList.supported,
          targetDatabaseFound: true,
          stores,
          recordCount: 0,
          conversationCount: 0,
          skippedCount: 0,
          notes: ["未读取任何记录，避免误读页面中的其他数据。"],
        })
      );
    }

    const records = await readAllRecords(db, DEEPSEEK_STORE_NAME);
    const conversations = new Map<string, DeepSeekConversation>();
    let skippedCount = 0;

    for (const record of records) {
      const conversation = normalizeHistoryRecord(record.value, keyToString(record.key));
      if (!conversation) {
        skippedCount += 1;
        continue;
      }
      // 同一会话可能有多条记录（例如分页写入），保留消息更完整的一条
      const existing = conversations.get(conversation.sessionId);
      if (!existing || conversation.messages.length >= existing.messages.length) {
        conversations.set(conversation.sessionId, conversation);
      }
    }

    const list = Array.from(conversations.values()).sort(
      (a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0)
    );

    if (list.length === 0 && records.length > 0) {
      notes.push("记录结构已读取，但没有识别出任何消息；DeepSeek 可能调整了字段名，请把诊断信息反馈给开发者。");
    }

    return {
      conversations: list,
      diagnostic: makeDiagnostic({
        databases: databaseList.names,
        databaseListSupported: databaseList.supported,
        targetDatabaseFound: true,
        stores,
        recordCount: records.length,
        conversationCount: list.length,
        skippedCount,
        notes,
      }),
    };
  } finally {
    close();
  }
}
