import type { UniversalConversation } from "./types";

const DB_NAME = "ai-memory-v4";
const DB_VERSION = 1;
const STORE = "conversations";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "id" });
        store.createIndex("updatedAt", "updatedAt");
        store.createIndex("createdAt", "createdAt");
        store.createIndex("source", "source");
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("无法打开本地数据库"));
  });
  return dbPromise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("本地数据库操作失败"));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("本地数据库事务失败"));
    tx.onabort = () => reject(tx.error ?? new Error("本地数据库事务中止"));
  });
}

export async function listConversations(): Promise<UniversalConversation[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE, "readonly");
  const done = transactionDone(tx);
  const store = tx.objectStore(STORE);
  const all = await requestResult(store.getAll() as IDBRequest<UniversalConversation[]>);
  await done;
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getConversation(id: string): Promise<UniversalConversation | undefined> {
  const db = await openDatabase();
  const tx = db.transaction(STORE, "readonly");
  const done = transactionDone(tx);
  const store = tx.objectStore(STORE);
  const value = await requestResult(store.get(id) as IDBRequest<UniversalConversation | undefined>);
  await done;
  return value;
}

export async function putConversation(conversation: UniversalConversation): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE, "readwrite");
  const done = transactionDone(tx);
  tx.objectStore(STORE).put(conversation);
  await done;
}

export async function putConversations(conversations: UniversalConversation[]): Promise<void> {
  if (conversations.length === 0) return;
  const db = await openDatabase();
  const tx = db.transaction(STORE, "readwrite");
  const done = transactionDone(tx);
  const store = tx.objectStore(STORE);
  for (const conversation of conversations) store.put(conversation);
  await done;
}

export async function deleteConversation(id: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE, "readwrite");
  const done = transactionDone(tx);
  tx.objectStore(STORE).delete(id);
  await done;
}

export async function clearConversations(): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE, "readwrite");
  const done = transactionDone(tx);
  tx.objectStore(STORE).clear();
  await done;
}

export async function countConversations(): Promise<number> {
  const db = await openDatabase();
  const tx = db.transaction(STORE, "readonly");
  const done = transactionDone(tx);
  const count = await requestResult(tx.objectStore(STORE).count());
  await done;
  return count;
}
