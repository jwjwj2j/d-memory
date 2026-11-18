/**
 * Android 壳层桥：对应 MainActivity.kt 里注册的 `AndroidBackup` 对象。
 * 只在 Tauri Android 运行时存在；桌面端 / 浏览器下所有调用都安全降级。
 */
interface AndroidBackupApi {
  saveToDownloads(sourcePath: string, fileName: string): string;
  shareFile(sourcePath: string, fileName: string, mimeType: string): string;
  pickFile(): string;
  setStatusBarLight?(light: boolean): void;
  getStatusBarHeight?(): number;
  getNavigationBarHeight?(): number;
}

export interface BridgeResult {
  ok: boolean;
  message: string;
}

declare global {
  interface Window {
    AndroidBackup?: AndroidBackupApi;
    __onAndroidBackupPicked?: (path: string, name: string) => void;
    /** 壳层通过 ime/system-bar insets 回调（单位：物理 px）。 */
    __onAndroidInsets?: (safeTopPx: number, keyboardPx: number) => void;
  }
}

/** Android 壳层是否可用（有桥 = 安卓 WebView）。 */
export function hasAndroidBackupBridge(): boolean {
  return typeof window !== "undefined" && typeof window.AndroidBackup?.saveToDownloads === "function";
}

function splitResult(raw: unknown): BridgeResult {
  const text = typeof raw === "string" ? raw : "";
  if (!text) return { ok: false, message: "安卓端没有返回结果" };
  if (text.startsWith("ERR:")) return { ok: false, message: text.slice(4) || "操作失败" };
  return { ok: true, message: text };
}

/** 一键备份到手机「下载/AI记忆中枢」。 */
export function saveBackupToDownloads(sourcePath: string, fileName: string): BridgeResult {
  if (!hasAndroidBackupBridge()) return { ok: false, message: "当前不是安卓环境" };
  try {
    return splitResult(window.AndroidBackup?.saveToDownloads(sourcePath, fileName));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

/** 调起系统分享面板（可发微信 / QQ / 邮件）。 */
export function shareBackupFile(sourcePath: string, fileName: string, mimeType = "application/zip"): BridgeResult {
  if (!hasAndroidBackupBridge()) return { ok: false, message: "当前不是安卓环境" };
  try {
    return splitResult(window.AndroidBackup?.shareFile(sourcePath, fileName, mimeType));
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

/** 让状态栏文字颜色跟随主题（亮色主题用深色图标，暗色主题用浅色图标）。 */
export function setStatusBarLight(light: boolean): void {
  if (!hasAndroidBackupBridge()) return;
  try {
    window.AndroidBackup?.setStatusBarLight?.(light);
  } catch {
    // 桥不可用不影响主题切换
  }
}

/**
 * 状态栏占用的高度（CSS px）。Android WebView 的 env(safe-area-inset-top) 恒为 0，
 * 沉浸式后必须自己补；桥不可用时返回 0。
 */
export function statusBarHeightCss(): number {
  if (!hasAndroidBackupBridge()) return 0;
  try {
    const px = window.AndroidBackup?.getStatusBarHeight?.() ?? 0;
    if (!px) return 0;
    const dpr = window.devicePixelRatio || 1;
    return Math.round((px / dpr) * 100) / 100;
  } catch {
    return 0;
  }
}

/**
 * 导航栏占用的高度（CSS px）。壳层的 inset 回调可能在页面加载完成前触发，
 * 那次写入会随文档替换丢失，冷启动时 --safe-bottom 会停在 0（底部导航压到手势条）。
 * 启动时主动拉一次，桥不可用时返回 0。
 */
export function navigationBarHeightCss(): number {
  if (!hasAndroidBackupBridge()) return 0;
  try {
    const px = window.AndroidBackup?.getNavigationBarHeight?.() ?? 0;
    if (!px) return 0;
    const dpr = window.devicePixelRatio || 1;
    return Math.round((px / dpr) * 100) / 100;
  } catch {
    return 0;
  }
}

/**
 * 打开系统文件选择器（SAF）挑备份文件，壳层会把文件拷到缓存目录后回调路径。
 * 用户取消 / 超时返回 null。
 */
export function pickBackupFile(timeoutMs = 180_000): Promise<{ path: string; name: string } | null> {
  return new Promise((resolve) => {
    if (!hasAndroidBackupBridge()) {
      resolve(null);
      return;
    }
    let settled = false;
    let timer: number | undefined;
    const finish = (value: { path: string; name: string } | null) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      delete window.__onAndroidBackupPicked;
      resolve(value);
    };
    timer = window.setTimeout(() => finish(null), timeoutMs);
    window.__onAndroidBackupPicked = (path, name) => {
      finish(path ? { path, name } : null);
    };
    try {
      const result = splitResult(window.AndroidBackup?.pickFile());
      if (!result.ok) finish(null);
    } catch {
      finish(null);
    }
  });
}
