const DB_NAME = "ai-memory-wallpaper";
const DB_VERSION = 1;
const STORE_NAME = "wallpapers";

export interface WallpaperRecord {
  id: string;
  name: string;
  mime: string;
  width: number;
  height: number;
  createdAt: number;
  blob: Blob;
}

export type WallpaperStoreErrorCode = "unavailable" | "quota" | "unknown";

export class WallpaperStoreError extends Error {
  readonly code: WallpaperStoreErrorCode;

  constructor(code: WallpaperStoreErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "WallpaperStoreError";
    this.code = code;
  }
}

function errorCode(error: unknown): WallpaperStoreErrorCode {
  if (error instanceof DOMException && error.name === "QuotaExceededError") return "quota";
  if (error instanceof Error && error.name === "QuotaExceededError") return "quota";
  return "unknown";
}

function storeError(error: unknown): WallpaperStoreError {
  const code = errorCode(error);
  if (code === "quota") {
    return new WallpaperStoreError("quota", "壁纸存储空间不足，请换一张更小的图片或清理空间", { cause: error });
  }
  return new WallpaperStoreError("unavailable", "壁纸库暂时不可用，已回退到内置壁纸纹理", { cause: error });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("壁纸库事务失败"));
    tx.onabort = () => reject(tx.error ?? new Error("壁纸库事务已中止"));
  });
}

function requestDone<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("壁纸库请求失败"));
  });
}

/** 打开独立壁纸库；不触碰 ai-memory-v4。 */
export function openWallpaperDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(storeError(error));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(storeError(request.error));
    request.onblocked = () => reject(new WallpaperStoreError("unavailable", "壁纸库被旧页面占用，请刷新后重试"));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  const db = await openWallpaperDb();
  try {
    const tx = db.transaction(STORE_NAME, mode);
    const result = await run(tx.objectStore(STORE_NAME), tx);
    await txDone(tx);
    return result;
  } catch (error) {
    throw error instanceof WallpaperStoreError ? error : storeError(error);
  } finally {
    db.close();
  }
}

/** 只保留一条记录：读取时取任意一条即可。 */
export async function readWallpaper(): Promise<WallpaperRecord | null> {
  try {
    return await withStore("readonly", async (store) => {
      const records = (await requestDone(store.getAll())) as WallpaperRecord[];
      return records[0] ?? null;
    });
  } catch {
    return null;
  }
}

/** 写入新壁纸，并在同一事务里删掉其他记录，避免孤儿 blob。 */
export async function writeWallpaper(record: WallpaperRecord): Promise<void> {
  await withStore("readwrite", async (store) => {
    await requestDone(store.put(record));
    const keys = await requestDone(store.getAllKeys());
    for (const key of keys) {
      if (String(key) !== record.id) await requestDone(store.delete(key));
    }
  });
}

export async function deleteWallpaper(id?: string): Promise<void> {
  await withStore("readwrite", async (store) => {
    if (id) {
      await requestDone(store.delete(id));
      return;
    }
    await requestDone(store.clear());
  });
}
