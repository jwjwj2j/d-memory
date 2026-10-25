import browser from "webextension-polyfill";

/**
 * 在 Popup（文档上下文）里触发下载。
 *
 * MV3 的 Service Worker 不支持 URL.createObjectURL，所以导出必须留在
 * 有 DOM 的上下文执行；本文件只在 Popup 中使用。
 */
export async function downloadBlob(blob: Blob, filename: string): Promise<void> {
  const url = URL.createObjectURL(blob);
  try {
    await browser.downloads.download({
      url,
      filename,
      saveAs: false,
    });
  } finally {
    // 给下载器留出读取 blob 的时间，再回收
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
