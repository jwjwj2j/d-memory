/**
 * 移动 shell：只负责 chrome（顶栏、底部导航的归属、外框与 composer 外框）。
 *
 * 共享 slot（会话 store / 流式 / 消息 HTML / 代码块 / 引用）都不在这里，
 * 消息内容仍由 chat-area 的 messageHtml 唯一渲染。
 */
import { TITLE_WRAP_HTML, readToggleButton, type ShellChromeState } from "./chrome";

export const SHELL_KIND = "mobile" as const;

/**
 * 把 #app 切到移动壳。
 * 同时打开 `data-mobile-chat="doubao"`——它已降级为**样式迁移开关**：
 * 只用于豆包式排版规则，不再参与结构判定（结构只看 data-shell）。
 */
export function applyShell(): void {
  const app = document.getElementById("app");
  if (!app) return;
  app.dataset.shell = SHELL_KIND;
  // 镜像到 html：移动/桌面的历史规则块用 :where(html[data-shell]) 隔离，
  // 这样 Tauri 窄窗不会命中移动端布局。
  document.documentElement.dataset.shell = SHELL_KIND;
  app.dataset.mobileChat = "doubao";
  delete app.dataset.compact;
}

/** 移动端顶栏：☰ / 标题 / 阅读 / ＋（导出等桌面 chrome 不渲染）。 */
export function renderChrome(state: ShellChromeState): string {
  return `<header class="conversation-head">
      <button class="mobile-header-btn mobile-read-back" type="button" data-action="exit-read-mode" title="返回对话" aria-label="返回对话">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>
      </button>
      <button class="mobile-header-btn drawer-open-btn" type="button" data-action="open-drawer" title="历史记录" aria-label="历史记录"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/></svg></button>
      ${TITLE_WRAP_HTML(state)}
      <div class="conversation-head-actions">
        <button class="mobile-header-btn" type="button" data-action="open-conversation-settings" title="本对话参数" aria-label="本对话参数"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M1 14h6"/><path d="M9 8h6"/><path d="M17 16h6"/></svg></button>
        ${readToggleButton(state, "mobile-header-btn mobile-read-toggle")}
        <button class="mobile-header-btn" type="button" data-action="mobile-new-chat" title="新建对话" aria-label="新建对话"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg></button>
        <span class="context-badge !rounded-md !border-0 !bg-white/[0.04] !px-2 !py-1 !text-[9px] !tracking-[0.08em] !text-muted-foreground/70" data-context-badge hidden>CONTEXT · 10 MSG</span>
        <button class="mobile-header-btn mobile-read-toc" type="button" data-action="toggle-read-toc" title="目录" aria-label="目录" aria-expanded="false">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/></svg>
        </button>
      </div>
    </header>`;
}
