import type { PromptTemplate, UniversalConversation } from "./types";

const DB_NAME = "ai-memory-v4";
const DB_VERSION = 3;
const STORE = "conversations";
const TEMPLATE_STORE = "prompt_templates";
const ATTACHMENT_STORE = "conversation_attachments";

/** 导入 ZIP 里的图片原图；与对话分开存，列表查询不会把大 Blob 一起读出来。 */
export interface StoredAttachment {
  key: string;
  name: string;
  size: number;
  mime: string;
  createdAt: number;
  blob: Blob;
}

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
      if (!db.objectStoreNames.contains(TEMPLATE_STORE)) {
        const templates = db.createObjectStore(TEMPLATE_STORE, { keyPath: "id" });
        templates.createIndex("createdAt", "createdAt");
      }
      if (!db.objectStoreNames.contains(ATTACHMENT_STORE)) {
        const attachments = db.createObjectStore(ATTACHMENT_STORE, { keyPath: "key" });
        attachments.createIndex("createdAt", "createdAt");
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

export async function putAttachment(attachment: StoredAttachment): Promise<void> {
  // 同一张图重复导入时直接复用，避免再次写入几百 MB Blob。
  const existing = await getAttachment(attachment.key);
  if (existing && existing.size === attachment.size) return;
  const db = await openDatabase();
  const tx = db.transaction(ATTACHMENT_STORE, "readwrite");
  const done = transactionDone(tx);
  tx.objectStore(ATTACHMENT_STORE).put(attachment);
  await done;
}

export async function getAttachment(key: string): Promise<StoredAttachment | undefined> {
  const db = await openDatabase();
  const tx = db.transaction(ATTACHMENT_STORE, "readonly");
  const done = transactionDone(tx);
  const value = await requestResult(
    tx.objectStore(ATTACHMENT_STORE).get(key) as IDBRequest<StoredAttachment | undefined>,
  );
  await done;
  return value;
}

export async function deleteAttachment(key: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(ATTACHMENT_STORE, "readwrite");
  const done = transactionDone(tx);
  tx.objectStore(ATTACHMENT_STORE).delete(key);
  await done;
}

/** 只取 key，不把几百 MB 的 Blob 读进内存。 */
export async function listAttachmentKeys(): Promise<string[]> {
  const db = await openDatabase();
  const tx = db.transaction(ATTACHMENT_STORE, "readonly");
  const done = transactionDone(tx);
  const keys = await requestResult(tx.objectStore(ATTACHMENT_STORE).getAllKeys());
  await done;
  return keys.map((key) => String(key));
}

/** 批量删除附件（未引用图片清理用），一次事务完成。 */
export async function deleteAttachments(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const db = await openDatabase();
  const tx = db.transaction(ATTACHMENT_STORE, "readwrite");
  const done = transactionDone(tx);
  const store = tx.objectStore(ATTACHMENT_STORE);
  for (const key of keys) store.delete(key);
  await done;
}

export async function clearAttachments(): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(ATTACHMENT_STORE, "readwrite");
  const done = transactionDone(tx);
  tx.objectStore(ATTACHMENT_STORE).clear();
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


export async function listPromptTemplates(): Promise<PromptTemplate[]> {
  const db = await openDatabase();
  const tx = db.transaction(TEMPLATE_STORE, "readonly");
  const done = transactionDone(tx);
  const all = await requestResult(tx.objectStore(TEMPLATE_STORE).getAll() as IDBRequest<PromptTemplate[]>);
  await done;
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function putPromptTemplate(template: PromptTemplate): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(TEMPLATE_STORE, "readwrite");
  const done = transactionDone(tx);
  tx.objectStore(TEMPLATE_STORE).put(template);
  await done;
}

export async function deletePromptTemplate(id: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(TEMPLATE_STORE, "readwrite");
  const done = transactionDone(tx);
  tx.objectStore(TEMPLATE_STORE).delete(id);
  await done;
}
