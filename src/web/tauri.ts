import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

export type NativeSaveOutcome = "saved" | "cancelled" | "unsupported";

interface TauriDialogFilter {
  name: string;
  extensions: string[];
}

function hasTauriRuntime(): boolean {
  return Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
}

export function isTauriRuntime(): boolean {
  return hasTauriRuntime();
}

/** 调用 Rust command；仅 Tauri 窗口可用。 */
export async function tauriInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!hasTauriRuntime()) throw new Error("当前不是 Tauri 桌面环境");
  return (await invoke(command, args)) as T;
}

/** 订阅 Rust 事件，返回取消订阅函数。 */
export async function listenTauriEvent<T>(
  eventName: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  if (!hasTauriRuntime()) return () => {};
  const unlisten = await listen<T>(eventName, (event) => handler(event.payload));
  return typeof unlisten === "function" ? unlisten : () => {};
}

export function setupTauriBridge(onImport: () => void): boolean {
  if (!hasTauriRuntime()) return false;
  document.addEventListener("contextmenu", (event) => event.preventDefault());
  document.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    const devtoolsShortcut =
      event.key === "F12" ||
      (event.ctrlKey && event.shiftKey && ["i", "j", "c"].includes(key)) ||
      (event.ctrlKey && key === "u");
    if (devtoolsShortcut) event.preventDefault();
  });
  void listen("companion-import", () => onImport());
  return true;
}

/** Tauri 原生保存；浏览器返回 unsupported，由调用方回退到 Blob 下载。 */
export async function saveNativeFile(
  contents: Uint8Array,
  defaultPath: string,
  filters: TauriDialogFilter[],
): Promise<NativeSaveOutcome> {
  if (!hasTauriRuntime()) return "unsupported";
  try {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { writeFile } = await import("@tauri-apps/plugin-fs");
    const path = await save({ defaultPath, filters });
    if (!path) return "cancelled";
    await writeFile(path, contents);
    return "saved";
  } catch (error) {
    console.warn("[native-save] unavailable", error);
    return "unsupported";
  }
}

/** 无边框窗口的自绘窗口按钮：仅在 Tauri 中接管最小化/最大化/关闭。 */
export async function setupWindowChrome(): Promise<boolean> {
  if (!hasTauriRuntime()) return false;
  let win;
  try {
    win = getCurrentWindow();
  } catch {
    return false;
  }
  document.documentElement.classList.add("tauri-runtime");
  const controls = document.querySelector<HTMLElement>("#window-controls");
  if (!controls) return true;
  const maximize = controls.querySelector<HTMLButtonElement>('[data-window-action="maximize"]');
  const syncMaximized = async () => {
    if (!maximize) return;
    const maximized = await win.isMaximized();
    maximize.dataset.maximized = String(Boolean(maximized));
    maximize.setAttribute("aria-label", maximized ? "还原窗口" : "最大化窗口");
  };
  controls.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-window-action]");
    if (!button) return;
    if (button.dataset.windowAction === "minimize") void win.minimize();
    if (button.dataset.windowAction === "maximize") void win.toggleMaximize().then(syncMaximized);
    if (button.dataset.windowAction === "close") void win.close();
  });
  void win.onResized(() => void syncMaximized());
  void syncMaximized();
  return true;
}

/** 数据同步完成通知：Tauri 走原生插件，浏览器走 Web Notification。 */
export async function notifyDesktop(title: string, body: string): Promise<boolean> {
  if (hasTauriRuntime()) {
    try {
      const notification = await import("@tauri-apps/plugin-notification");
      let granted = await notification.isPermissionGranted();
      if (!granted) granted = (await notification.requestPermission()) === "granted";
      if (granted) {
        notification.sendNotification({ title, body });
        return true;
      }
    } catch (error) {
      console.warn("[notify] Tauri 通知不可用", error);
    }
  }
  try {
    if (!("Notification" in window)) return false;
    let permission = Notification.permission;
    if (permission === "default") permission = await Notification.requestPermission();
    if (permission !== "granted") return false;
    new Notification(title, { body });
    return true;
  } catch {
    return false;
  }
}

export async function pickDirectory(): Promise<string | null> {
  const dialog = await import("@tauri-apps/plugin-dialog");
  const selected = await dialog.open({ directory: true, multiple: false });
  return typeof selected === "string" ? selected : null;
}

export async function pickSavePath(
  defaultPath: string,
  filters: Array<{ name: string; extensions: string[] }> = [{ name: "ZIP", extensions: ["zip"] }],
): Promise<string | null> {
  const dialog = await import("@tauri-apps/plugin-dialog");
  const selected = await dialog.save({ defaultPath, filters });
  return typeof selected === "string" ? selected : null;
}

/**
 * 用系统文件管理器打开本地目录。
 *
 * 不能用 `@tauri-apps/plugin-shell` 的 `open`：它的作用域校验只认
 * `mailto:`/`tel:`/`http(s):`，传 `C:\...` 会直接报
 * `failed regex validation ^((mailto:\w+)|(tel:\w+)|(https?://\w+)).+`。
 * 因此改走 Rust 侧 `open_path`（explorer / open / xdg-open）。
 */
export async function openLocalPath(path: string): Promise<void> {
  try {
    await invoke("open_path", { path });
  } catch (error) {
    // 浏览器环境没有 Tauri IPC，退化成复制路径提示由调用方处理。
    if (isTauriRuntime()) throw error;
  }
}
