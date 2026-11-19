const DB_NAME = "ai-memory-wallpaper";
const DB_VERSION = 2;
const STORE_NAME = "wallpapers";
const THUMB_STORE_NAME = "thumbs";

export interface WallpaperRecord {
  id: string;
  name: string;
  mime: string;
  width: number;
  height: number;
  createdAt: number;
  blob: Blob;
  /** 320px 长边缩略图；旧 v1 记录可能没有，由 listWallpaperThumbs 触发补生成。 */
  thumb?: Blob;
}

export interface WallpaperThumb {
  id: string;
  name: string;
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
  return new WallpaperStoreError("unavailable", "壁纸库暂时不可用，已回退到内置壁纸", { cause: error });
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

/** 打开独立壁纸库；不触碰 ai-memory-v4。v2 增加只读缩略图仓。 */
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
      if (!db.objectStoreNames.contains(THUMB_STORE_NAME)) {
        db.createObjectStore(THUMB_STORE_NAME, { keyPath: "id" });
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

async function withStores<T>(
  mode: IDBTransactionMode,
  run: (wallpapers: IDBObjectStore, thumbs: IDBObjectStore, tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  const db = await openWallpaperDb();
  try {
    const tx = db.transaction([STORE_NAME, THUMB_STORE_NAME], mode);
    const result = await run(tx.objectStore(STORE_NAME), tx.objectStore(THUMB_STORE_NAME), tx);
    await txDone(tx);
    return result;
  } catch (error) {
    throw error instanceof WallpaperStoreError ? error : storeError(error);
  } finally {
    db.close();
  }
}

function toThumb(record: WallpaperRecord): WallpaperThumb | null {
  if (!record.thumb) return null;
  return {
    id: record.id,
    name: record.name,
    width: record.width,
    height: record.height,
    createdAt: record.createdAt,
    blob: record.thumb,
  };
}

/** 按 id 读取完整记录；不传 id 时取最新一条（兼容旧调用）。 */
export async function readWallpaper(id?: string): Promise<WallpaperRecord | null> {
  try {
    return await withStores("readonly", async (store) => {
      if (id) return ((await requestDone(store.get(id))) as WallpaperRecord | undefined) ?? null;
      const records = (await requestDone(store.getAll())) as WallpaperRecord[];
      return records.sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
    });
  } catch {
    return null;
  }
}

/** 写入/更新一条壁纸；不再删除其他记录。 */
export async function writeWallpaper(record: WallpaperRecord): Promise<void> {
  await withStores("readwrite", async (store, thumbStore) => {
    await requestDone(store.put(record));
    const thumb = toThumb(record);
    if (thumb) await requestDone(thumbStore.put(thumb));
  });
}

/** 只更新缩略图仓；旧 v1 记录首次进入设置页时补生成。 */
export async function writeWallpaperThumb(thumb: WallpaperThumb): Promise<void> {
  await withStores("readwrite", async (_store, thumbStore) => {
    await requestDone(thumbStore.put(thumb));
  });
}

/** 设置页网格只读缩略图，避免把 24 张全图 blob 全读进内存。 */
export async function listWallpaperThumbs(): Promise<WallpaperThumb[]> {
  try {
    return await withStores("readonly", async (_store, thumbStore) => {
      const thumbs = (await requestDone(thumbStore.getAll())) as WallpaperThumb[];
      return thumbs.sort((a, b) => a.createdAt - b.createdAt);
    });
  } catch {
    return [];
  }
}

/** 迁移/补缩略图时用：拿到全部 id 和完整记录。 */
export async function listWallpaperRecords(): Promise<WallpaperRecord[]> {
  try {
    return await withStores("readonly", async (store) => {
      const records = (await requestDone(store.getAll())) as WallpaperRecord[];
      return records.sort((a, b) => a.createdAt - b.createdAt);
    });
  } catch {
    return [];
  }
}

export async function deleteWallpaper(id?: string): Promise<void> {
  await withStores("readwrite", async (store, thumbStore) => {
    if (id) {
      await requestDone(store.delete(id));
      await requestDone(thumbStore.delete(id));
      return;
    }
    await requestDone(store.clear());
    await requestDone(thumbStore.clear());
  });
}
