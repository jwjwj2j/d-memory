import browser from "webextension-polyfill";
import {
  MessageType,
  type DeepSeekConversation,
  type DiagnosticInfo,
  type ReadResponse,
  type RuntimeMessage,
} from "../types";
import { DeepSeekSchemaError, readFromIndexedDB } from "../core/deepseek-db";
import { sendConversationsToCompanion } from "./companion-sync";

/**
 * Content Script：运行在 chat.deepseek.com 的页面存储域里，直接读取 IndexedDB。
 *
 * 全量读取不使用“等待新消息”的重试循环：游标遍历到多少条就返回多少条。
 * 页面是否已经落盘由触发时机负责（发送按钮 / MutationObserver / Popup 显式刷新），
 * 读取函数本身不因为 current_message_id 暂未匹配而提前结束。
 */

const listenerKey = "__deepseekOrganizerMessageListener";

type MessageListener = (
  message: RuntimeMessage,
  sender: unknown,
  sendResponse: (response?: ReadResponse) => void,
) => boolean | undefined;

const scope = globalThis as Record<string, unknown>;
const previousListener = scope[listenerKey] as MessageListener | undefined;
const onMessage = browser.runtime.onMessage as unknown as {
  addListener: (listener: MessageListener) => void;
  removeListener: (listener: MessageListener) => void;
};

// 扩展重载后旧 content script 的 runtime 通道可能已失效，每次注入都替换监听器。
if (previousListener) {
  try {
    onMessage.removeListener(previousListener);
  } catch {
    // 旧监听器属于失效的扩展上下文时，removeListener 可能直接抛错。
  }
}

/* ------------------------------------------------------------------ */
/* 路由监听                                                            */
/* ------------------------------------------------------------------ */

let routeEpoch = 0;
let lastHref = location.href;
let lastDomEpoch = document.documentElement.dataset.dsRouteEpoch ?? "";

function noteRouteChange(): void {
  const domEpoch = document.documentElement.dataset.dsRouteEpoch ?? "";
  if (location.href === lastHref && domEpoch === lastDomEpoch) return;
  lastHref = location.href;
  lastDomEpoch = domEpoch;
  routeEpoch += 1;
}

window.addEventListener("popstate", noteRouteChange);
window.setInterval(noteRouteChange, 500);

/* ------------------------------------------------------------------ */
/* 全量读取                                                            */
/* ------------------------------------------------------------------ */

interface Snapshot {
  conversations: DeepSeekConversation[];
  diagnostic: DiagnosticInfo;
}

let readQueue: Promise<unknown> = Promise.resolve();

function enqueueRead<T>(task: () => Promise<T>): Promise<T> {
  const next = readQueue.then(task, task);
  readQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

/**
 * 读取一次完整快照。读取期间如果发生了 SPA 路由切换，只补读一次最新路由，
 * 不做 5 次“等新消息落盘”的循环，避免全量历史被这种循环截断。
 */
/**
 * DeepSeek 网页端的历史列表是懒加载的：旧会话不会一次性写入 IndexedDB。
 * 手动读取前在左侧历史滚动容器上模拟向上滚动，触发页面把旧会话补进本地库。
 * 只用于 Popup 的显式读取；自动增量同步不做这件事，避免每次回复都滚动页面。
 */
function findHistoryScroller(): HTMLElement | null {
  const viewportWidth = window.innerWidth;
  const selectors = [
    'aside',
    'nav',
    '[class*="history"]',
    '[class*="conversation"]',
    '[class*="sidebar"]',
    '[class*="session"]',
    '[class*="chat-list"]',
    '[class*="list"]',
  ];
  let best: HTMLElement | null = null;
  for (const element of Array.from(document.querySelectorAll<HTMLElement>(selectors.join(',')))) {
    const rect = element.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 200) continue;
    if (rect.left > viewportWidth * 0.48) continue;
    const style = getComputedStyle(element);
    if (!/(auto|scroll|overlay)/.test(style.overflowY)) continue;
    if (element.scrollHeight <= element.clientHeight + 20) continue;
    if (!best || element.scrollHeight > best.scrollHeight) best = element;
  }
  if (best) return best;

  // 兜底：从历史会话链接向上找可滚动祖先。
  const link = document.querySelector<HTMLElement>('a[href*="/s/"], a[href*="/chat/"]');
  let parent = link?.parentElement ?? null;
  while (parent) {
    const rect = parent.getBoundingClientRect();
    const style = getComputedStyle(parent);
    if (
      rect.left < viewportWidth * 0.48 &&
      /(auto|scroll|overlay)/.test(style.overflowY) &&
      parent.scrollHeight > parent.clientHeight + 20
    ) {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function simulateHistoryScroll(): Promise<void> {
  const startedAt = Date.now();
  const scroller = findHistoryScroller();
  if (!scroller) return;

  let unchanged = 0;
  for (let step = 0; step < 20 && Date.now() - startedAt < 30_000; step += 1) {
    const before = scroller.scrollTop;
    scroller.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: -900,
        deltaMode: WheelEvent.DOM_DELTA_PIXEL,
        bubbles: true,
        cancelable: true,
        view: window,
      }),
    );
    // 合成 WheelEvent 不会真正滚动页面，仍需改 scrollTop 触发 lazy load。
    scroller.scrollTop = Math.max(0, scroller.scrollTop - 720);
    await sleep(500);
    if (Math.abs(scroller.scrollTop - before) < 2) unchanged += 1;
    else unchanged = 0;
    if (unchanged >= 3) break;
  }
  // 给页面把新加载的会话写入 IndexedDB 留一点时间。
  await sleep(700);
}

async function readSnapshot(): Promise<Snapshot> {
  const startedEpoch = routeEpoch;
  let snapshot = await readFromIndexedDB();
  if (routeEpoch !== startedEpoch) {
    snapshot = await readFromIndexedDB();
  }
  return snapshot;
}

async function readAndRespond(reset: boolean): Promise<ReadResponse> {
  try {
    if (reset) {
      // Popup 要求丢弃旧快照；版本号同时让正在进行的读取识别到路由已变化。
      routeEpoch += 1;
      // 先模拟向上滚动，让懒加载的历史会话落盘，再做全量游标读取。
      await simulateHistoryScroll();
    }
    const snapshot = await enqueueRead(readSnapshot);
    const diagnostic: DiagnosticInfo = {
      ...snapshot.diagnostic,
      conversationCount: snapshot.conversations.length,
    };
    // 不再按时间过滤：IndexedDB 里能读到多少条就返回多少条。
    return { ok: true, conversations: snapshot.conversations, diagnostic };
  } catch (error) {
    const diagnostic = error instanceof DeepSeekSchemaError ? error.diagnostic : undefined;
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: message, ...(diagnostic ? { diagnostic } : {}) };
  }
}

/* ------------------------------------------------------------------ */
/* DOM 观察：用户发送 / AI 生成                                         */
/* ------------------------------------------------------------------ */

let backgroundTimer: number | undefined;

function isChatNode(node: Node | null): boolean {
  if (!node) return false;
  const element = node instanceof Element ? node : node.parentElement;
  if (!element) return false;
  if (
    element.closest(
      'main, [role="main"], [class*="chat"], [class*="message"], [class*="conversation"], [class*="dialog"]',
    )
  ) {
    return true;
  }
  return Boolean(element.querySelector?.('textarea, [contenteditable="true"], [class*="message"]'));
}

function isRelevantMutation(record: MutationRecord): boolean {
  if (record.type === "childList") {
    return Array.from(record.addedNodes).some(isChatNode);
  }
  return isChatNode(record.target);
}

/** 500ms 防抖：AI 流式输出会持续触发 MutationObserver，等 DOM 稳定后再读。 */
function scheduleBackgroundRead(): void {
  if (backgroundTimer) window.clearTimeout(backgroundTimer);
  backgroundTimer = window.setTimeout(() => {
    backgroundTimer = undefined;
    void enqueueRead(readSnapshot).catch(() => {
      // 后台读取失败不打扰用户，Popup 下次显式读取会重新走完整错误提示。
    });
  }, 500);
}

/* ------------------------------------------------------------------ */
/* 自动增量同步：AI 回复完成后静默发给桌面端                            */
/* ------------------------------------------------------------------ */

const AUTO_SYNC_DEBOUNCE_MS = 3000;
let autoSyncTimer: number | undefined;
let lastAutoSyncKey = "";

function activeSessionIdFromUrl(): string | null {
  const match = location.pathname.match(/\/s\/([a-zA-Z0-9-]+)/);
  return match?.[1] ?? null;
}

function scheduleAutoSync(): void {
  if (autoSyncTimer) window.clearTimeout(autoSyncTimer);
  autoSyncTimer = window.setTimeout(() => {
    autoSyncTimer = undefined;
    void autoSyncCurrentConversation();
  }, AUTO_SYNC_DEBOUNCE_MS);
}

async function autoSyncCurrentConversation(): Promise<void> {
  const sessionId = activeSessionIdFromUrl();
  if (!sessionId) return;
  try {
    const snapshot = await enqueueRead(readSnapshot);
    const conversation = snapshot.conversations.find((item) => item.sessionId === sessionId);
    if (!conversation) return;
    const key = `${sessionId}:${conversation.updatedAt ?? 0}:${conversation.messages.length}`;
    if (key === lastAutoSyncKey) return;
    const result = await sendConversationsToCompanion([conversation], {
      fileName: `deepseek-live-${sessionId}.json`,
    });
    if (result.ok) lastAutoSyncKey = key;
  } catch {
    // 桌面端未启动或页面结构暂不可读时静默失败；下一次 MutationObserver 会再试。
  }
}

function installDomObserver(): void {
  if (!document.body) return;
  const observer = new MutationObserver((records) => {
    if (records.some(isRelevantMutation)) {
      scheduleBackgroundRead();
      scheduleAutoSync();
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  // 发送按钮点击：不抓 DOM 正文，只触发一次 IndexedDB 重读。
  document.addEventListener(
    "click",
    (event) => {
      const target = event.target as Element | null;
      const button = target?.closest?.('button, [role="button"]');
      if (!button) return;
      const label = [
        button.getAttribute("aria-label"),
        button.getAttribute("title"),
        button.textContent,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!/send|发送/.test(label)) return;
      const nearComposer = button.closest(
        'form, [class*="input"], [class*="composer"], [class*="chat"]',
      );
      if (!nearComposer) return;
      scheduleBackgroundRead();
      scheduleAutoSync();
    },
    true,
  );
}

if (document.body) installDomObserver();
else window.addEventListener("DOMContentLoaded", installDomObserver, { once: true });

/* ------------------------------------------------------------------ */
/* 消息入口                                                            */
/* ------------------------------------------------------------------ */

const listener: MessageListener = (message, _sender, sendResponse) => {
  if (message?.type !== MessageType.REQUEST_READ && message?.type !== MessageType.RESET_READ) {
    return undefined;
  }
  const reset = message.type === MessageType.RESET_READ;
  // 使用 sendResponse + return true，兼容旧版 Chrome。
  void readAndRespond(reset).then((response) => sendResponse(response));
  return true;
};

onMessage.addListener(listener);
scope[listenerKey] = listener;
