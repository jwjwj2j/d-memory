/**
 * Shell 路由：按平台选一套 chrome，共享 slot 不参与换壳。
 *
 * 换壳只调用 `applyShell` + 替换顶栏（`renderChrome`），
 * 不重新 bindEvents，也不重建消息列表。
 */
import type { ShellKind } from "../platform";
import { readChromeState, type ShellChromeState } from "./chrome";
import * as desktop from "./desktop";
import * as mobile from "./mobile";

export type { ShellChromeState } from "./chrome";
export { readChromeState } from "./chrome";

export function applyShell(kind: ShellKind): void {
  (kind === "mobile" ? mobile : desktop).applyShell();
}

export function renderChrome(kind: ShellKind, state: ShellChromeState): string {
  return kind === "mobile" ? mobile.renderChrome(state) : desktop.renderChrome(state);
}

/** 换壳时从旧顶栏读回文案，保证标题/元信息/徽标不丢。 */
export function carryChromeState(header: Element, readMode: boolean): ShellChromeState {
  return readChromeState(header, readMode);
}
