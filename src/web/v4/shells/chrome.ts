/**
 * Shell chrome 的共用词表。
 *
 * 这里只放「两端顶栏都要用」的片段与状态读取；不包含任何消息内容渲染，
 * 消息 HTML 仍由 components/chat-area.ts 唯一提供（共享 slot）。
 */

export interface ShellChromeState {
  title: string;
  meta: string;
  badge: string;
  branch: string;
  readMode: boolean;
}

/** 从现有顶栏读回文案，换壳时用它重建 chrome，避免重画消息或重算会话。 */
export function readChromeState(header: Element, readMode: boolean): ShellChromeState {
  return {
    title: header.querySelector("[data-conv-title]")?.textContent ?? "新对话",
    meta: header.querySelector("[data-conv-meta]")?.textContent ?? "尚未开始",
    badge: header.querySelector("[data-context-badge]")?.textContent ?? "CONTEXT · 10 MSG",
    branch: header.querySelector("[data-branch-link]")?.textContent ?? "",
    readMode,
  };
}

export function escapeChromeText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export const TITLE_WRAP_HTML = (state: ShellChromeState): string => `
      <div class="conversation-title-wrap">
        <p class="eyebrow !mb-2.5 !text-[9px] !tracking-[0.22em] !text-muted-foreground/60">LOCAL CONTEXT / CONVERSATION</p>
        <h1 class="!m-0 !tracking-[-0.02em] !text-foreground" data-conv-title>${escapeChromeText(state.title)}</h1>
        <p class="conversation-meta !mt-2.5 !text-[10.5px] !tracking-[0.06em] !text-muted-foreground/70" data-conv-meta>${escapeChromeText(state.meta)}</p>
        <p class="branch-link" data-branch-link hidden>${escapeChromeText(state.branch)}</p>
      </div>`;

export const CHAT_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;

export const BOOK_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>`;

export function readToggleButton(state: ShellChromeState, className: string): string {
  const icon = state.readMode ? CHAT_ICON : BOOK_ICON;
  const label = state.readMode ? "切回对话模式" : "切换阅读模式";
  return `<button class="${className}" type="button" data-action="toggle-read-mode" title="${label}" aria-label="${label}" aria-pressed="${state.readMode}">${icon}</button>`;
}
