import { checkPermissions, requestPermissions, scan, Format } from "@tauri-apps/plugin-barcode-scanner";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { BaseDirectory, exists, readTextFile, remove, rename, writeTextFile } from "@tauri-apps/plugin-fs";

export const SYNC_FILE = "data.json";
const SYNC_FILE_TMP = "data.json.tmp";
export const SYNC_BASE_DIR = BaseDirectory.AppData;

export interface SyncProgress {
  (message: string, progress: number): void;
}

export interface SyncPayload {
  schemaVersion?: number;
  app?: string;
  exportedAt?: string;
  count?: number;
  conversations: unknown[];
}

/** Android Tauri 运行时才显示扫码入口。 */
export function isMobileRuntime(): boolean {
  const tauri = (window as unknown as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown });
  const isTauri = Boolean(tauri.__TAURI_INTERNALS__ || tauri.__TAURI__);
  return isTauri && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

export async function scanSyncUrl(): Promise<string> {
  let permission = await checkPermissions();
  if (permission !== "granted") {
    permission = await requestPermissions();
  }
  if (permission !== "granted") {
    throw new Error("相机权限未开启。请到系统设置 → 应用 → AI 记忆中枢 → 权限中允许相机，然后重试。");
  }
  const result = await scan({
    windowed: false,
    formats: [Format.QRCode],
  });
  const content = result?.content?.trim();
  if (!content) throw new Error("没有扫描到二维码内容。");
  if (!/^https?:\/\//i.test(content)) throw new Error("二维码不是有效的同步地址。");
  return content;
}

function isGzip(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

async function gunzip(bytes: Uint8Array): Promise<string> {
  if (!isGzip(bytes)) return new TextDecoder().decode(bytes);
  if (typeof DecompressionStream === "undefined") {
    throw new Error("当前系统 WebView 不支持 gzip 解压，请升级 Android System WebView。");
  }
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

/** 下载电脑端 /api/sync/export 的响应；兼容 gzip 与明文 JSON。 */
export async function downloadSyncPayload(url: string, onProgress: SyncProgress = () => {}): Promise<string> {
  onProgress("正在连接电脑端…", 0.15);
  const response = await tauriFetch(url, { method: "GET" });
  if (!response.ok) throw new Error(`电脑端返回 HTTP ${response.status}。`);
  onProgress("正在下载数据…", 0.45);
  const bytes = new Uint8Array(await response.arrayBuffer());
  onProgress("正在解压并校验…", 0.75);
  const text = await gunzip(bytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("下载内容不是有效 JSON，可能传输不完整。");
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as SyncPayload).conversations)) {
    throw new Error("数据格式不正确：缺少 conversations 数组。");
  }
  const payload = parsed as SyncPayload;
  if (payload.conversations.length === 0) throw new Error("电脑端返回的同步数据为空。");
  if (typeof payload.count === "number" && payload.count !== payload.conversations.length) {
    throw new Error("同步数据条数校验失败，请重新扫码。");
  }
  const expectedLength = Number(response.headers.get("x-uncompressed-length") ?? "");
  if (Number.isFinite(expectedLength) && expectedLength > 0) {
    const actualLength = new TextEncoder().encode(text).length;
    if (actualLength !== expectedLength) {
      throw new Error("同步数据长度校验失败，可能传输不完整，请重试。");
    }
  }
  onProgress(`正在保存 ${payload.conversations.length.toLocaleString()} 条对话…`, 0.9);
  await writeTextFile(SYNC_FILE_TMP, text, { baseDir: SYNC_BASE_DIR });
  try {
    // 首选原子替换，避免写入中断后留下半截 data.json。
    await rename(SYNC_FILE_TMP, SYNC_FILE, { oldPathBaseDir: SYNC_BASE_DIR, newPathBaseDir: SYNC_BASE_DIR });
  } catch {
    try {
      await remove(SYNC_FILE, { baseDir: SYNC_BASE_DIR });
    } catch {
      // 文件不存在时忽略。
    }
    await rename(SYNC_FILE_TMP, SYNC_FILE, { oldPathBaseDir: SYNC_BASE_DIR, newPathBaseDir: SYNC_BASE_DIR });
  }
  onProgress("同步完成", 1);
  return text;
}

/** 手机启动时读取沙盒中的 data.json；没有则返回 null。 */
export async function readStoredSync(): Promise<string | null> {
  try {
    if (!(await exists(SYNC_FILE, { baseDir: SYNC_BASE_DIR }))) return null;
    return await readTextFile(SYNC_FILE, { baseDir: SYNC_BASE_DIR });
  } catch {
    return null;
  }
}

/**
 * 在 Worker 里解析 40MB 级 JSON，避免主线程长时间白屏。
 * 使用 Blob Worker，避免 file:// 单文件构建还要额外请求 worker.js。
 */
export function parseJsonOffMainThread(text: string): Promise<unknown> {
  if (typeof Worker === "undefined") {
    return new Promise((resolve, reject) => {
      const run = () => {
        try {
          resolve(JSON.parse(text));
        } catch (error) {
          reject(error);
        }
      };
      if ("requestIdleCallback" in window) {
        (window as Window & { requestIdleCallback: (cb: () => void) => number }).requestIdleCallback(run);
      } else {
        setTimeout(run, 0);
      }
    });
  }

  const source = `
    self.onmessage = (event) => {
      try {
        const value = JSON.parse(event.data);
        self.postMessage({ ok: true, value });
      } catch (error) {
        self.postMessage({ ok: false, error: String(error && error.message || error) });
      }
    };
  `;
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  return new Promise((resolve, reject) => {
    const worker = new Worker(url);
    const cleanup = () => {
      worker.terminate();
      URL.revokeObjectURL(url);
    };
    worker.onmessage = (event: MessageEvent<{ ok: boolean; value?: unknown; error?: string }>) => {
      cleanup();
      if (event.data.ok) resolve(event.data.value);
      else reject(new Error(event.data.error ?? "JSON 解析失败"));
    };
    worker.onerror = (event) => {
      cleanup();
      reject(new Error(event.message || "JSON Worker 解析失败"));
    };
    worker.postMessage(text);
  });
}

/** 在浏览器空闲帧执行重活；没有 requestIdleCallback 时退化为 setTimeout。 */
export function whenIdle<T>(task: () => T, timeout = 1500): Promise<T> {
  return new Promise((resolve, reject) => {
    const run = () => {
      try {
        resolve(task());
      } catch (error) {
        reject(error);
      }
    };
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number })
      .requestIdleCallback;
    if (idle) idle(run, { timeout });
    else setTimeout(run, 0);
  });
}
