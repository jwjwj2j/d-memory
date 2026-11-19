/** 只允许 http(s)；其他 scheme 一律不交给系统打开器。 */
export function safeExternalUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** 系统浏览器打开；Tauri 走 shell 插件，浏览器走 window.open。 */
export async function openExternalUrl(raw: string): Promise<boolean> {
  const url = safeExternalUrl(raw);
  if (!url) return false;
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    try {
      const shell = (await import("@tauri-apps/plugin-shell")) as { open: (target: string) => Promise<void> };
      await shell.open(url);
      return true;
    } catch {
      // 插件不可用时回退 WebView 新窗口。
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
  return true;
}
