import browser from "webextension-polyfill";
import {
  MessageType,
  type DeepSeekConversation,
  type DiagnosticInfo,
  type ReadResponse,
  type RuntimeMessage,
} from "../types";
import { classifyAll, groupByCategory } from "../core/classifier-rules";
import { sendConversationsToCompanion } from "../content/companion-sync";

// ---------- DOM 引用 ----------
function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Popup 缺少元素 #${id}`);
  return node as T;
}

const btnReadSend = el<HTMLButtonElement>("btn-read-send");
const btnLabel = el<HTMLElement>("btn-label");
const statusArea = el<HTMLElement>("status-area");
const progressFill = el<HTMLElement>("progress-fill");
const statusText = el<HTMLElement>("status-text");
const resultArea = el<HTMLElement>("result-area");
const summaryEl = el<HTMLElement>("summary");
const categoryListEl = el<HTMLElement>("category-list");
const diagArea = el<HTMLElement>("diag-area");
const diagText = el<HTMLElement>("diag-text");
const errorArea = el<HTMLElement>("error-area");
const errorText = el<HTMLElement>("error-text");

// ---------- 状态 ----------
let cachedConversations: DeepSeekConversation[] = [];
let busy = false;

const CACHE_KEYS = ["cachedConversations", "cachedDiagnostic", "cachedAt"] as const;

// ---------- UI 工具 ----------
function setStatus(ratio: number, text: string): void {
  statusArea.classList.remove("hidden");
  progressFill.style.width = `${Math.round(Math.min(Math.max(ratio, 0), 1) * 100)}%`;
  statusText.textContent = text;
}

function hideStatus(): void {
  statusArea.classList.add("hidden");
}

function showError(message: string): void {
  errorArea.classList.remove("hidden");
  errorText.textContent = message;
}

function clearError(): void {
  errorArea.classList.add("hidden");
  errorText.textContent = "";
}

function showDiagnostic(diagnostic: DiagnosticInfo): void {
  diagArea.classList.remove("hidden");
  diagText.textContent = diagnostic.rawText;
}

function hideDiagnostic(): void {
  diagArea.classList.add("hidden");
  diagText.textContent = "";
}

function setBusy(next: boolean): void {
  busy = next;
  btnReadSend.disabled = next;
  btnReadSend.classList.toggle("is-busy", next);
  btnLabel.textContent = next ? "读取并发送中…" : "读取并发送";
}

function renderResult(
  data: DeepSeekConversation[],
  diagnostic: DiagnosticInfo | undefined,
): void {
  cachedConversations = data;
  resultArea.classList.remove("hidden");
  summaryEl.textContent = `成功抓取 ${data.length} 条对话`;
  categoryListEl.innerHTML = "";
  if (data.length > 0) {
    const grouped = groupByCategory(classifyAll(data));
    const sorted = Array.from(grouped.entries()).sort((a, b) => b[1].length - a[1].length);
    for (const [category, items] of sorted) {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.className = "cat-name";
      name.textContent = category;
      const count = document.createElement("span");
      count.className = "cat-count";
      count.textContent = `${items.length} 条`;
      li.append(name, count);
      categoryListEl.appendChild(li);
    }
  }
  if (data.length === 0 && diagnostic) showDiagnostic(diagnostic);
  else hideDiagnostic();
}

// ---------- 与页面通信 ----------
function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function isDeepSeekUrl(url: string): boolean {
  try {
    return new URL(url).hostname === "chat.deepseek.com";
  } catch {
    return false;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensurePageRouteHook(tabId: number): Promise<void> {
  try {
    const executeInPage = browser.scripting.executeScript as unknown as (details: {
      target: { tabId: number };
      world: "MAIN";
      func: () => void;
    }) => Promise<unknown>;
    await executeInPage({
      target: { tabId },
      world: "MAIN",
      func: () => {
        const key = "__deepseekOrganizerRouteHook";
        const host = window as unknown as Record<string, unknown>;
        if (host[key]) return;
        host[key] = true;
        const bump = (): void => {
          document.documentElement.dataset.dsRouteEpoch = String(Date.now());
        };
        const originalPush = history.pushState.bind(history);
        const originalReplace = history.replaceState.bind(history);
        history.pushState = (...args: Parameters<History["pushState"]>): void => {
          originalPush(...args);
          bump();
        };
        history.replaceState = (...args: Parameters<History["replaceState"]>): void => {
          originalReplace(...args);
          bump();
        };
        window.addEventListener("popstate", bump);
        bump();
      },
    });
  } catch {
    // Firefox 或页面 CSP 不允许 MAIN world 注入时，Content Script 的 URL 轮询继续工作。
  }
}

function newestActivity(conversations: DeepSeekConversation[]): number {
  let newest = 0;
  for (const conversation of conversations) {
    const timestamp = conversation.updatedAt ?? conversation.createdAt ?? 0;
    if (timestamp > newest) newest = timestamp;
  }
  return newest;
}

function hasNewData(
  next: DeepSeekConversation[],
  previous: DeepSeekConversation[],
): boolean {
  if (previous.length === 0) return true;
  if (next.length > previous.length) return true;
  const oldIds = new Set(previous.map((conversation) => conversation.sessionId));
  if (next.some((conversation) => !oldIds.has(conversation.sessionId))) return true;
  return newestActivity(next) > newestActivity(previous);
}

async function requestReadFromPage(reset = true): Promise<ReadResponse> {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  let tab = tabs[0];
  // 浏览器扩展弹窗不是标签页，正常使用时 active tab 就是 DeepSeek；
  // 但自动化/新窗口场景下 active tab 可能是扩展页本身，此时回退到任意 DeepSeek 标签页。
  if (!tab?.id || (tab.url && !isDeepSeekUrl(tab.url))) {
    const candidates = await browser.tabs.query({ url: "https://chat.deepseek.com/*" });
    tab = candidates[candidates.length - 1] ?? tab;
  }
  if (!tab?.id) throw new Error("找不到当前标签页，请打开 chat.deepseek.com 后重试。");
  if (tab.url && !isDeepSeekUrl(tab.url)) {
    throw new Error("请先切换到 chat.deepseek.com 标签页，再点击「读取并发送」。");
  }

  if (reset) await ensurePageRouteHook(tab.id);
  const message: RuntimeMessage = {
    type: reset ? MessageType.RESET_READ : MessageType.REQUEST_READ,
  };

  try {
    const response = (await browser.tabs.sendMessage(tab.id, message)) as ReadResponse | undefined;
    if (response) return response;
  } catch {
    // 继续走注入兜底
  }

  try {
    await browser.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["src/content/deepseek-reader.js"],
    });
    await delay(200);
    const response = (await browser.tabs.sendMessage(tab.id, message)) as ReadResponse | undefined;
    if (!response) throw new Error("页面没有返回数据");
    return response;
  } catch (error) {
    throw new Error(
      `无法连接到 DeepSeek 页面（${errorMessage(error)}）。请刷新 chat.deepseek.com 后重试。`,
    );
  }
}

async function requestReadWithFreshness(previous: DeepSeekConversation[]): Promise<ReadResponse> {
  let response = await requestReadFromPage(true);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!response.ok || hasNewData(response.conversations, previous)) return response;
    await delay(600);
    const retry = await requestReadFromPage(false);
    if (retry.ok && hasNewData(retry.conversations, previous)) return retry;
    if (retry.ok) response = retry;
  }
  return response;
}

async function saveCache(data: DeepSeekConversation[], diagnostic: DiagnosticInfo): Promise<void> {
  // storage.local 默认配额约 10MB；超限时只缓存最近一部分，避免整次写入失败。
  const MAX_CACHE_CHARS = 3_000_000;
  let cacheable = data;
  if (JSON.stringify(data).length > MAX_CACHE_CHARS) {
    cacheable = [...data]
      .sort((a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0))
      .slice(0, 300);
  }
  try {
    await browser.storage.local.set({
      cachedConversations: cacheable,
      cachedDiagnostic: diagnostic,
      cachedAt: Date.now(),
    });
  } catch {
    // 仍可能因浏览器配额失败；缓存失败不影响本次同步。
  }
}

/** 一个按钮完成：全量读取 → 更新 UI → 静默发送到桌面客户端。 */
async function readAndSend(): Promise<void> {
  if (busy) return;
  setBusy(true);
  clearError();
  hideDiagnostic();
  resultArea.classList.add("hidden");
  statusArea.classList.add("loading");
  setStatus(0.05, "正在读取 IndexedDB 全量对话…");

  const previous = cachedConversations;
  try {
    const response = await requestReadWithFreshness(previous);
    if (!response.ok) {
      if (response.diagnostic) showDiagnostic(response.diagnostic);
      throw new Error(response.error);
    }

    cachedConversations = response.conversations;
    void saveCache(response.conversations, response.diagnostic);
    renderResult(response.conversations, response.diagnostic);

    if (response.conversations.length === 0) {
      setStatus(1, "没有读到对话，请确认当前页面已登录并打开过会话");
      return;
    }

    setStatus(0.55, `成功抓取 ${response.conversations.length} 条对话，正在加密发送…`);
    const sent = await sendConversationsToCompanion(response.conversations);
    if (!sent.ok) {
      throw new Error(
        `已读取 ${response.conversations.length} 条对话，但发送失败：${sent.error ?? "请先启动桌面客户端"}`,
      );
    }
    setStatus(1, `成功抓取 ${response.conversations.length} 条对话，已发送到桌面客户端`);
    window.setTimeout(hideStatus, 5000);
  } catch (error) {
    hideStatus();
    showError(errorMessage(error));
  } finally {
    statusArea.classList.remove("loading");
    setBusy(false);
  }
}

async function restoreCache(): Promise<void> {
  try {
    const stored = await browser.storage.local.get([...CACHE_KEYS]);
    const data = stored.cachedConversations;
    if (Array.isArray(data) && data.length > 0) {
      cachedConversations = data as DeepSeekConversation[];
      renderResult(cachedConversations, stored.cachedDiagnostic as DiagnosticInfo | undefined);
      setStatus(0.6, `已恢复缓存 ${cachedConversations.length} 条对话，点击按钮可重新读取并发送`);
      window.setTimeout(hideStatus, 2500);
    }
  } catch {
    // 忽略缓存读取失败
  }
}

/** Popup 打开时恢复缓存；真正读取/发送只在用户点击按钮时发生。 */
async function init(): Promise<void> {
  await restoreCache();
}

btnReadSend.addEventListener("click", () => {
  void readAndSend();
});

void init();
