/**
 * 超长 JSON 的解析工具：大文件放到 Blob Worker 里解析，避免主线程白屏。
 * 供数据层（database.json）与导入链路（平台导出大文件）共用。
 */

/** 超过这个字符数才值得启动 Worker；small file 直接同步解析更快。 */
export const OFF_MAIN_THREAD_THRESHOLD = 600_000;

export function parseJsonOffMainThread<T>(raw: string): Promise<T> {
  if (raw.length < OFF_MAIN_THREAD_THRESHOLD || typeof Worker === "undefined") {
    // 用 Promise 包一层：同步 JSON.parse 抛错时也走 reject，调用方 .catch 才可靠。
    return new Promise<T>((resolve, reject) => {
      try {
        resolve(JSON.parse(raw) as T);
      } catch (error) {
        reject(error);
      }
    });
  }
  return new Promise<T>((resolve, reject) => {
    const workerSource = `self.onmessage = (event) => {
      try { self.postMessage({ ok: true, value: JSON.parse(event.data) }); }
      catch (error) { self.postMessage({ ok: false, error: String((error && error.message) || error) }); }
    };`;
    const url = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
    const holder: { worker?: Worker } = {};
    try {
      holder.worker = new Worker(url);
    } catch (error) {
      URL.revokeObjectURL(url);
      reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    const worker = holder.worker;
    if (!worker) {
      URL.revokeObjectURL(url);
      reject(new Error("无法启动后台解析线程"));
      return;
    }
    let settled = false;
    const cleanup = (): void => {
      worker.terminate();
      URL.revokeObjectURL(url);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("解析数据超时"));
    }, 30_000);
    const finish = (run: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      run();
    };
    worker.onmessage = (event: MessageEvent<{ ok: boolean; value?: T; error?: string }>) => {
      if (event.data.ok && event.data.value !== undefined) {
        finish(() => resolve(event.data.value as T));
      } else {
        finish(() => reject(new Error(event.data.error ?? "JSON 解析失败")));
      }
    };
    worker.onerror = (event) => {
      finish(() => reject(new Error(event.message || "JSON 解析失败")));
    };
    worker.onmessageerror = () => {
      finish(() => reject(new Error("解析数据失败：结果无法回传主线程")));
    };
    worker.postMessage(raw);
  });
}
