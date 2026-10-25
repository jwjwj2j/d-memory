/**
 * Tauri 运行时增强：
 * - 禁用右键菜单与 F12 / Ctrl+Shift+I/J/C / Ctrl+U；
 * - 监听 Rust 本地中转发出的 companion-import 事件，自动同步到网页数据层；
 * - 批量导出时使用原生保存对话框与 fs 写入（浏览器环境自动降级为下载）。
 *
 * 浏览器里 __TAURI__ 不存在，本模块会完全跳过，不影响网页版。
 */

interface TauriEventApi {
  listen?: (
    event: string,
    handler: (event: { payload: unknown }) => void,
  ) => Promise<unknown>;
}

interface TauriCoreApi {
  invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
}

interface TauriDialogFilter {
  name: string;
  extensions: string[];
}

interface TauriDialogApi {
  save?: (options: {
    defaultPath?: string;
    filters?: TauriDialogFilter[];
  }) => Promise<string | null>;
}

interface TauriFsApi {
  writeFile?: (path: string, contents: Uint8Array) => Promise<void>;
}

interface TauriWindowHandle {
  minimize?: () => Promise<void>;
  toggleMaximize?: () => Promise<void>;
  close?: () => Promise<void>;
  isMaximized?: () => Promise<boolean>;
  onResized?: (handler: () => void) => Promise<unknown>;
}

interface TauriWindowApi {
  getCurrentWindow?: () => TauriWindowHandle;
}

interface TauriNotificationApi {
  isPermissionGranted?: () => Promise<boolean>;
  requestPermission?: () => Promise<string>;
  sendNotification?: (options: { title: string; body?: string }) => void;
}

interface TauriGlobal {
  core?: TauriCoreApi;
  event?: TauriEventApi;
  dialog?: TauriDialogApi;
  fs?: TauriFsApi;
  window?: TauriWindowApi;
  notification?: TauriNotificationApi;
}

export type NativeSaveOutcome = "saved" | "cancelled" | "unsupported";

function tauriGlobal(): TauriGlobal | undefined {
  return (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__;
}

export function isTauriRuntime(): boolean {
  return Boolean(tauriGlobal());
}

/** 调用 Rust command；仅 Tauri 窗口可用。 */
export async function tauriInvoke<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const invoke = tauriGlobal()?.core?.invoke;
  if (!invoke) throw new Error("当前不是 Tauri 桌面环境");
  return (await invoke(command, args)) as T;
}

/** 订阅 Rust 事件，返回取消订阅函数。 */
export async function listenTauriEvent<T>(
  eventName: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  const listen = tauriGlobal()?.event?.listen;
  if (!listen) return () => {};
  const unlisten = await listen(eventName, (event) => {
    handler(event.payload as T);
  });
  return typeof unlisten === "function" ? (unlisten as () => void) : () => {};
}

export function setupTauriBridge(onImport: () => void): boolean {
  const tauri = tauriGlobal();
  if (!tauri?.event?.listen) return false;

  document.addEventListener("contextmenu", (event) => event.preventDefault());
  document.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    const devtoolsShortcut =
      event.key === "F12" ||
      (event.ctrlKey && event.shiftKey && ["i", "j", "c"].includes(key)) ||
      (event.ctrlKey && key === "u");
    if (devtoolsShortcut) event.preventDefault();
  });

  void tauri.event.listen("companion-import", onImport);
  return true;
}

/**
 * Tauri 原生保存。仅在窗口注入了 __TAURI__.dialog/fs 时生效；
 * 浏览器返回 unsupported，由调用方回退到 Blob 下载。
 */
export async function saveNativeFile(
  contents: Uint8Array,
  defaultPath: string,
  filters: TauriDialogFilter[],
): Promise<NativeSaveOutcome> {
  const tauri = tauriGlobal();
  if (!tauri?.dialog?.save || !tauri?.fs?.writeFile) return "unsupported";

  const path = await tauri.dialog.save({ defaultPath, filters });
  if (!path) return "cancelled";
  await tauri.fs.writeFile(path, contents);
  return "saved";
}

/** 无边框窗口的自绘窗口按钮：仅在 Tauri 中接管最小化/最大化/关闭。 */
export async function setupWindowChrome(): Promise<boolean> {
  let win = tauriGlobal()?.window?.getCurrentWindow?.();
  if (!win) {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      win = getCurrentWindow();
    } catch {
      return false;
    }
  }
  if (!win) return false;
  document.documentElement.classList.add("tauri-runtime");

  const controls = document.querySelector<HTMLElement>("#window-controls");
  if (!controls) return true;
  const maximize = controls.querySelector<HTMLButtonElement>('[data-window-action="maximize"]');

  const syncMaximized = async () => {
    if (!maximize || !win.isMaximized) return;
    const maximized = await win.isMaximized();
    maximize.dataset.maximized = String(Boolean(maximized));
    maximize.setAttribute("aria-label", maximized ? "还原窗口" : "最大化窗口");
  };

  controls.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-window-action]");
    if (!button) return;
    const action = button.dataset.windowAction;
    if (action === "minimize") void win.minimize?.();
    if (action === "maximize") {
      void win.toggleMaximize?.().then(syncMaximized);
    }
    if (action === "close") void win.close?.();
  });

  if (win.onResized) void win.onResized(() => void syncMaximized());
  void syncMaximized();
  return true;
}

/** 数据同步完成通知：Tauri 走原生插件，浏览器走 Web Notification。 */
export async function notifyDesktop(title: string, body: string): Promise<boolean> {
  if (isTauriRuntime()) {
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

export async function openLocalPath(path: string): Promise<void> {
  const shell = await import("@tauri-apps/plugin-shell");
  await shell.open(path);
}
