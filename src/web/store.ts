import type { DeepSeekConversation } from "../types";
import { makeDataset, sourceFromLegacy, type WebDataset, type WebSource } from "./dataset";

/** 本地持久化：IndexedDB 存数据集，localStorage 只存轻量的手动分类覆盖。 */

const DB_NAME = "deepseek-organizer-web";
const DB_VERSION = 1;
const STORE_NAME = "datasets";
const DATASET_KEY = "current";
const CATEGORY_KEY = "deepseek-organizer-category-overrides";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("当前浏览器不支持 IndexedDB。"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB 打开失败。"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB 事务失败。"));
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB 事务被中止。"));
  });
}

const STORE_SCHEMA_VERSION = 3;

interface StoredDataset {
  schemaVersion: number;
  sources: WebSource[];
  savedAt?: number;
}

interface LegacyDataset {
  fileName: string;
  importedAt: number;
  sourceSize?: number;
  skipped?: number;
  conversations: DeepSeekConversation[];
}

function isStoredSource(value: unknown): value is WebSource {
  if (typeof value !== "object" || value === null) return false;
  const source = value as Partial<WebSource>;
  return (
    typeof source.id === "string" &&
    typeof source.fileName === "string" &&
    typeof source.importedAt === "number" &&
    Array.isArray(source.conversations)
  );
}

/** 把解析后的数据集写入本地；失败时返回 false，不阻断本次使用。 */
export async function saveDataset(dataset: WebDataset): Promise<boolean> {
  try {
    const database = await openDatabase();
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const value: StoredDataset = {
      schemaVersion: STORE_SCHEMA_VERSION,
      sources: dataset.sources,
      savedAt: Date.now(),
    };
    transaction.objectStore(STORE_NAME).put(value, DATASET_KEY);
    await transactionDone(transaction);
    database.close();
    return true;
  } catch (error) {
    console.warn("本地缓存数据集失败：", error);
    return false;
  }
}

export async function loadDataset(): Promise<WebDataset | null> {
  try {
    const database = await openDatabase();
    const transaction = database.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).get(DATASET_KEY);
    const value = await new Promise<unknown>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("读取本地数据失败。"));
    });
    await transactionDone(transaction);
    database.close();
    if (!value || typeof value !== "object") return null;

    // 新版：多来源数组。
    const stored = value as Partial<StoredDataset>;
    if (Array.isArray(stored.sources)) {
      const sources = stored.sources.filter(isStoredSource);
      if (sources.length === 0) return null;
      return makeDataset(sources);
    }

    // 旧版：单个数据集。迁移成一个来源，不丢用户已导入的数据。
    const legacy = value as Partial<LegacyDataset>;
    if (Array.isArray(legacy.conversations) && legacy.conversations.length > 0) {
      return makeDataset([
        sourceFromLegacy({
          fileName: typeof legacy.fileName === "string" ? legacy.fileName : "之前导入的数据",
          importedAt: typeof legacy.importedAt === "number" ? legacy.importedAt : Date.now(),
          sourceSize: legacy.sourceSize,
          skipped: legacy.skipped,
          conversations: legacy.conversations,
        }),
      ]);
    }
    return null;
  } catch (error) {
    console.warn("读取本地数据集失败：", error);
    return null;
  }
}

export async function clearDataset(): Promise<void> {
  try {
    const database = await openDatabase();
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(DATASET_KEY);
    await transactionDone(transaction);
    database.close();
  } catch (error) {
    console.warn("清除本地数据集失败：", error);
  }
  clearCategoryOverrides();
}

export function loadCategoryOverrides(): Record<string, string> {
  try {
    const raw = localStorage.getItem(CATEGORY_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim()) result[key] = value.trim();
    }
    return result;
  } catch {
    return {};
  }
}

export function saveCategoryOverride(sessionId: string, category: string): void {
  try {
    const overrides = loadCategoryOverrides();
    overrides[sessionId] = category;
    localStorage.setItem(CATEGORY_KEY, JSON.stringify(overrides));
  } catch (error) {
    console.warn("保存分类失败：", error);
  }
}

export function clearCategoryOverrides(): void {
  try {
    localStorage.removeItem(CATEGORY_KEY);
  } catch {
    // localStorage 不可用时忽略。
  }
}

/** 请求浏览器把本站数据标记为 persistent，降低被自动清理的概率。 */
export async function requestPersistentStorage(): Promise<void> {
  try {
    if (navigator.storage?.persist) await navigator.storage.persist();
  } catch {
    // 忽略：不影响当前会话。
  }
}
