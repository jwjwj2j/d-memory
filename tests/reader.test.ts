import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEEPSEEK_DB_NAME,
  DEEPSEEK_STORE_NAME,
  DeepSeekSchemaError,
  readFromIndexedDB,
} from "../src/core/deepseek-db";
import { makeHistoryRecord } from "./fixtures/history-record";

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}

function seed(records: Array<[IDBValidKey, unknown]>, storeName = DEEPSEEK_STORE_NAME): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DEEPSEEK_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName);
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction(storeName, "readwrite");
      const store = transaction.objectStore(storeName);
      for (const [key, value] of records) store.put(value, key);
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error);
      };
    };
  });
}

beforeEach(async () => {
  await deleteDatabase(DEEPSEEK_DB_NAME);
});

describe("readFromIndexedDB", () => {
  it("只读取 history-message，并跳过无法识别的记录", async () => {
    await seed([
      ["session-1", makeHistoryRecord({ sessionId: "session-1", title: "接口报错" })],
      ["session-2", makeHistoryRecord({ sessionId: "session-2", title: "论文开题" })],
      ["junk", { foo: "bar" }],
    ]);

    const { conversations, diagnostic } = await readFromIndexedDB(indexedDB);

    expect(conversations).toHaveLength(2);
    expect(diagnostic.recordCount).toBe(3);
    expect(diagnostic.conversationCount).toBe(2);
    expect(diagnostic.skippedCount).toBe(1);
    expect(diagnostic.targetDatabaseFound).toBe(true);
    expect(diagnostic.stores).toContain(DEEPSEEK_STORE_NAME);
    expect(diagnostic.rawText).toContain(DEEPSEEK_STORE_NAME);
  });

  it("数据库不存在时给出可操作的错误", async () => {
    await expect(readFromIndexedDB(indexedDB)).rejects.toBeInstanceOf(DeepSeekSchemaError);
    await expect(readFromIndexedDB(indexedDB)).rejects.toThrow(/deepseek-chat/);
  });

  it("库存在但 store 缺失时报告实际 store 列表", async () => {
    await seed([["x", { hello: "world" }]], "other-store");

    const error = await readFromIndexedDB(indexedDB).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(DeepSeekSchemaError);
    const schemaError = error as DeepSeekSchemaError;
    expect(schemaError.diagnostic.stores).toContain("other-store");
    expect(schemaError.diagnostic.rawText).toContain("other-store");
  });
});
