/**
 * 桌面 shell：只负责 chrome（三栏外框、标签栏/窗口控件的归属、顶栏、composer 外框）。
 *
 * Tauri 永远走这里：窄窗不换壳，只设置 `data-compact` 收窄留白并隐藏大纲。
 * 共享 slot 与消息渲染仍由 chat-area / composer 提供。
 */
import { TITLE_WRAP_HTML, type ShellChromeState } from "./chrome";

export const SHELL_KIND = "desktop" as const;

const COMPACT_MAX_WIDTH = 1024;

/** 把 #app 切到桌面壳；关闭移动端专属的整页 chrome，避免窄窗残留。 */
export function applyShell(): void {
  const app = document.getElementById("app");
  if (!app) return;
  app.dataset.shell = SHELL_KIND;
  // 与 #app 同步一份到 html，供 :where(html[data-shell]) 作用域隔离历史规则。
  document.documentElement.dataset.shell = SHELL_KIND;
  // 样式迁移开关只在移动壳开启；桌面不能命中豆包移动规则。
  delete app.dataset.mobileChat;
  // 移动视图路由只在移动壳有意义，清掉以免 data-mobile-view 规则误命中。
  delete app.dataset.mobileView;
  app.dataset.compact = String(
    typeof window !== "undefined" && window.matchMedia(`(max-width: ${COMPACT_MAX_WIDTH}px)`).matches,
  );
  document.getElementById("mobile-home")?.setAttribute("hidden", "");
  document.getElementById("mobile-settings")?.setAttribute("hidden", "");
  document.getElementById("mobile-settings")?.classList.remove("is-open", "is-modal-open");
  document.getElementById("mobile-insights")?.setAttribute("hidden", "");
}

/** 桌面顶栏：标题 + 元信息 + 导出（移动端的 ☰ / ＋ / 目录不渲染）。 */
export function renderChrome(state: ShellChromeState): string {
  return `<header class="conversation-head">
      ${TITLE_WRAP_HTML(state)}
      <div class="conversation-head-actions">
        <button class="button secondary has-icon !h-8 !rounded-lg !border-0 !bg-transparent !px-2.5 !text-[11px] !text-muted-foreground hover:!bg-white/5 hover:!text-foreground" type="button" data-action="open-conversation-settings" title="本对话参数与作者注">参数</button>
        <div class="export-menu-wrap">
          <button class="button secondary export-toggle has-icon !h-8 !rounded-lg !border-0 !bg-transparent !px-2.5 !text-[11px] !text-muted-foreground hover:!bg-white/5 hover:!text-foreground" type="button" data-action="toggle-export-menu" aria-haspopup="true" aria-expanded="false">导出<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
          <div class="export-menu" data-export-menu hidden>
            <button type="button" data-export-format="json">JSON</button>
            <button type="button" data-export-format="markdown">Markdown</button>
            <button type="button" data-export-format="word">Word</button>
            <button type="button" class="export-menu-danger" data-action="delete-conversation">删除这段记忆</button>
          </div>
        </div>
        <span class="context-badge !rounded-md !border-0 !bg-white/[0.04] !px-2 !py-1 !text-[9px] !tracking-[0.08em] !text-muted-foreground/70" data-context-badge>CONTEXT · 10 MSG</span>
      </div>
    </header>`;
}
