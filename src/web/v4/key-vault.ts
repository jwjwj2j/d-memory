import type { ApiKeyVault } from "./settings-security";

/**
 * Web 端密钥仓：IndexedDB 里保存一把 non-extractable AES-GCM 主密钥，
 * API Key 只以密文落库。主密钥无法被导出，同源脚本即使读到数据库也拿不到明文。
 * 原生端仍走 Rust 加密 config，不使用本模块。
 */
const DB_NAME = "ai-memory-v4-secure";
const DB_VERSION = 1;
const STORE_NAME = "vault";
const MASTER_KEY_ID = "master-key";
const DATA_ID = "api-keys";
const LEGACY_SESSION_KEY = "ai-memory-v4-api-keys";

interface EncryptedRecord {
  iv: Uint8Array<ArrayBuffer>;
  cipher: ArrayBuffer;
  updatedAt: number;
}

let memoryVault: ApiKeyVault = {};
let memoryLoaded = false;
let dbPromise: Promise<IDBDatabase> | null = null;

function hasEncryptedVault(): boolean {
  return typeof indexedDB !== "undefined" && Boolean(globalThis.crypto?.subtle);
}

export function isEncryptedVaultAvailable(): boolean {
  return hasEncryptedVault();
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("无法打开密钥仓"));
    request.onblocked = () => reject(new Error("密钥仓被其他标签页占用"));
  });
  return dbPromise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("密钥仓读写失败"));
  });
}

async function readRecord<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  const transaction = db.transaction(STORE_NAME, "readonly");
  return requestResult(transaction.objectStore(STORE_NAME).get(key) as IDBRequest<T | undefined>);
}

async function writeRecord(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  const transaction = db.transaction(STORE_NAME, "readwrite");
  await requestResult(transaction.objectStore(STORE_NAME).put(value, key));
}

async function ensureMasterKey(db: IDBDatabase): Promise<CryptoKey> {
  const existing = await readRecord<CryptoKey>(db, MASTER_KEY_ID);
  if (existing) return existing;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await writeRecord(db, MASTER_KEY_ID, key);
  return key;
}

async function encryptVault(key: CryptoKey, vault: ApiKeyVault): Promise<EncryptedRecord> {
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(iv);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(vault)),
  );
  return { iv, cipher, updatedAt: Date.now() };
}

async function decryptVault(key: CryptoKey, record: EncryptedRecord): Promise<ApiKeyVault> {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: record.iv },
    key,
    record.cipher,
  );
  return parseApiKeyVault(JSON.parse(new TextDecoder().decode(plain)) as unknown);
  // 只保留 shape 合法的字符串键值，损坏记录不会污染设置。
}

export function parseApiKeyVault(value: unknown): ApiKeyVault {
  if (!value || typeof value !== "object") return {};
  const vault: ApiKeyVault = {};
  for (const [id, key] of Object.entries(value as Record<string, unknown>)) {
    if (typeof key === "string" && key.trim()) vault[id] = key;
  }
  return vault;
}

function readLegacySessionVault(): ApiKeyVault {
  try {
    const raw = sessionStorage.getItem(LEGACY_SESSION_KEY);
    return raw ? parseApiKeyVault(JSON.parse(raw) as unknown) : {};
  } catch {
    return {};
  }
}

function clearLegacySessionVault(): void {
  try {
    sessionStorage.removeItem(LEGACY_SESSION_KEY);
  } catch {
    // 存储被禁用时忽略：旧键留着也不会再被读取。
  }
}

async function persistVault(vault: ApiKeyVault): Promise<void> {
  if (!hasEncryptedVault()) return;
  const db = await openDb();
  const key = await ensureMasterKey(db);
  await writeRecord(db, DATA_ID, await encryptVault(key, vault));
}

/**
 * 启动时调用一次：优先读 IndexedDB 密文；首次升级会把 sessionStorage 的旧 Key
 * 迁进密文仓并删除旧键。加密能力不可用时只保留本次会话内存，不回写明文。
 */
export async function loadEncryptedApiKeyVault(): Promise<ApiKeyVault> {
  if (memoryLoaded) return memoryVault;
  memoryLoaded = true;
  const legacy = readLegacySessionVault();
  if (!hasEncryptedVault()) {
    memoryVault = legacy;
    // 不能加密落库时，也不再让旧明文留在 sessionStorage。
    if (Object.keys(legacy).length > 0) clearLegacySessionVault();
    return memoryVault;
  }
  try {
    const db = await openDb();
    const key = await ensureMasterKey(db);
    const record = await readRecord<EncryptedRecord>(db, DATA_ID);
    const stored = record ? await decryptVault(key, record) : {};
    memoryVault = { ...stored, ...legacy };
    if (Object.keys(legacy).length > 0) {
      await persistVault(memoryVault);
      clearLegacySessionVault();
    }
    return memoryVault;
  } catch {
    // 密文仓损坏/被禁用时不阻塞启动；本次会话用旧 Key，但立刻清掉明文副本。
    memoryVault = legacy;
    if (Object.keys(legacy).length > 0) clearLegacySessionVault();
    return memoryVault;
  }
}

/** 写入是异步的：设置保存不等待磁盘，失败时至少内存里的 Key 仍可用。 */
export async function saveEncryptedApiKeyVault(vault: ApiKeyVault): Promise<void> {
  memoryVault = { ...vault };
  memoryLoaded = true;
  // 加密仓不可用时不写任何持久存储：Key 只活在本次会话内存里，刷新即失效。
  if (!hasEncryptedVault()) return;
  try {
    await persistVault(memoryVault);
  } catch {
    // 写入失败静默降级：不阻断设置保存，也不把明文写到 localStorage。
  }
}

export function getCachedApiKeyVault(): ApiKeyVault {
  return memoryVault;
}

/** 测试/登出用：清掉内存态；IndexedDB 记录保留，避免误删用户 Key。 */
export function resetApiKeyVaultCache(): void {
  memoryVault = {};
  memoryLoaded = false;
}
