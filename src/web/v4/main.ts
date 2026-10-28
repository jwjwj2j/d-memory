import * as echarts from "echarts";
import "echarts-wordcloud";
import { escapeHtml } from "../html";
import { setupWindowChrome } from "../tauri";
import { extractKeywords } from "../keywords";
import { hardenCodeBlocks, renderMarkdown } from "../markdown";
import { buildHeatmap } from "../stats";
import { ApiError, apiErrorText, testConnection, completeOnce, streamCompletion, type ChatMessage } from "./api";
import {
  deleteConversation as deleteConversationDb,
  listConversations,
  listPromptTemplates,
  putConversation,
  putConversations,
  putPromptTemplate,
  deletePromptTemplate,
} from "./db";
import { importHistoryFile } from "./import";
import { buildMemorySystemPrompt, retrieveMemory } from "./memory";
import { createDemoConversations } from "./demo";
import {
  DEFAULT_API_CONFIG,
  DEFAULT_SETTINGS,
  PROVIDER_PRESETS,
  type AppSettings,
  type ApiConfig,
  type MemoryReference,
  type PromptTemplate,
  type ProviderConfig,
  type ProviderPreset,
  type ProviderStatus,
  type TabState,
  type UniversalConversation,
  type UniversalMessage,
} from "./types";

const SETTINGS_KEY = "ai-memory-v4-settings";
const SIDEBAR_COLLAPSED_KEY = "ai-memory-v4-sidebar-collapsed";
const DASHBOARD_TAB = "dashboard";
const MAX_WORDS = 60;

const app = document.getElementById("app") as HTMLElement;
const historyEl = document.getElementById("history") as HTMLElement;
const tabsEl = document.getElementById("tabs") as HTMLElement;
const panelsEl = document.getElementById("panels") as HTMLElement;
const searchEl = document.getElementById("global-search") as HTMLInputElement;
const modelBadge = document.getElementById("model-badge") as HTMLElement;
const settingsModal = document.getElementById("settings-modal") as HTMLElement;
const fileInput = document.getElementById("file-input") as HTMLInputElement;
const providerList = document.getElementById("provider-list") as HTMLElement;
const providerModal = document.getElementById("provider-modal") as HTMLElement;
const providerPreset = document.getElementById("provider-preset") as HTMLSelectElement;
const providerAlias = document.getElementById("provider-alias") as HTMLInputElement;
const providerBase = document.getElementById("provider-base") as HTMLInputElement;
const providerKey = document.getElementById("provider-key") as HTMLInputElement;
const providerModel = document.getElementById("provider-model") as HTMLInputElement;
const providerTestStatus = document.getElementById("provider-test-status") as HTMLElement;
const settingsStorage = document.getElementById("settings-storage") as HTMLElement;
const storagePath = document.getElementById("storage-path") as HTMLElement;
const storagePathHint = document.getElementById("storage-path-hint") as HTMLElement;
const changeStoragePath = document.getElementById("change-storage-path") as HTMLButtonElement;
const sidebarToggle = document.getElementById("sidebar-toggle") as HTMLButtonElement;
const toastEl = document.getElementById("toast") as HTMLElement;
const templateModal = document.getElementById("template-modal") as HTMLElement;
const templateList = document.getElementById("template-list") as HTMLElement;

let conversations: UniversalConversation[] = [];
let templates: PromptTemplate[] = [];
let settings = loadSettings();
let tabs: TabState[] = [
  { id: DASHBOARD_TAB, kind: "dashboard", title: "全局洞察" },
];
let activeTabId = DASHBOARD_TAB;
let activeAbort: AbortController | null = null;
let streamingTabId: string | null = null;
let dragTabId: string | null = null;
let toastTimer = 0;
let undoTimer = 0;
let editingProviderId: string | null = null;
let providerDraftStatus: ProviderStatus = "unknown";

interface PanelState {
  element: HTMLElement;
  charts?: {
    heat: echarts.ECharts;
    word: echarts.ECharts;
  };
}
const panelState = new Map<string, PanelState>();
const summaryMode = new Set<string>();
const draftAssistant = new Map<string, { element: HTMLElement; text: string }>();
const keywordCache = new Map<string, Array<{ word: string; score: number }>>();

function $(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`缺少元素 #${id}`);
  return element;
}

function normalizeProvider(raw: Partial<ProviderConfig>, index: number): ProviderConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const preset: ProviderPreset = raw.preset === "kimi" || raw.preset === "custom" ? raw.preset : "deepseek";
  const fallback = PROVIDER_PRESETS[preset];
  const baseUrl = (raw.baseUrl ?? "").trim() || fallback.baseUrl;
  const model = (raw.model ?? "").trim() || fallback.model;
  const apiKey = raw.apiKey ?? "";
  return {
    id: raw.id?.trim() || `provider-${Date.now()}-${index}`,
    preset,
    alias: (raw.alias ?? "").trim() || `${fallback.label} ${index + 1}`,
    baseUrl,
    apiKey,
    model,
    status: raw.status === "ok" || raw.status === "error" ? raw.status : "unknown",
    lastTestedAt: typeof raw.lastTestedAt === "number" ? raw.lastTestedAt : undefined,
  };
}

function isLegacyMockProvider(provider: ProviderConfig): boolean {
  return (
    /mock/i.test(provider.alias) ||
    provider.model.trim().toLowerCase() === "mock-model"
  );
}

function isLegacyMockConversation(conversation: UniversalConversation): boolean {
  return (
    /mock/i.test(conversation.title) ||
    conversation.model?.trim().toLowerCase() === "mock-model" ||
    conversation.messages.some(
      (message) =>
        message.model?.trim().toLowerCase() === "mock-model" ||
        /mock/i.test(message.providerName ?? ""),
    )
  );
}

async function purgeLegacyMockArtifacts(): Promise<void> {
  const cleanedProviders = settings.providers.filter((provider) => !isLegacyMockProvider(provider));
  if (cleanedProviders.length !== settings.providers.length) {
    settings = {
      providers: cleanedProviders,
      activeProviderId: cleanedProviders[0]?.id ?? null,
      theme: settings.theme,
    };
    saveSettings();
  }
  saveSettings();
  const mockConversations = conversations.filter(isLegacyMockConversation);
  if (mockConversations.length > 0) {
    const mockIds = new Set(mockConversations.map((conversation) => conversation.id));
    for (const conversation of mockConversations) {
      await deleteConversationDb(conversation.id).catch(() => undefined);
    }
    conversations = conversations.filter((conversation) => !isLegacyMockConversation(conversation));
    for (const template of templates) {
      if (template.sourceConversationId && mockIds.has(template.sourceConversationId)) {
        await deletePromptTemplate(template.id).catch(() => undefined);
      }
    }
    templates = templates.filter(
      (template) => !template.sourceConversationId || !mockIds.has(template.sourceConversationId),
    );
  }
}

function normalizeSettings(raw: Partial<AppSettings> & { baseUrl?: string; apiKey?: string; model?: string }): AppSettings {
  let providers: ProviderConfig[] = [];
  if (Array.isArray(raw.providers)) {
    providers = raw.providers
      .map((item, index) => normalizeProvider(item as Partial<ProviderConfig>, index))
      .filter((item): item is ProviderConfig => Boolean(item));
  } else if (raw.baseUrl || raw.apiKey || raw.model) {
    // 旧版单模型设置迁移为一套“默认模型”，不丢失用户已有配置。
    const migrated: ProviderConfig = {
      id: "legacy-default",
      preset: "deepseek",
      alias: "默认模型",
      baseUrl: (raw.baseUrl ?? "").trim() || PROVIDER_PRESETS.deepseek.baseUrl,
      apiKey: raw.apiKey ?? "",
      model: (raw.model ?? "").trim() || PROVIDER_PRESETS.deepseek.model,
      status: "unknown",
    };
    providers = [migrated];
  }
  providers = providers.filter((provider) => !isLegacyMockProvider(provider));
  const active = providers.some((provider) => provider.id === raw.activeProviderId)
    ? (raw.activeProviderId as string)
    : (providers[0]?.id ?? null);
  const theme = raw.theme === "light" || raw.theme === "system" ? raw.theme : "dark";
  return { providers, activeProviderId: active, theme };
}

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return normalizeSettings(JSON.parse(raw) as Partial<AppSettings>);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function resolvedTheme(mode = settings.theme): "dark" | "light" {
  if (mode === "light") return "light";
  if (mode === "dark") return "dark";
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function applyTheme(): void {
  const theme = resolvedTheme();
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  document.querySelectorAll<HTMLElement>("[data-theme-mode]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.themeMode === settings.theme);
  });
}

function setTheme(mode: AppSettings["theme"]): void {
  settings.theme = mode;
  saveSettings();
  applyTheme();
  refreshDashboard();
  // 图表颜色来自主题变量，切主题后重建一次。
  window.setTimeout(() => {
    const charts = panelState.get(DASHBOARD_TAB)?.charts;
    charts?.heat.setOption(buildHeatmapOption(), true);
    charts?.word.setOption(buildWordCloudOption(), true);
  }, 60);
}

function activeProvider(): ProviderConfig | undefined {
  return settings.providers.find((provider) => provider.id === settings.activeProviderId) ?? settings.providers[0];
}

function activeApiConfig(): ApiConfig {
  const provider = activeProvider();
  return provider
    ? { baseUrl: provider.baseUrl, apiKey: provider.apiKey, model: provider.model }
    : { ...DEFAULT_API_CONFIG, apiKey: "" };
}

function providerLabel(provider: ProviderConfig): string {
  return provider.alias.trim() || PROVIDER_PRESETS[provider.preset].label;
}

function saveSettings(): void {
  settings = normalizeSettings(settings);
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  updateModelBadge();
  updateProviderSelects();
}

function updateModelBadge(): void {
  const provider = activeProvider();
  modelBadge.textContent = provider
    ? `${providerLabel(provider)} · ${provider.model}`
    : "未配置 API";
  modelBadge.classList.toggle("is-config-needed", !provider?.apiKey.trim());
}

function updateProviderSelects(): void {
  const provider = activeProvider();
  document.querySelectorAll<HTMLSelectElement>("[data-provider-select]").forEach((select) => {
    select.innerHTML = providerOptionsHtml();
    if (provider) select.value = provider.id;
  });
  document.querySelectorAll<HTMLElement>("[data-composer-model]").forEach((label) => {
    label.textContent = provider ? `${providerLabel(provider)} · ${provider.model}` : "未配置模型";
  });
}

function providerOptionsHtml(): string {
  if (settings.providers.length === 0) return `<option value="">未配置模型</option>`;
  return settings.providers
    .map(
      (provider) =>
        `<option value="${escapeHtml(provider.id)}">${escapeHtml(providerLabel(provider))} · ${escapeHtml(provider.model)}</option>`,
    )
    .join("");
}

function showToast(message: string): void {
  window.clearTimeout(toastTimer);
  window.clearTimeout(undoTimer);
  toastEl.textContent = message;
  toastEl.classList.add("is-visible");
  toastTimer = window.setTimeout(() => toastEl.classList.remove("is-visible"), 2600);
}

function showUndoToast(message: string, onUndo: () => void): void {
  window.clearTimeout(toastTimer);
  window.clearTimeout(undoTimer);
  toastEl.innerHTML = `<span>${escapeHtml(message)}</span><button type="button" class="toast-undo">撤销</button>`;
  toastEl.classList.add("is-visible", "is-undo");
  toastEl.querySelector<HTMLButtonElement>(".toast-undo")?.addEventListener("click", () => {
    window.clearTimeout(undoTimer);
    toastEl.classList.remove("is-visible", "is-undo");
    onUndo();
  });
  undoTimer = window.setTimeout(() => toastEl.classList.remove("is-visible", "is-undo"), 10_000);
}

function uid(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}:${Date.now().toString(36)}:${random}`;
}

function formatDate(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "未知时间";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

function dateKey(timestamp: number): string {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function monthKey(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(key: string): string {
  const [year, month] = key.split("-");
  return `${year} 年 ${Number(month)} 月`;
}

function totalChars(conversation: UniversalConversation): number {
  return conversation.messages.reduce((sum, message) => sum + message.content.length, 0);
}

function conversationTitle(conversation: UniversalConversation): string {
  return conversation.title.trim() || "未命名对话";
}

function sortedConversations(): UniversalConversation[] {
  return [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);
}

function getActiveTab(): TabState {
  return tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];
}

function getConversation(tab: TabState): UniversalConversation | undefined {
  return tab.conversationId
    ? conversations.find((conversation) => conversation.id === tab.conversationId)
    : undefined;
}

/* ------------------------------------------------------------------ */
/* 历史目录 / 侧边栏                                                    */
/* ------------------------------------------------------------------ */

function matchConversation(conversation: UniversalConversation, query: string): boolean {
  if (!query) return true;
  const haystack = `${conversation.title}\n${conversation.messages
    .map((message) => message.content)
    .join("\n")}`.toLowerCase();
  return haystack.includes(query);
}

function renderSidebar(): void {
  const query = searchEl.value.trim().toLowerCase();
  const filtered = sortedConversations().filter((conversation) => matchConversation(conversation, query));
  if (filtered.length === 0) {
    const intentSearch = query.length >= 8;
    historyEl.innerHTML = `<div class="history-empty">
      <span class="history-empty-icon">⌁</span>
      <p>${query ? (intentSearch ? "已开启 AI 搜索" : "没有匹配的记忆") : "还没有对话"}</p>
      <span>${query ? (intentSearch ? "结果在右侧「AI 搜索」标签" : "试试更短的关键词") : "新建对话，或导入历史 JSON"}</span>
    </div>`;
    return;
  }

  const groups = new Map<string, UniversalConversation[]>();
  for (const conversation of filtered) {
    const key = monthKey(conversation.updatedAt || conversation.createdAt);
    const bucket = groups.get(key) ?? [];
    bucket.push(conversation);
    groups.set(key, bucket);
  }

  historyEl.innerHTML = [...groups.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, items], index) => {
      const open = index === 0 || Boolean(query);
      return `<details class="month-group" ${open ? "open" : ""}>
        <summary>
          <span class="month-chevron">›</span>
          <span>${escapeHtml(monthLabel(key))}</span>
          <span class="month-count">${items.length}</span>
        </summary>
        <div class="month-items">
          ${items
            .map(
              (conversation) => `<button class="history-item ${
                getActiveTab().conversationId === conversation.id ? "is-current" : ""
              }" type="button" data-conversation-id="${escapeHtml(conversation.id)}">
                <span class="history-item-title">${escapeHtml(conversationTitle(conversation))}</span>
                <span class="history-item-meta">
                  <span>${conversation.messages.length} 条</span>
                  <span>${formatDate(conversation.updatedAt)}</span>
                </span>
                <span class="history-item-source">${conversation.source === "api" ? "API" : "IMPORT"}</span>
              </button>`,
            )
            .join("")}
        </div>
      </details>`;
    })
    .join("");
}

/* ------------------------------------------------------------------ */
/* 标签页                                                              */
/* ------------------------------------------------------------------ */

function tabTitle(tab: TabState): string {
  if (tab.kind === "dashboard") return "全局洞察";
  if (tab.kind === "search") return "AI 搜索";
  const conversation = getConversation(tab);
  return conversation ? conversationTitle(conversation) : tab.title || "新对话";
}

function renderTabs(): void {
  tabsEl.innerHTML = tabs
    .map(
      (tab) => `<div
        class="tab ${tab.id === activeTabId ? "is-active" : ""} ${tab.kind === "dashboard" ? "is-dashboard" : ""}"
        data-tab-id="${escapeHtml(tab.id)}"
        role="tab"
        aria-selected="${tab.id === activeTabId}"
        draggable="true"
        title="${escapeHtml(tabTitle(tab))}"
      >
        <span class="tab-dot"></span>
        <span class="tab-label">${escapeHtml(tabTitle(tab))}</span>
        ${
          tab.kind === "dashboard"
            ? `<span class="tab-lock">◫</span>`
            : `<button class="tab-close" type="button" data-close-tab="${escapeHtml(tab.id)}" aria-label="关闭标签">×</button>`
        }
      </div>`,
    )
    .join("");
}

function setActiveTab(id: string): void {
  if (!tabs.some((tab) => tab.id === id)) return;
  const previous = getActiveTab();
  if (previous.id !== id) {
    const previousPanel = panelState.get(previous.id)?.element;
    const previousScroller = previousPanel?.querySelector<HTMLElement>(".conv-scroll");
    if (previousScroller) previous.scrollTop = previousScroller.scrollTop;
    const previousInput = previousPanel?.querySelector<HTMLTextAreaElement>("[data-composer]");
    if (previousInput) previous.inputDraft = previousInput.value;
  }
  activeTabId = id;
  renderTabs();
  renderSidebar();
  for (const [panelId, state] of panelState) {
    state.element.classList.toggle("is-active", panelId === id);
    state.element.hidden = panelId !== id;
  }
  const tab = getActiveTab();
  if (tab.kind === "dashboard") ensureDashboardPanel();
  else if (tab.kind === "search") ensureSearchPanel(tab);
  else ensureConversationPanel(tab);
  const panel = panelState.get(id)?.element;
  if (panel) {
    const scroller = panel.querySelector<HTMLElement>(".conv-scroll");
    if (scroller && tab.scrollTop) scroller.scrollTop = tab.scrollTop;
    if (tab.kind === "dashboard") {
      window.requestAnimationFrame(() => {
        const charts = panelState.get(DASHBOARD_TAB)?.charts;
        charts?.heat.resize();
        charts?.word.resize();
      });
    }
  }
  updateFooterState();
}

function updateFooterState(): void {
  const active = getActiveTab();
  document.getElementById("open-dashboard")?.classList.toggle("is-active", active.kind === "dashboard");
}

function openConversation(conversationId: string): void {
  const conversation = conversations.find((item) => item.id === conversationId);
  if (!conversation) return;
  let tab = tabs.find((item) => item.conversationId === conversationId);
  if (!tab) {
    tab = {
      id: `tab:${conversationId}`,
      kind: "conversation",
      title: conversationTitle(conversation),
      conversationId,
    };
    tabs.push(tab);
  }
  setActiveTab(tab.id);
}

let searchDebounce = 0;
let searchRequestSeq = 0;

function ensureSearchPanel(tab: TabState): HTMLElement {
  const existing = panelState.get(tab.id);
  if (existing) {
    refreshSearchPanel(tab);
    return existing.element;
  }
  const section = document.createElement("section");
  section.className = "tab-panel search-panel";
  section.dataset.tabId = tab.id;
  section.innerHTML = `
    <div class="search-panel-scroll">
      <header class="search-panel-head">
        <p class="eyebrow">INTENT SEARCH / LOCAL MEMORY</p>
        <h1>AI 搜索结果</h1>
        <p data-search-query></p>
      </header>
      <section class="search-result-block">
        <div class="search-block-head"><h3>本地记忆片段</h3><span data-search-count></span></div>
        <div class="search-local-list" data-search-local></div>
      </section>
      <section class="search-result-block">
        <div class="search-block-head"><h3>AI 摘要</h3><span class="search-live">本地检索 + 当前模型</span></div>
        <div class="search-summary" data-search-summary></div>
      </section>
    </div>`;
  panelsEl.append(section);
  panelState.set(tab.id, { element: section });
  refreshSearchPanel(tab);
  return section;
}

function refreshSearchPanel(tab: TabState): void {
  const state = panelState.get(tab.id);
  if (!state) return;
  const query = tab.searchQuery?.trim() ?? "";
  const queryEl = state.element.querySelector<HTMLElement>("[data-search-query]");
  const countEl = state.element.querySelector<HTMLElement>("[data-search-count]");
  const localEl = state.element.querySelector<HTMLElement>("[data-search-local]");
  const summaryEl = state.element.querySelector<HTMLElement>("[data-search-summary]");
  if (!queryEl || !countEl || !localEl || !summaryEl) return;
  const refs = query ? retrieveMemory(query, conversations, undefined, 6) : [];
  queryEl.textContent = `「${query}」· 先检索本地 ${conversations.length} 条记忆，再交给模型总结。`;
  countEl.textContent = `${refs.length} 个片段`;
  localEl.innerHTML = refs.length
    ? refs
        .map(
          (ref) => `<button class="search-local-item" type="button" data-search-conversation="${escapeHtml(ref.conversationId)}">
            <strong>${escapeHtml(ref.title)}</strong>
            <span>${escapeHtml(ref.snippet)}</span>
          </button>`,
        )
        .join("")
    : `<div class="search-empty">本地记忆里没有匹配片段；仍然可以向模型提问。</div>`;
  if (!query) {
    summaryEl.innerHTML = `<p class="search-empty">输入一个较长的问题，自动触发本地检索与 AI 总结。</p>`;
    return;
  }
  if (!activeProvider()?.apiKey.trim()) {
    summaryEl.innerHTML = `<p class="search-empty">配置模型 API 后，会在这里生成基于本地片段的总结。</p>`;
    return;
  }
  const seq = ++searchRequestSeq;
  summaryEl.innerHTML = `<div class="search-loading"><span class="typing-dots"><i></i><i></i><i></i></span> 正在阅读本地记忆并总结…</div>`;
  const context = refs
    .map((ref, index) => `[片段 ${index + 1}] ${ref.title}\n${ref.snippet}`)
    .join("\n\n");
  void completeOnce(activeApiConfig(), [
    {
      role: "system",
      content:
        "你是一个本地记忆搜索助手。请只依据用户提供的本地记忆片段回答搜索意图；如果片段不足，要明确说明，不要编造。输出简洁、可执行的中文总结。",
    },
    { role: "user", content: `搜索意图：${query}\n\n本地记忆：\n${context || "（无匹配）"}` },
  ])
    .then((answer) => {
      if (seq !== searchRequestSeq) return;
      summaryEl.innerHTML = answer.trim()
        ? renderMarkdown(answer)
        : `<p class="search-empty">模型没有返回内容。</p>`;
      hardenCodeBlocks(summaryEl);
    })
    .catch((error) => {
      if (seq !== searchRequestSeq) return;
      summaryEl.innerHTML = `<p class="api-error-inline">${escapeHtml(apiErrorText(error))}</p>`;
    });
}

function openIntentSearch(query: string): void {
  const text = query.trim();
  if (!text) return;
  let tab = tabs.find((item) => item.kind === "search");
  if (!tab) {
    tab = { id: "search", kind: "search", title: "AI 搜索", searchQuery: text };
    tabs.push(tab);
  } else {
    tab.searchQuery = text;
  }
  setActiveTab(tab.id);
  refreshSearchPanel(tab);
}

function handleSearchInput(): void {
  renderSidebar();
  window.clearTimeout(searchDebounce);
  const query = searchEl.value.trim();
  if (query.length >= 8) {
    searchDebounce = window.setTimeout(() => openIntentSearch(query), 650);
  }
}

function createDraftTab(): void {
  const existing = tabs.find((tab) => tab.kind === "conversation" && tab.draft);
  if (existing) {
    setActiveTab(existing.id);
    const input = panelState.get(existing.id)?.element.querySelector<HTMLTextAreaElement>(".composer-input");
    input?.focus();
    return;
  }
  const tab: TabState = {
    id: uid("draft"),
    kind: "conversation",
    title: "新对话",
    draft: true,
    inputDraft: "",
  };
  tabs.push(tab);
  setActiveTab(tab.id);
  window.requestAnimationFrame(() => {
    panelState.get(tab.id)?.element.querySelector<HTMLTextAreaElement>(".composer-input")?.focus();
  });
}

function closeTab(tabId: string): void {
  const index = tabs.findIndex((tab) => tab.id === tabId);
  if (index < 0) return;
  const removed = tabs[index];
  if (removed.kind === "dashboard") return;
  if (streamingTabId === tabId && activeAbort) activeAbort.abort();
  tabs.splice(index, 1);
  panelState.get(tabId)?.element.remove();
  panelState.delete(tabId);
  summaryMode.delete(tabId);
  draftAssistant.delete(tabId);
  if (activeTabId === tabId) {
    const next = tabs[Math.max(0, index - 1)] ?? tabs[0];
    setActiveTab(next.id);
  } else {
    renderTabs();
  }
}

function ensureTabForConversation(conversation: UniversalConversation): TabState {
  let tab = tabs.find((item) => item.conversationId === conversation.id);
  if (!tab) {
    tab = {
      id: `tab:${conversation.id}`,
      kind: "conversation",
      title: conversationTitle(conversation),
      conversationId: conversation.id,
    };
    tabs.push(tab);
  }
  return tab;
}

/* ------------------------------------------------------------------ */
/* 洞察面板                                                            */
/* ------------------------------------------------------------------ */

interface DashboardStats {
  conversations: number;
  messages: number;
  characters: number;
  activeDays: number;
}

function buildDashboardStats(): DashboardStats {
  const days = new Set<string>();
  let messages = 0;
  let characters = 0;
  for (const conversation of conversations) {
    for (const message of conversation.messages) {
      messages += 1;
      characters += message.content.length;
      days.add(dateKey(message.createdAt || conversation.updatedAt));
    }
  }
  return {
    conversations: conversations.length,
    messages,
    characters,
    activeDays: days.size,
  };
}

function formatNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

function buildHeatmapOption(): echarts.EChartsOption {
  const light = resolvedTheme() === "light";
  const chartText = light ? "#57606a" : "#6e7681";
  const tooltipBg = light ? "#ffffff" : "#161b22";
  const tooltipBorder = light ? "#d8dee4" : "#30363d";
  const tooltipText = light ? "#24292f" : "#c9d1d9";
  const emptyCell = light ? "#f0f2f5" : "#0d1117";
  const cellBorder = light ? "#e1e6ed" : "#21262d";
  const heatInRange = light ? ["#eef2f7", "#79b8ff", "#0969da"] : ["#161b22", "#1f3a5f", "#2f81f7"];
  const dayCounts = new Map<string, number>();
  for (const conversation of conversations) {
    for (const message of conversation.messages) {
      const key = dateKey(message.createdAt || conversation.updatedAt);
      dayCounts.set(key, (dayCounts.get(key) ?? 0) + 1);
    }
  }
  const days = buildHeatmap(dayCounts, new Date(), 365);
  const data = days.map((day) => [day.key, day.count]);
  const start = days[0]?.key ?? dateKey(Date.now());
  const end = days[days.length - 1]?.key ?? start;
  return {
    backgroundColor: "transparent",
    tooltip: {
      backgroundColor: tooltipBg,
      borderColor: tooltipBorder,
      textStyle: { color: tooltipText, fontSize: 12 },
      formatter: (params: unknown) => {
        const value = params as { value?: [string, number] };
        return `${value.value?.[0] ?? ""} · ${value.value?.[1] ?? 0} 条消息`;
      },
    },
    visualMap: {
      show: false,
      min: 0,
      max: Math.max(4, ...dayCounts.values()),
      inRange: { color: heatInRange },
    },
    calendar: {
      range: [start, end],
      left: 42,
      right: 14,
      top: 28,
      bottom: 8,
      cellSize: ["auto", 12],
      splitLine: { show: false },
      itemStyle: { color: emptyCell, borderColor: cellBorder, borderWidth: 1 },
      dayLabel: { color: chartText, fontSize: 10, firstDay: 1, nameMap: ["日", "一", "二", "三", "四", "五", "六"] },
      monthLabel: { color: chartText, fontSize: 10 },
      yearLabel: { show: false },
    },
    series: [
      {
        type: "heatmap",
        coordinateSystem: "calendar",
        data,
        itemStyle: { borderRadius: 2 },
        emphasis: { itemStyle: { borderColor: chartText, borderWidth: 1 } },
      },
    ],
  };
}

function buildWordCloudOption(): echarts.EChartsOption {
  const light = resolvedTheme() === "light";
  const emptyText = light ? "#8c959f" : "#57606a";
  const tooltipBg = light ? "#ffffff" : "#161b22";
  const tooltipBorder = light ? "#d8dee4" : "#30363d";
  const tooltipText = light ? "#24292f" : "#c9d1d9";
  const palette = light
    ? ["#0969da", "#1a7f37", "#8250df", "#bf3989", "#bc4c00", "#cf222e", "#57606a"]
    : ["#58a6ff", "#79c0ff", "#a5d6ff", "#3fb950", "#d2a8ff", "#ffa657", "#f0883e"];
  const cacheKey = conversations
    .map((conversation) => `${conversation.id}:${conversation.updatedAt}`)
    .join("|");
  let words = keywordCache.get(cacheKey);
  if (!words) {
    words = extractKeywords(
      conversations.map((conversation) => ({
        title: conversation.title,
        platform: conversation.platform,
        messages: conversation.messages.map((message) => ({
          role: message.role,
          content: message.content,
          thinking: message.thinking,
        })),
      })),
      { maxKeywords: MAX_WORDS, includeAssistant: false },
    ).map((item) => ({ word: item.word, score: item.score }));
    keywordCache.set(cacheKey, words);
  }
  if (words.length === 0) {
    return {
      graphic: [
        {
          type: "text",
          left: "center",
          top: "middle",
          style: { text: "还没有可分析的关键词", fill: emptyText, fontSize: 12 },
        },
      ],
      series: [],
    };
  }
  return {
    backgroundColor: "transparent",
    tooltip: {
      backgroundColor: tooltipBg,
      borderColor: tooltipBorder,
      textStyle: { color: tooltipText, fontSize: 12 },
      formatter: (params: unknown) => {
        const value = params as { name?: string; value?: number };
        return `${value.name ?? ""} · ${(value.value ?? 0).toFixed(1)}`;
      },
    },
    series: [
      {
        type: "wordCloud",
        shape: "circle",
        left: "center",
        top: "center",
        width: "94%",
        height: "94%",
        sizeRange: [12, 46],
        rotationRange: [0, 0],
        gridSize: 8,
        drawOutOfBound: false,
        textStyle: {
          fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace",
          color: () => palette[Math.floor(Math.random() * palette.length)],
        },
        data: words.map((word) => ({ name: word.word, value: word.score })),
      },
    ],
  };
}

function ensureDashboardPanel(): HTMLElement {
  const existing = panelState.get(DASHBOARD_TAB);
  if (existing) return existing.element;
  const section = document.createElement("section");
  section.className = "tab-panel dashboard-panel";
  section.dataset.tabId = DASHBOARD_TAB;
  section.innerHTML = `
    <div class="dashboard-scroll">
      <header class="dashboard-head">
        <div>
          <p class="eyebrow">INSIGHT / LOCAL MEMORY</p>
          <h1>你的记忆地图</h1>
          <p class="dashboard-subtitle">API 对话与导入历史在同一张本地地图上持续生长。</p>
        </div>
        <button class="button secondary" type="button" data-action="import-history">＋ 导入历史</button>
      </header>
      <section class="onboarding-card" data-onboarding hidden>
        <p class="eyebrow">FIRST RUN / 三十秒开始</p>
        <h2>让本地记忆开始生长</h2>
        <p>你的对话只保存在本机 IndexedDB。先导入自己的历史，或加载一份内置示例记忆看看它如何工作。</p>
        <div class="onboarding-actions">
          <button class="button primary" type="button" data-action="import-history">导入历史 JSON / ZIP</button>
          <button class="button secondary" type="button" data-action="load-demo">加载内置示例记忆</button>
        </div>
        <span class="onboarding-foot">不联网 · 不上传 · 不需要扩展或本地服务</span>
      </section>
      <div class="stats-grid">
        <article class="stat-card"><span class="stat-label">对话</span><strong data-stat="conversations">0</strong><span class="stat-foot">全部记忆</span></article>
        <article class="stat-card"><span class="stat-label">消息</span><strong data-stat="messages">0</strong><span class="stat-foot">API + 导入</span></article>
        <article class="stat-card"><span class="stat-label">正文字符</span><strong data-stat="characters">0</strong><span class="stat-foot">本地索引</span></article>
        <article class="stat-card"><span class="stat-label">活跃天</span><strong data-stat="activeDays">0</strong><span class="stat-foot">有对话记录</span></article>
      </div>
      <section class="chart-card">
        <header class="chart-head"><div><h2>活跃度热力图</h2><p>每一天留下的消息密度</p></div><span class="chart-tag">365 DAYS</span></header>
        <div class="heatmap-chart" data-chart="heatmap"></div>
      </section>
      <section class="chart-card">
        <header class="chart-head"><div><h2>记忆关键词</h2><p>只统计你的提问，按 TF-IDF 排序</p></div><span class="chart-tag">TF-IDF</span></header>
        <div class="wordcloud-chart" data-chart="wordcloud"></div>
      </section>
    </div>`;
  panelsEl.append(section);
  const heatEl = section.querySelector<HTMLElement>('[data-chart="heatmap"]');
  const wordEl = section.querySelector<HTMLElement>('[data-chart="wordcloud"]');
  if (!heatEl || !wordEl) throw new Error("洞察图表容器缺失");
  const heat = echarts.init(heatEl, undefined, { renderer: "canvas" });
  const word = echarts.init(wordEl, undefined, { renderer: "canvas" });
  panelState.set(DASHBOARD_TAB, { element: section, charts: { heat, word } });
  refreshDashboard();
  return section;
}

function refreshDashboard(): void {
  const state = panelState.get(DASHBOARD_TAB);
  if (!state?.charts) return;
  const stats = buildDashboardStats();
  const onboarding = state.element.querySelector<HTMLElement>("[data-onboarding]");
  if (onboarding) onboarding.hidden = stats.conversations > 0;
  state.element.querySelectorAll<HTMLElement>("[data-stat]").forEach((element) => {
    const key = element.dataset.stat as keyof DashboardStats;
    const value = stats[key] ?? 0;
    element.textContent = key === "characters" ? formatNumber(value) : String(value);
  });
  state.charts.heat.setOption(buildHeatmapOption(), true);
  state.charts.word.setOption(buildWordCloudOption(), true);
}

/* ------------------------------------------------------------------ */
/* 对话面板                                                            */
/* ------------------------------------------------------------------ */

function messageHtml(message: UniversalMessage, index: number): string {
  const isUser = message.role === "user";
  const isSystem = message.role === "system";
  const refs = !isUser && !isSystem ? message.memoryRefs ?? [] : [];
  const memoryRefs = refs.length
    ? `<details class="memory-refs">
        <summary>📎 已参考 ${refs.length} 篇本地记忆</summary>
        <div class="memory-ref-list">
          ${refs
            .map(
              (ref) => `<button type="button" class="memory-ref" data-memory-conversation="${escapeHtml(ref.conversationId)}">
                <span>${escapeHtml(ref.title)}</span><span>打开记忆 →</span>
              </button>`,
            )
            .join("")}
        </div>
      </details>`
    : "";
  const extract = !isUser && !isSystem && message.content.trim()
    ? `<button type="button" class="message-action extract-template" data-action="extract-template" data-message-index="${index}">💡 提取为模板</button>`
    : "";
  return `<article class="message ${isUser ? "is-user" : isSystem ? "is-system" : "is-assistant"}" data-message-index="${index}">
    <div class="message-avatar" aria-hidden="true">${isUser ? "You" : isSystem ? "SYS" : "AI"}</div>
    <div class="message-body">
      <header class="message-meta">
        <span class="message-role">${isUser ? "YOU" : isSystem ? "SYSTEM" : "MEMORY AI"}</span>
        ${!isUser && !isSystem ? `<span class="message-provider">[${escapeHtml(message.providerName || message.model || "local")}]</span>` : ""}
        <time>${formatDate(message.createdAt)}</time>
        ${extract}
      </header>
      <div class="message-content">${renderMarkdown(message.content)}</div>
      ${memoryRefs}
    </div>
  </article>`;
}

function ensureConversationPanel(tab: TabState): HTMLElement {
  const existing = panelState.get(tab.id);
  if (existing) {
    refreshConversationPanel(tab);
    return existing.element;
  }
  const section = document.createElement("section");
  section.className = "tab-panel conversation-panel";
  section.dataset.tabId = tab.id;
  section.innerHTML = `
    <header class="conversation-head">
      <div class="conversation-title-wrap">
        <p class="eyebrow">LOCAL CONTEXT / CONVERSATION</p>
        <h1 data-conv-title>新对话</h1>
        <p class="conversation-meta" data-conv-meta>尚未开始</p>
      </div>
      <div class="conversation-head-actions">
        <button class="icon-button danger" type="button" data-action="delete-conversation" title="删除这段记忆" aria-label="删除这段记忆">⌫</button>
        <span class="context-badge" data-context-badge>CONTEXT · 10 MSG</span>
      </div>
    </header>
    <div class="conv-scroll">
      <div class="messages" data-messages></div>
    </div>
    <div class="composer-wrap">
      <div class="composer-tools">
        <select class="provider-select" data-provider-select aria-label="切换模型提供商">${providerOptionsHtml()}</select>
        <button type="button" class="memory-toggle is-on" data-action="toggle-memory" aria-pressed="true">🧠 挂载历史记忆</button>
        <button type="button" class="template-button" data-action="open-templates">⚡ 模板</button>
      </div>
      <div class="api-error" data-api-error hidden></div>
      <div class="context-status" data-context-status hidden></div>
      <div class="context-hint" data-context-hint hidden>
        <span>内容较长，是否先提炼摘要以节省 API 费？</span>
        <button type="button" class="text-button" data-action="summary">提炼摘要</button>
      </div>
      <div class="composer">
        <div class="composer-top">
          <textarea class="composer-input" data-composer rows="3" placeholder="继续这段记忆，或直接问一个问题…"></textarea>
          <div class="composer-send-wrap">
            <button class="send-button" type="button" data-action="send" data-tab="${escapeHtml(tab.id)}">
              <span class="send-label">发送</span><span class="send-key">↵</span>
            </button>
            <button class="stop-button" type="button" data-action="stop" data-tab="${escapeHtml(tab.id)}" hidden>停止生成</button>
          </div>
        </div>
        <div class="composer-bottom">
          <span data-stream-status class="composer-status">Enter 发送 · Shift+Enter 换行</span>
          <span class="composer-model" data-composer-model></span>
        </div>
      </div>
    </div>`;
  panelsEl.append(section);
  panelState.set(tab.id, { element: section });
  refreshConversationPanel(tab);
  return section;
}

function refreshConversationPanel(tab: TabState): void {
  const state = panelState.get(tab.id);
  if (!state) return;
  const conversation = getConversation(tab);
  const titleEl = state.element.querySelector<HTMLElement>("[data-conv-title]");
  const metaEl = state.element.querySelector<HTMLElement>("[data-conv-meta]");
  const messagesEl = state.element.querySelector<HTMLElement>("[data-messages]");
  const hintEl = state.element.querySelector<HTMLElement>("[data-context-hint]");
  const contextStatus = state.element.querySelector<HTMLElement>("[data-context-status]");
  const badgeEl = state.element.querySelector<HTMLElement>("[data-context-badge]");
  const input = state.element.querySelector<HTMLTextAreaElement>("[data-composer]");
  if (!titleEl || !metaEl || !messagesEl || !hintEl || !badgeEl || !input) return;
  const providerSelect = state.element.querySelector<HTMLSelectElement>("[data-provider-select]");
  const composerModel = state.element.querySelector<HTMLElement>("[data-composer-model]");
  const active = activeProvider();
  if (providerSelect) {
    providerSelect.innerHTML = providerOptionsHtml();
    if (active) providerSelect.value = active.id;
  }
  if (composerModel) composerModel.textContent = active ? `${providerLabel(active)} · ${active.model}` : "未配置模型";

  titleEl.textContent = conversation ? conversationTitle(conversation) : "新对话";
  metaEl.textContent = conversation
    ? `${conversation.messages.length} 条消息 · ${conversation.source === "api" ? "API 生成" : "导入历史"} · 更新于 ${formatDate(conversation.updatedAt)}`
    : "从一个问题开始，回答会自动沉淀为本地记忆。";
  badgeEl.textContent = summaryMode.has(tab.id) ? "SUMMARY MODE" : "CONTEXT · 10 MSG";
  badgeEl.classList.toggle("is-summary", summaryMode.has(tab.id));
  const memoryToggle = state.element.querySelector<HTMLButtonElement>('[data-action="toggle-memory"]');
  if (memoryToggle) {
    const mounted = tab.memoryMounted !== false;
    memoryToggle.classList.toggle("is-on", mounted);
    memoryToggle.setAttribute("aria-pressed", String(mounted));
    memoryToggle.textContent = mounted ? "🧠 挂载历史记忆" : "🧠 历史记忆已关闭";
  }

  if (conversation && conversation.messages.length > 0) {
    if (streamingTabId !== tab.id) {
      messagesEl.innerHTML = conversation.messages.map(messageHtml).join("");
      hardenCodeBlocks(messagesEl);
    }
  } else if (!draftAssistant.has(tab.id)) {
    messagesEl.innerHTML = `<div class="conversation-empty">
      <span class="empty-orbit">◎</span>
      <h2>把一个问题留给记忆</h2>
      <p>回答会与当前对话的历史上下文一起发给模型；结束后自动写入本地记忆库。</p>
    </div>`;
  }

  const chars = conversation ? totalChars(conversation) : 0;
  const hasContext = Boolean(conversation && conversation.messages.length > 0);
  if (contextStatus) {
    contextStatus.hidden = !hasContext;
    contextStatus.innerHTML = hasContext
      ? `<span class="context-status-dot"></span>上下文已连接（最近 ${Math.min(10, conversation!.messages.length)} 条）${
          summaryMode.has(tab.id) ? `<span class="context-status-mode">摘要模式</span>` : ""
        }`
      : "";
  }
  hintEl.hidden = chars <= 8000 || summaryMode.has(tab.id);
  const status = state.element.querySelector<HTMLElement>("[data-stream-status]");
  if (status && streamingTabId !== tab.id) {
    status.textContent = chars > 8000 ? "上下文较长 · 已启用滑动窗口 · 可选摘要" : "Enter 发送 · Shift+Enter 换行";
  }
  if (tab.inputDraft && input.value !== tab.inputDraft && streamingTabId !== tab.id) {
    input.value = tab.inputDraft;
  }
  input.disabled = streamingTabId === tab.id;
}

function updateStreamingUi(tabId: string, streaming: boolean, status = ""): void {
  const state = panelState.get(tabId);
  if (!state) return;
  const send = state.element.querySelector<HTMLButtonElement>('[data-action="send"]');
  const stop = state.element.querySelector<HTMLButtonElement>('[data-action="stop"]');
  const input = state.element.querySelector<HTMLTextAreaElement>("[data-composer]");
  const statusEl = state.element.querySelector<HTMLElement>("[data-stream-status]");
  if (send) send.hidden = streaming;
  if (stop) stop.hidden = !streaming;
  if (input) input.disabled = streaming;
  if (statusEl) statusEl.textContent = status || (streaming ? "正在生成…" : "Enter 发送 · Shift+Enter 换行");
}

function scrollToBottom(tabId: string): void {
  const scroller = panelState.get(tabId)?.element.querySelector<HTMLElement>(".conv-scroll");
  if (scroller) scroller.scrollTop = scroller.scrollHeight;
}

/* ------------------------------------------------------------------ */
/* 发送 / 上下文继承                                                   */
/* ------------------------------------------------------------------ */

function toApiMessages(conversation: UniversalConversation): ChatMessage[] {
  return conversation.messages
    .filter((message) => message.role !== "system")
    .slice(-10)
    .map((message) => ({
      role: message.role === "assistant" ? "assistant" : "user",
      content: message.content,
    }));
}

async function summarizeHistory(conversation: UniversalConversation): Promise<string> {
  const text = conversation.messages
    .map((message) => `${message.role === "user" ? "用户" : "助手"}：${message.content}`)
    .join("\n\n")
    .slice(-30_000);
  return completeOnce(activeApiConfig(), [
    {
      role: "system",
      content:
        "你是对话记忆压缩器。请把下面的历史对话压缩成一段高信息密度摘要，保留用户目标、关键事实、已做决定、未完成事项和重要实体。不要编造。只输出摘要正文。",
    },
    { role: "user", content: text },
  ]);
}

async function sendMessage(tabId: string): Promise<void> {
  const tab = tabs.find((item) => item.id === tabId);
  if (!tab || streamingTabId) return;
  const provider = activeProvider();
  if (!provider?.apiKey.trim()) {
    showToast("请先在设置中添加并配置模型提供商");
    openSettings();
    return;
  }
  const apiConfig = activeApiConfig();
  const state = panelState.get(tabId);
  const input = state?.element.querySelector<HTMLTextAreaElement>("[data-composer]");
  const text = (input?.value ?? tab.inputDraft ?? "").trim();
  if (!text) return;

  let conversation = getConversation(tab);
  const isNew = !conversation;
  if (!conversation) {
    const now = Date.now();
    conversation = {
      id: uid("api"),
      title: text.slice(0, 34) || "新对话",
      platform: "deepseek",
      source: "api",
      model: provider.model,
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    conversations.push(conversation);
    tab.conversationId = conversation.id;
    tab.draft = false;
    tab.title = conversationTitle(conversation);
  }

  const prior = [...conversation.messages];
  const chars = prior.reduce((sum, message) => sum + message.content.length, 0);
  const useSummary = chars > 8000 && summaryMode.has(tabId);
  const memoryRefs: MemoryReference[] =
    tab.memoryMounted !== false ? retrieveMemory(text, conversations, conversation.id, 2) : [];
  const now = Date.now();
  const userMessage: UniversalMessage = {
    id: uid("msg"),
    role: "user",
    content: text,
    createdAt: now,
    source: "api",
    model: provider.model,
  };
  conversation.messages.push(userMessage);
  conversation.updatedAt = now;
  if (isNew) conversation.title = text.slice(0, 34) || "新对话";

  clearApiError(tabId);
  if (input) input.value = "";
  tab.inputDraft = "";
  const tabState = panelState.get(tabId);
  if (tabState) {
    const messagesEl = tabState.element.querySelector<HTMLElement>("[data-messages]");
    if (messagesEl) {
      const empty = messagesEl.querySelector(".conversation-empty");
      if (empty) messagesEl.innerHTML = "";
      messagesEl.insertAdjacentHTML("beforeend", messageHtml(userMessage, conversation.messages.length - 1));
      hardenCodeBlocks(messagesEl);
    }
  }
  renderTabs();
  refreshConversationPanel(tab);
  scrollToBottom(tabId);

  let contextMessages: ChatMessage[] = toApiMessages(conversation).slice(0, -1);
  let assistantMessage: UniversalMessage | null = null;
  try {
    if (useSummary) {
      updateStreamingUi(tabId, true, "正在提炼历史摘要…");
      const summary = await summarizeHistory({
        ...conversation,
        messages: prior,
      });
      contextMessages = [
        {
          role: "system",
          content: `以下是当前长对话的历史摘要，请基于它保持连续性，不要向用户复述摘要：\n\n${summary}`,
        },
        { role: "user", content: text },
      ];
    } else {
      contextMessages = [...contextMessages, { role: "user", content: text }];
    }
    if (memoryRefs.length > 0) {
      contextMessages = [
        { role: "system", content: buildMemorySystemPrompt(memoryRefs) },
        ...contextMessages,
      ];
    }

    assistantMessage = {
      id: uid("msg"),
      role: "assistant",
      content: "",
      createdAt: Date.now(),
      source: "api",
      model: provider.model,
      providerName: providerLabel(provider),
      memoryRefs,
    };
    conversation.messages.push(assistantMessage);
    const assistantIndex = conversation.messages.length - 1;
    const messagesEl = tabState?.element.querySelector<HTMLElement>("[data-messages]");
    if (messagesEl) {
      messagesEl.insertAdjacentHTML(
        "beforeend",
        `<article class="message is-assistant is-streaming" data-message-index="${assistantIndex}">
          <div class="message-avatar" aria-hidden="true">AI</div>
          <div class="message-body">
            <header class="message-meta"><span class="message-role">MEMORY AI</span><time>正在生成</time></header>
            <div class="message-content"><span class="typing-dots"><i></i><i></i><i></i></span></div>
          </div>
        </article>`,
      );
      scrollToBottom(tabId);
    }

    streamingTabId = tabId;
    activeAbort = new AbortController();
    updateStreamingUi(tabId, true, "正在生成…");
    renderTabs();

    let frame = 0;
    let latest = "";
    const answer = await streamCompletion(
      apiConfig,
      contextMessages,
      {
        onDelta: (textNow) => {
          latest = textNow;
          if (frame) return;
          frame = window.requestAnimationFrame(() => {
            frame = 0;
            const target = messagesEl?.querySelector<HTMLElement>(
              `.message[data-message-index="${assistantIndex}"] .message-content`,
            );
            if (target) {
              target.innerHTML = renderMarkdown(latest);
              hardenCodeBlocks(target);
            }
            scrollToBottom(tabId);
          });
        },
      },
      activeAbort.signal,
    );
    if (frame) window.cancelAnimationFrame(frame);
    assistantMessage.content = answer || latest || "（模型没有返回内容）";
    assistantMessage.createdAt = Date.now();
    conversation.updatedAt = Date.now();
    await putConversation(conversation);
    streamingTabId = null;
    activeAbort = null;
    summaryMode.delete(tabId);
    clearApiError(tabId);
    await reloadConversations(false);
    refreshConversationPanel(tab);
    refreshDashboard();
    updateStreamingUi(tabId, false);
    renderSidebar();
    renderTabs();
    scrollToBottom(tabId);
  } catch (error) {
    streamingTabId = null;
    activeAbort = null;
    const message = error instanceof Error ? error.message : String(error);
    if (assistantMessage && !assistantMessage.content.trim()) {
      conversation.messages = conversation.messages.filter((item) => item.id !== assistantMessage?.id);
    }
    conversation.updatedAt = Date.now();
    await putConversation(conversation).catch(() => undefined);
    await reloadConversations(false);
    refreshConversationPanel(tab);
    updateStreamingUi(tabId, false, `生成失败：${message}`);
    showApiError(tabId, error);
  }
}

/* ------------------------------------------------------------------ */
/* 记忆挂载 / 模板 / 防呆                                             */
/* ------------------------------------------------------------------ */

function clearApiError(tabId: string): void {
  const el = panelState.get(tabId)?.element.querySelector<HTMLElement>("[data-api-error]");
  if (el) {
    el.hidden = true;
    el.innerHTML = "";
  }
}

function showApiError(tabId: string, error: unknown): void {
  const el = panelState.get(tabId)?.element.querySelector<HTMLElement>("[data-api-error]");
  if (!el) return;
  const text = apiErrorText(error);
  const status = error instanceof ApiError ? error.status : 0;
  const recharge =
    status === 429
      ? `<a href="https://platform.deepseek.com/top_up" target="_blank" rel="noopener">去官方充值 →</a>`
      : "";
  const settingsAction =
    status === 401
      ? `<button type="button" class="text-button" data-action="open-settings">打开设置</button>`
      : "";
  el.innerHTML = `<span>${escapeHtml(text)}</span><span class="api-error-actions">${settingsAction}${recharge}</span>`;
  el.hidden = false;
  showToast(text);
}

async function loadDemoData(): Promise<void> {
  if (conversations.length > 0 && !window.confirm("当前已有本地记忆。加载内置示例记忆会追加示例对话，是否继续？")) return;
  const demo = createDemoConversations();
  await putConversations(demo);
  await reloadConversations();
  showToast(`已加载 ${demo.length} 条内置示例记忆`);
}

async function deleteCurrentConversation(tabId: string): Promise<void> {
  const tab = tabs.find((item) => item.id === tabId);
  const conversation = tab ? getConversation(tab) : undefined;
  if (!tab || !conversation) return;
  const title = conversationTitle(conversation);
  if (!window.confirm(`删除《${title}》？\n\n这会从本机 IndexedDB 永久删除该对话；删除后 10 秒内可撤销。`)) return;
  const snapshot = JSON.parse(JSON.stringify(conversation)) as UniversalConversation;
  await deleteConversationDb(conversation.id);
  const affected = tabs.filter((item) => item.conversationId === conversation.id);
  for (const item of affected) {
    panelState.get(item.id)?.element.remove();
    panelState.delete(item.id);
    summaryMode.delete(item.id);
    draftAssistant.delete(item.id);
  }
  tabs = tabs.filter((item) => item.conversationId !== conversation.id);
  conversations = conversations.filter((item) => item.id !== conversation.id);
  await reloadConversations(false);
  renderSidebar();
  refreshDashboard();
  setActiveTab(DASHBOARD_TAB);
  renderTabs();
  showUndoToast(`已删除《${title}》`, () => {
    void (async () => {
      await putConversation(snapshot);
      await reloadConversations();
      openConversation(snapshot.id);
      showToast("已恢复对话");
    })();
  });
}

function templateItemHtml(template: PromptTemplate): string {
  return `<button type="button" class="template-item" data-template-id="${escapeHtml(template.id)}">
    <span class="template-item-title">${escapeHtml(template.title)}</span>
    <span class="template-item-preview">${escapeHtml(template.content.slice(0, 140))}</span>
    <span class="template-item-meta">${formatDate(template.createdAt)} · 点击填入输入框</span>
  </button>`;
}

function renderTemplateList(): void {
  if (!templateList) return;
  templateList.innerHTML = templates.length
    ? templates.map(templateItemHtml).join("")
    : `<div class="template-empty"><span>还没有模板</span><span>在任意 AI 回答上悬停，点击「提取为模板」</span></div>`;
}

async function openTemplateModal(): Promise<void> {
  templates = await listPromptTemplates();
  renderTemplateList();
  templateModal.classList.remove("hidden");
}

function closeTemplateModal(): void {
  templateModal.classList.add("hidden");
}

function applyTemplate(templateId: string): void {
  const template = templates.find((item) => item.id === templateId);
  const active = getActiveTab();
  if (!template || active.kind !== "conversation") {
    if (template) showToast("请先打开一个对话，再调用模板");
    return;
  }
  const input = panelState.get(active.id)?.element.querySelector<HTMLTextAreaElement>("[data-composer]");
  if (!input) return;
  input.value = template.content;
  active.inputDraft = template.content;
  input.focus();
  closeTemplateModal();
  showToast("模板已填入输入框，请替换 {{变量}}");
}

async function extractTemplate(tabId: string, messageIndex: number): Promise<void> {
  const tab = tabs.find((item) => item.id === tabId);
  const conversation = tab ? getConversation(tab) : undefined;
  const target = conversation?.messages[messageIndex];
  if (!tab || !conversation || !target || target.role !== "assistant" || !target.content.trim()) return;
  const context = conversation.messages
    .slice(Math.max(0, messageIndex - 5), messageIndex + 1)
    .map((message) => `${message.role === "user" ? "用户" : "助手"}：${message.content}`)
    .join("\n\n");
  showToast("正在提取通用模板…");
  try {
    const content = await completeOnce(activeApiConfig(), [
      {
        role: "system",
        content:
          "你是提示词工程师。请把下面的对话提取成一个可复用的通用 System Prompt，保留任务目标、输入约束、步骤、输出格式和失败处理。" +
          "可替换信息使用 {{变量名}}；不要加入对话中的具体隐私内容。只输出提示词正文，不要解释。",
      },
      { role: "user", content: context },
    ]);
    if (!content.trim()) throw new Error("模型没有返回模板内容");
    const template: PromptTemplate = {
      id: uid("tpl"),
      title: `${conversationTitle(conversation).slice(0, 18)} · 模板`,
      content: content.trim(),
      createdAt: Date.now(),
      sourceConversationId: conversation.id,
    };
    await putPromptTemplate(template);
    templates = await listPromptTemplates();
    showToast("已存入本地模板库");
  } catch (error) {
    showApiError(tabId, error);
  }
}

/* ------------------------------------------------------------------ */
/* 设置 / 导入                                                         */
/* ------------------------------------------------------------------ */

function presetInfo(preset: ProviderPreset) {
  return PROVIDER_PRESETS[preset];
}

function providerStatusText(status: ProviderStatus): string {
  if (status === "ok") return "连接成功";
  if (status === "error") return "Key 无效或连接失败";
  return "尚未测试";
}

function renderProviderList(): void {
  if (settings.providers.length === 0) {
    providerList.innerHTML = `<div class="provider-empty">
      <strong>还没有模型提供商</strong>
      <span>添加 DeepSeek、Kimi 或任意 OpenAI 兼容服务，之后可在对话顶部随时切换。</span>
    </div>`;
    return;
  }
  const activeId = activeProvider()?.id;
  providerList.innerHTML = settings.providers
    .map(
      (provider) => `<article class="provider-card ${provider.id === activeId ? "is-active" : ""}" data-provider-id="${escapeHtml(provider.id)}">
        <span class="provider-status-dot is-${provider.status}" title="${escapeHtml(providerStatusText(provider.status))}"></span>
        <div class="provider-copy">
          <div class="provider-title">
            <strong>${escapeHtml(providerLabel(provider))}</strong>
            ${provider.id === activeId ? `<span class="provider-active-badge">当前使用</span>` : ""}
          </div>
          <span class="provider-meta">${escapeHtml(presetInfo(provider.preset).label)} · ${escapeHtml(provider.model)}</span>
          <span class="provider-url">${escapeHtml(provider.baseUrl)}</span>
        </div>
        <div class="provider-actions">
          <button class="button ghost provider-edit" type="button" data-provider-edit="${escapeHtml(provider.id)}">编辑</button>
          <button class="button ghost provider-delete" type="button" data-provider-delete="${escapeHtml(provider.id)}">删除</button>
        </div>
      </article>`,
    )
    .join("");
}

function switchProvider(id: string, notify = true): void {
  const provider = settings.providers.find((item) => item.id === id);
  if (!provider) return;
  settings.activeProviderId = id;
  saveSettings();
  renderProviderList();
  refreshAllConversationPanels();
  if (notify) showToast(`已切换到 ${providerLabel(provider)} · ${provider.model}`);
}

function applyPresetDefaults(preset: ProviderPreset): void {
  const info = presetInfo(preset);
  if (!info.baseUrl) return;
  providerBase.value = info.baseUrl;
  providerModel.value = info.model;
  if (!providerAlias.value.trim()) providerAlias.value = info.label;
}

function openProviderEditor(providerId?: string): void {
  editingProviderId = providerId ?? null;
  const provider = providerId ? settings.providers.find((item) => item.id === providerId) : undefined;
  providerDraftStatus = provider?.status ?? "unknown";
  providerPreset.value = provider?.preset ?? "deepseek";
  providerAlias.value = provider?.alias ?? "";
  providerBase.value = provider?.baseUrl ?? PROVIDER_PRESETS.deepseek.baseUrl;
  providerKey.value = provider?.apiKey ?? "";
  providerModel.value = provider?.model ?? PROVIDER_PRESETS.deepseek.model;
  providerTestStatus.textContent = "";
  providerTestStatus.className = "settings-status";
  (document.getElementById("provider-modal-title") as HTMLElement).textContent = provider ? "编辑模型提供商" : "添加模型提供商";
  providerModal.classList.remove("hidden");
  window.setTimeout(() => providerAlias.focus(), 40);
}

function closeProviderEditor(): void {
  providerModal.classList.add("hidden");
  editingProviderId = null;
}

function readProviderDraft(): ProviderConfig | null {
  const preset = providerPreset.value as ProviderPreset;
  const info = presetInfo(preset);
  const baseUrl = providerBase.value.trim();
  const apiKey = providerKey.value.trim();
  const model = providerModel.value.trim();
  if (!baseUrl || !apiKey || !model) {
    showToast("请完整填写 Base URL、API Key 和默认模型");
    return null;
  }
  return {
    id: editingProviderId ?? uid("provider"),
    preset,
    alias: providerAlias.value.trim() || info.label,
    baseUrl,
    apiKey,
    model,
    status: providerDraftStatus,
    lastTestedAt: providerDraftStatus === "unknown" ? undefined : Date.now(),
  };
}

function saveProviderFromForm(): void {
  const draft = readProviderDraft();
  if (!draft) return;
  if (editingProviderId) {
    const index = settings.providers.findIndex((item) => item.id === editingProviderId);
    if (index >= 0) {
      const previous = settings.providers[index];
      const endpointChanged =
        previous.baseUrl !== draft.baseUrl || previous.apiKey !== draft.apiKey || previous.model !== draft.model;
      settings.providers[index] = {
        ...previous,
        ...draft,
        id: editingProviderId,
        status: endpointChanged ? "unknown" : draft.status,
        lastTestedAt: endpointChanged ? undefined : draft.lastTestedAt,
      };
    }
  } else {
    settings.providers.push(draft);
    settings.activeProviderId = draft.id;
  }
  saveSettings();
  renderProviderList();
  closeProviderEditor();
  refreshAllConversationPanels();
  showToast(`已保存 ${providerLabel(draft)}`);
}

function deleteProvider(providerId: string): void {
  const provider = settings.providers.find((item) => item.id === providerId);
  if (!provider) return;
  if (!window.confirm(`确定删除模型提供商“${providerLabel(provider)}”吗？`)) return;
  settings.providers = settings.providers.filter((item) => item.id !== providerId);
  if (settings.activeProviderId === providerId) settings.activeProviderId = settings.providers[0]?.id ?? null;
  saveSettings();
  renderProviderList();
  refreshAllConversationPanels();
  showToast(`已删除 ${providerLabel(provider)}`);
}

async function testProviderDraft(): Promise<void> {
  const draft = readProviderDraft();
  if (!draft) return;
  const button = document.getElementById("provider-test") as HTMLButtonElement;
  button.disabled = true;
  providerTestStatus.textContent = "连接中…";
  providerTestStatus.className = "settings-status";
  try {
    await testConnection({ baseUrl: draft.baseUrl, apiKey: draft.apiKey, model: draft.model });
    providerDraftStatus = "ok";
    providerTestStatus.textContent = "连接成功 · API 可用";
    providerTestStatus.classList.add("is-ok");
  } catch (error) {
    providerDraftStatus = "error";
    providerTestStatus.textContent = apiErrorText(error);
    providerTestStatus.classList.add("is-error");
  } finally {
    button.disabled = false;
  }
}

function applySidebarCollapsed(collapsed: boolean, persist = true): void {
  app.classList.toggle("is-sidebar-collapsed", collapsed);
  sidebarToggle.setAttribute("aria-expanded", String(!collapsed));
  sidebarToggle.setAttribute("aria-label", collapsed ? "展开侧边栏" : "折叠侧边栏");
  sidebarToggle.title = collapsed ? "展开侧边栏" : "折叠侧边栏";
  if (persist) localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0");
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function refreshStorageInfo(): Promise<void> {
  if (!isTauriRuntime()) {
    storagePath.textContent = "浏览器 IndexedDB（仅本机）";
    storagePathHint.textContent = "网页版没有可更换的本地目录；桌面端支持自定义数据目录。";
    changeStoragePath.disabled = true;
    return;
  }
  changeStoragePath.disabled = false;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const info = await invoke<{ path: string; defaultPath: string; isDefault: boolean }>("get_storage_info");
    storagePath.textContent = info.path;
    storagePathHint.textContent = info.isDefault
      ? "当前为默认目录。更换目录时会询问是否迁移旧数据。"
      : "当前为自定义目录。更换目录时会询问是否迁移旧数据。";
  } catch (error) {
    storagePath.textContent = "无法读取数据目录";
    storagePathHint.textContent = error instanceof Error ? error.message : String(error);
  }
}

async function chooseStoragePath(): Promise<void> {
  if (!isTauriRuntime()) {
    showToast("网页版不支持更换数据目录");
    return;
  }
  try {
    const [{ open, confirm }, { invoke }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/api/core"),
    ]);
    const selected = await open({ directory: true, multiple: false, title: "选择数据存储目录" });
    const path = Array.isArray(selected) ? selected[0] : selected;
    if (!path) return;
    const migrate = await confirm("是否将旧目录中的数据迁移到新目录？", {
      title: "更换数据存储目录",
      kind: "warning",
    });
    const info = await invoke<{ path: string; defaultPath: string; isDefault: boolean }>("set_storage_path", {
      path,
      migrate,
    });
    storagePath.textContent = info.path;
    storagePathHint.textContent = migrate ? "已迁移旧数据并切换目录。" : "已切换目录；旧数据保留在原目录。";
    await writeNativeSnapshot();
    showToast(migrate ? "数据目录已更换并迁移" : "数据目录已更换");
  } catch (error) {
    showToast(`更换目录失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

async function writeNativeSnapshot(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("write_data_file", {
      content: JSON.stringify({ version: 4, conversations, templates, settings }, null, 2),
    });
  } catch {
    // 快照失败不阻断聊天；下次保存或更换目录会再次尝试。
  }
}

let snapshotTimer = 0;
function scheduleNativeSnapshot(): void {
  if (!isTauriRuntime()) return;
  window.clearTimeout(snapshotTimer);
  snapshotTimer = window.setTimeout(() => void writeNativeSnapshot(), 400);
}

function openSettings(): void {
  renderProviderList();
  applyTheme();
  settingsStorage.textContent = `${conversations.length} 条对话 · IndexedDB · 本机`;
  void refreshStorageInfo();
  settingsModal.classList.remove("hidden");
}

function closeSettings(): void {
  settingsModal.classList.add("hidden");
}

function refreshAllConversationPanels(): void {
  for (const tab of tabs) {
    if (tab.kind === "conversation") refreshConversationPanel(tab);
  }
  updateProviderSelects();
}

async function importFile(file: File): Promise<void> {
  showToast(`正在解析 ${file.name}…`);
  try {
    const result = await importHistoryFile(file, (text) => showToast(text));
    if (result.conversations.length === 0) {
      showToast("文件里没有识别出对话");
      return;
    }
    await putConversations(result.conversations);
    await reloadConversations();
    showToast(`已导入 ${result.conversations.length} 条对话${result.skipped ? `，跳过 ${result.skipped} 条` : ""}`);
    closeSettings();
  } catch (error) {
    showToast(`导入失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

/* ------------------------------------------------------------------ */
/* 数据同步                                                            */
/* ------------------------------------------------------------------ */

async function reloadConversations(render = true): Promise<void> {
  conversations = await listConversations();
  keywordCache.clear();
  if (render) {
    renderSidebar();
    refreshDashboard();
  }
  scheduleNativeSnapshot();
}

function updateTabTitles(): void {
  for (const tab of tabs) {
    if (tab.kind === "conversation" && tab.conversationId) {
      const conversation = getConversation(tab);
      if (conversation) tab.title = conversationTitle(conversation);
    }
  }
}

/* ------------------------------------------------------------------ */
/* 事件                                                                */
/* ------------------------------------------------------------------ */

function bindEvents(): void {
  document.getElementById("new-chat")?.addEventListener("click", createDraftTab);
  document.getElementById("open-dashboard")?.addEventListener("click", () => setActiveTab(DASHBOARD_TAB));
  document.getElementById("open-settings")?.addEventListener("click", openSettings);
  document.getElementById("tab-settings")?.addEventListener("click", openSettings);
  document.getElementById("settings-close")?.addEventListener("click", closeSettings);
  document.getElementById("settings-save")?.addEventListener("click", closeSettings);
  sidebarToggle.addEventListener("click", () => applySidebarCollapsed(!app.classList.contains("is-sidebar-collapsed")));
  changeStoragePath.addEventListener("click", () => void chooseStoragePath());
  document.getElementById("provider-add")?.addEventListener("click", () => openProviderEditor());
  document.getElementById("provider-close")?.addEventListener("click", closeProviderEditor);
  document.getElementById("provider-cancel")?.addEventListener("click", closeProviderEditor);
  document.getElementById("provider-save")?.addEventListener("click", saveProviderFromForm);
  document.getElementById("provider-test")?.addEventListener("click", () => void testProviderDraft());
  providerPreset.addEventListener("change", () => applyPresetDefaults(providerPreset.value as ProviderPreset));
  providerList.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const edit = target.closest<HTMLElement>("[data-provider-edit]");
    if (edit?.dataset.providerEdit) {
      event.stopPropagation();
      openProviderEditor(edit.dataset.providerEdit);
      return;
    }
    const remove = target.closest<HTMLElement>("[data-provider-delete]");
    if (remove?.dataset.providerDelete) {
      event.stopPropagation();
      deleteProvider(remove.dataset.providerDelete);
      return;
    }
    const card = target.closest<HTMLElement>("[data-provider-id]");
    if (card?.dataset.providerId) switchProvider(card.dataset.providerId);
  });
  providerModal.addEventListener("click", (event) => {
    if (event.target === providerModal) closeProviderEditor();
  });
  panelsEl.addEventListener("change", (event) => {
    const select = (event.target as HTMLElement).closest<HTMLSelectElement>("[data-provider-select]");
    if (select) switchProvider(select.value, true);
  });
  document.getElementById("settings-info")?.addEventListener("click", () =>
    showToast("数据只保存在本机 IndexedDB；API Key 仅保存在本机，不经过任何中转服务。"),
  );
  document.getElementById("import-button")?.addEventListener("click", () => fileInput.click());
  document.getElementById("settings-import")?.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (file) void importFile(file);
  });
  settingsModal.addEventListener("click", (event) => {
    const themeButton = (event.target as HTMLElement).closest<HTMLElement>("[data-theme-mode]");
    if (themeButton?.dataset.themeMode) {
      setTheme(themeButton.dataset.themeMode as AppSettings["theme"]);
      return;
    }
    if (event.target === settingsModal) closeSettings();
  });
  document.getElementById("template-close")?.addEventListener("click", closeTemplateModal);
  templateModal.addEventListener("click", (event) => {
    if (event.target === templateModal) closeTemplateModal();
    const item = (event.target as HTMLElement).closest<HTMLElement>("[data-template-id]");
    if (item?.dataset.templateId) applyTemplate(item.dataset.templateId);
  });

  searchEl.addEventListener("input", handleSearchInput);
  searchEl.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      window.clearTimeout(searchDebounce);
      openIntentSearch(searchEl.value);
    }
  });
  document.addEventListener("keydown", (event) => {
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && event.key.toLowerCase() === "k") {
      event.preventDefault();
      searchEl.focus();
      searchEl.select();
    } else if (modifier && event.key.toLowerCase() === "n") {
      event.preventDefault();
      createDraftTab();
    } else if (event.key === "Escape") {
      if (!settingsModal.classList.contains("hidden")) closeSettings();
      else if (document.activeElement === searchEl) {
        searchEl.value = "";
        renderSidebar();
        searchEl.blur();
      }
    }
  });

  historyEl.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-conversation-id]");
    if (target?.dataset.conversationId) openConversation(target.dataset.conversationId);
  });

  tabsEl.addEventListener("click", (event) => {
    const close = (event.target as HTMLElement).closest<HTMLElement>("[data-close-tab]");
    if (close?.dataset.closeTab) {
      event.stopPropagation();
      closeTab(close.dataset.closeTab);
      return;
    }
    const tab = (event.target as HTMLElement).closest<HTMLElement>("[data-tab-id]");
    if (tab?.dataset.tabId) setActiveTab(tab.dataset.tabId);
  });
  tabsEl.addEventListener("dragstart", (event) => {
    const tab = (event.target as HTMLElement).closest<HTMLElement>("[data-tab-id]");
    dragTabId = tab?.dataset.tabId ?? null;
    tab?.classList.add("is-dragging");
    event.dataTransfer?.setData("text/plain", dragTabId ?? "");
  });
  tabsEl.addEventListener("dragend", () => {
    dragTabId = null;
    tabsEl.querySelectorAll(".tab").forEach((tab) => tab.classList.remove("is-dragging", "drag-over"));
  });
  tabsEl.addEventListener("dragover", (event) => {
    event.preventDefault();
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-tab-id]");
    tabsEl.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("drag-over", tab === target));
  });
  tabsEl.addEventListener("drop", (event) => {
    event.preventDefault();
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-tab-id]");
    const targetId = target?.dataset.tabId;
    if (!dragTabId || !targetId || targetId === dragTabId) return;
    const from = tabs.findIndex((tab) => tab.id === dragTabId);
    const to = tabs.findIndex((tab) => tab.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = tabs.splice(from, 1);
    tabs.splice(to, 0, moved);
    renderTabs();
  });

  panelsEl.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const action = target.closest<HTMLElement>("[data-action]")?.dataset.action;
    const active = getActiveTab();
    if (action === "import-history") fileInput.click();
    if (action === "load-demo") void loadDemoData();
    if (action === "open-settings") openSettings();
    if (action === "open-templates") void openTemplateModal();
    if (action === "toggle-memory") {
      active.memoryMounted = active.memoryMounted === false;
      refreshConversationPanel(active);
      showToast(active.memoryMounted === false ? "已关闭历史记忆挂载" : "已开启历史记忆挂载");
    }
    if (action === "extract-template") {
      const index = Number(target.closest<HTMLElement>("[data-message-index]")?.dataset.messageIndex);
      if (Number.isInteger(index)) void extractTemplate(active.id, index);
    }
    if (action === "delete-conversation") void deleteCurrentConversation(active.id);
    if (action === "summary") {
      summaryMode.add(active.id);
      refreshConversationPanel(active);
      showToast("已启用摘要继承；下一次发送会先提炼历史");
    }
    if (action === "send") {
      void sendMessage(active.id);
    }
    if (action === "stop" && activeAbort) {
      activeAbort.abort();
    }
    const memoryRef = target.closest<HTMLElement>("[data-memory-conversation]");
    if (memoryRef?.dataset.memoryConversation) {
      openConversation(memoryRef.dataset.memoryConversation);
      return;
    }
    const searchRef = target.closest<HTMLElement>("[data-search-conversation]");
    if (searchRef?.dataset.searchConversation) {
      openConversation(searchRef.dataset.searchConversation);
      return;
    }
  });

  panelsEl.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement;
    if (target.matches("[data-composer]")) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        void sendMessage(getActiveTab().id);
      }
      const tab = getActiveTab();
      tab.inputDraft = (target as HTMLTextAreaElement).value;
    }
  });

  panelsEl.addEventListener("input", (event) => {
    const target = event.target as HTMLElement;
    if (target.matches("[data-composer]")) {
      const tab = getActiveTab();
      tab.inputDraft = (target as HTMLTextAreaElement).value;
    }
  });

  panelsEl.addEventListener("scroll", (event) => {
    const target = event.target as HTMLElement;
    if (target.matches(".conv-scroll")) {
      const tab = getActiveTab();
      tab.scrollTop = target.scrollTop;
    }
  }, true);

  window.addEventListener("resize", () => {
    const charts = panelState.get(DASHBOARD_TAB)?.charts;
    charts?.heat.resize();
    charts?.word.resize();
  });
  window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
    if (settings.theme === "system") applyTheme();
  });
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

async function boot(): Promise<void> {
  applySidebarCollapsed(localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1", false);
  bindEvents();
  applyTheme();
  updateModelBadge();
  updateProviderSelects();
  templates = await listPromptTemplates().catch(() => []);
  await reloadConversations(false);
  await purgeLegacyMockArtifacts();
  renderSidebar();
  ensureDashboardPanel();
  setActiveTab(DASHBOARD_TAB);
  updateTabTitles();
  renderTabs();
}

void setupWindowChrome();
void boot();
