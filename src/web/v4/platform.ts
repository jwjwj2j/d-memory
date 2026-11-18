/**
 * 平台判定与 shell 断点监听。
 *
 * 平台优先：Android 壳走 mobile shell；Tauri 桌面永远 desktop shell；纯 Web 才按视口
 * 宽度在 mobile / desktop 之间切换。启动时判定一次，之后监听断点（防抖 120ms）。
 */

export type ShellKind = "mobile" | "desktop";

export const MOBILE_SHELL_MAX_WIDTH = 768;

/** 断点抖动（滚动条出现/消失、软键盘）会连续触发 change，合并成一次换壳。 */
const SHELL_SWITCH_DEBOUNCE_MS = 120;

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Android 壳同样是 Tauri 运行时，但按 spec 必须走移动 shell。
 * 以 UA 区分「Tauri 桌面」与「Tauri Android」，避免桌面优先规则把安卓也判成桌面。
 */
export function isAndroidApp(): boolean {
  if (!isTauri()) return false;
  return typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
}

function matchMobileViewport(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(`(max-width: ${MOBILE_SHELL_MAX_WIDTH}px)`).matches;
}

export function resolveInitialShell(): ShellKind {
  if (isAndroidApp()) return "mobile";
  if (isTauri()) return "desktop";
  return matchMobileViewport() ? "mobile" : "desktop";
}

/**
 * 监听断点并回调新的 shell。Tauri（含 Android 壳）不换壳：Android 固定 mobile、
 * 桌面固定 desktop，返回空清理函数。回调只在 shell 真正变化时触发。
 */
export function watchShell(onChange: (kind: ShellKind) => void): () => void {
  if (isTauri() || typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => undefined;
  }
  const query = window.matchMedia(`(max-width: ${MOBILE_SHELL_MAX_WIDTH}px)`);
  let current = resolveInitialShell();
  let timer = 0;
  const handler = (): void => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const next = matchMobileViewport() ? "mobile" : "desktop";
      if (next === current) return;
      current = next;
      onChange(next);
    }, SHELL_SWITCH_DEBOUNCE_MS);
  };
  query.addEventListener("change", handler);
  return () => {
    window.clearTimeout(timer);
    query.removeEventListener("change", handler);
  };
}
