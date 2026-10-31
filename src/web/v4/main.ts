import * as echarts from "echarts";
import QRCode from "qrcode";
import "echarts-wordcloud";
import { escapeHtml } from "../html";
import { setupWindowChrome, listenTauriEvent, tauriInvoke } from "../tauri";
import { extractKeywords } from "../keywords";
import { hardenCodeBlocks, renderMarkdown } from "../markdown";
import { buildHeatmap } from "../stats";
import { ApiError, apiErrorText, testConnection, completeOnce, streamCompletion, type ChatMessage } from "./api";
import {
  deleteConversation as deleteConversationDb,
  listConversations,
  listDeletedConversations,
  softDeleteConversation,
  restoreConversation,
  purgeConversation,
  purgeExpiredDeleted,
  listPromptTemplates,
  loadDatabase,
  loadNativeSettings,
  putConversation,
  putConversations,
  putPromptTemplate,
  deletePromptTemplate,
  saveNativeSettings,
  loadUsageStats,
  saveUsageStats,
  clearDataCache,
  loadLegacyNativeSnapshot,
  removeLegacyNativeSnapshot,
  SaveFailedError,
  isTauriRuntime as isTauriDataRuntime,
} from "./data";
import { importHistoryFile } from "./import";
import { ensureLicenseGate } from "./license";
import { runScanSync } from "./sync-import";
import {
  hasAndroidBackupBridge,
  pickBackupFile,
  saveBackupToDownloads,
  setStatusBarLight,
  shareBackupFile,
  statusBarHeightCss,
} from "./android-bridge";
import { buildMemorySystemPrompt, retrieveMemory } from "./memory";
import { createDemoConversations } from "./demo";
import {
  buildBranchConversation,
  stripBranchPrefix,
  type BranchMode,
} from "./fork";
import {
  EXPORT_LABELS,
  exportConversations,
  openOutputFolder,
  summarizeExportResult,
  type ExportFormat,
  type ExportFormatChoice,
} from "./export";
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
  type InheritMode,
  type TokenUsage,
  type UsageStats,
  emptyUsageStats,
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
let usageStats: UsageStats = emptyUsageStats();
let settingsSaveTimer = 0;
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
/** 左侧列表「选择模式」：进入后每项显示复选框，用于批量导出。 */
let selectionMode = false;
const selectedConversationIds = new Set<string>();
/** 点某条 AI 回复后待确认的分支来源。 */
let pendingFork: { messageIndex: number } | null = null;
/** 左侧树状列表：展开了哪些父对话（有子分支的对话 id）。默认折叠。 */
const expandedBranchParents = new Set<string>();
/** 消息多选模式：当前对话中被选中的消息索引。 */
const selectedMessageIndexes = new Set<number>();
let multiSelectModeTab: string | null = null;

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
    enabled: raw.enabled !== false,
  };
}

function isLegacyMockProvider(provider: ProviderConfig): boolean {
  // 只认模型名：旧实现还按 provider.id 模糊匹配（"mock" / "mock-*"），
  // 用户自己起的 id 一旦命中就会被当成内置 mock，配置在启动时被删掉。
  return provider.model.trim().toLowerCase() === "mock-model";
}

/**
 * 只认旧版内置 mock 模型的精确标记（模型名 / 消息模型名）。
 * 旧实现还按「标题含 mock」「providerName 含 mock」模糊匹配，会把用户自己的
 * 真实对话（例如标题里写了 mock）一起删掉，且启动时无条件执行，数据不可逆。
 */
function isLegacyMockConversation(conversation: UniversalConversation): boolean {
  return (
    conversation.model?.trim().toLowerCase() === "mock-model" ||
    conversation.messages.some(
      (message) => message.model?.trim().toLowerCase() === "mock-model",
    )
  );
}

const LEGACY_MOCK_PURGE_KEY = "memory-terminal.purged-legacy-mock.v1";

async function purgeLegacyMockArtifacts(): Promise<void> {
  // 历史清理只在首次运行执行一次，之后不再扫描用户数据。
  try {
    if (localStorage.getItem(LEGACY_MOCK_PURGE_KEY) === "1") return;
  } catch {
    /* localStorage 不可用时仍执行一次精确清理。 */
  }
  // provider 的清理由 normalizeSettings 在加载/保存时按同一精确规则完成，
  // 这里不再重复写配置（原来这段是无条件执行的死代码）。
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
  try {
    localStorage.setItem(LEGACY_MOCK_PURGE_KEY, "1");
  } catch {
    /* 写入失败只会让下次启动再执行一次精确清理。 */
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
      enabled: true,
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
  setStatusBarLight(theme === "light");
  // 桌面设置页用 data-theme-mode，手机设置页用 data-theme-set：
  // 两套按钮共用同一个 settings.theme，选中态必须一起刷，否则手机端永远停在「暗色」。
  document.querySelectorAll<HTMLElement>("[data-theme-mode], [data-theme-set]").forEach((button) => {
    const mode = button.dataset.themeMode ?? button.dataset.themeSet;
    button.classList.toggle("is-active", mode === settings.theme);
  });
}

function setTheme(mode: AppSettings["theme"]): void {
  settings.theme = mode;
  saveSettings();
  applyTheme();
  refreshDashboard();
  // 图表颜色来自主题变量：桌面洞察面板与手机【洞察与统计】都要重画，
  // 否则亮色下热力图仍是深底、词云仍是暗色系。
  window.setTimeout(refreshAllCharts, 60);
}

function activeProvider(): ProviderConfig | undefined {
  // 多模型池：只有 enabled 的模型参与运行
  const enabled = settings.providers.filter((provider) => provider.enabled);
  return enabled.find((provider) => provider.id === settings.activeProviderId) ?? enabled[0];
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
  // localStorage 始终镜像一份：网页版是唯一存储；桌面版启动首屏也靠它兜底。
  // 桌面版仍以 config.json（原生设置）为准，原生写入成功后它会覆盖这份镜像。
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (error) {
    if (!isTauriRuntime()) showSaveFailure(error);
  }
  window.clearTimeout(settingsSaveTimer);
  settingsSaveTimer = window.setTimeout(() => {
    if (isTauriRuntime()) {
      void saveNativeSettings(settings).catch((error: unknown) => showSaveFailure(error));
    }
  }, 250);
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
  const enabled = settings.providers.filter((provider) => provider.enabled);
  if (enabled.length === 0) return `<option value="">未配置模型（去设置里启用）</option>`;
  return enabled
    .map(
      (provider) =>
        `<option value="${escapeHtml(provider.id)}">${escapeHtml(providerLabel(provider))} · ${escapeHtml(provider.model)}</option>`,
    )
    .join("");
}

type ToastKind = "success" | "error" | "info";

function showToast(message: string, kind: ToastKind = "success"): void {
  window.clearTimeout(toastTimer);
  window.clearTimeout(undoTimer);
  toastEl.classList.remove("is-undo");
  toastEl.classList.toggle("is-error", kind === "error");
  const icon = kind === "error" ? "!" : kind === "info" ? "i" : "✓";
  toastEl.innerHTML = `<span class="toast-icon" aria-hidden="true">${icon}</span><span class="toast-message">${escapeHtml(message)}</span>`;
  toastEl.classList.add("is-visible");
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove("is-visible");
    toastEl.classList.remove("is-error");
  }, 2600);
}

function showUndoToast(message: string, onUndo: () => void): void {
  window.clearTimeout(toastTimer);
  window.clearTimeout(undoTimer);
  toastEl.classList.remove("is-error");
  toastEl.innerHTML = `<span class="toast-icon" aria-hidden="true">✓</span><span class="toast-message">${escapeHtml(message)}</span><button type="button" class="toast-undo">撤销</button>`;
  toastEl.classList.add("is-visible", "is-undo");
  toastEl.querySelector<HTMLButtonElement>(".toast-undo")?.addEventListener("click", () => {
    window.clearTimeout(undoTimer);
    toastEl.classList.remove("is-visible", "is-undo");
    onUndo();
  });
  undoTimer = window.setTimeout(() => toastEl.classList.remove("is-visible", "is-undo"), 10_000);
}

/** 带一个操作按钮的 Toast（例如「打开文件夹」），10 秒内可点。 */
function showActionToast(
  message: string,
  actionLabel: string,
  onAction: () => void,
  kind: ToastKind = "success",
): void {
  window.clearTimeout(toastTimer);
  window.clearTimeout(undoTimer);
  toastEl.classList.toggle("is-error", kind === "error");
  const icon = kind === "error" ? "!" : kind === "info" ? "i" : "✓";
  toastEl.innerHTML = `<span class="toast-icon" aria-hidden="true">${icon}</span><span class="toast-message">${escapeHtml(message)}</span><button type="button" class="toast-undo toast-action">${escapeHtml(actionLabel)}</button>`;
  toastEl.classList.add("is-visible", "is-undo");
  toastEl.querySelector<HTMLButtonElement>(".toast-action")?.addEventListener("click", () => {
    window.clearTimeout(undoTimer);
    toastEl.classList.remove("is-visible", "is-undo");
    onAction();
  });
  undoTimer = window.setTimeout(() => toastEl.classList.remove("is-visible", "is-undo"), 10_000);
}

/** 统一的写盘失败处理：中文提示 + 绝不显示「已保存」。 */
function showSaveFailure(error: unknown): void {
  if (error instanceof SaveFailedError) {
    showToast(error.message, "error");
    return;
  }
  const detail = error instanceof Error && error.message ? `：${error.message}` : "";
  showToast(`保存失败，请检查数据目录权限或磁盘空间${detail}`, "error");
}

function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

/** 单篇/批量导出统一收尾：写入 output 目录 + Toast（带「打开文件夹」）。 */
async function exportWithFeedback(
  items: UniversalConversation[],
  choice: ExportFormatChoice,
): Promise<void> {
  if (items.length === 0) {
    showToast("没有可导出的对话", "info");
    return;
  }
  try {
    const result = await exportConversations(items, choice);
    if (result.success === 0) {
      showToast(`导出失败：${result.failures[0]?.reason ?? "无法写入 output 文件夹"}`, "error");
      return;
    }
    showActionToast(summarizeExportResult(result), "打开文件夹", () => {
      void openOutputFolder().catch((error: unknown) => {
        showToast(`无法打开 output 文件夹：${errorText(error)}`, "error");
      });
    });
  } catch (error) {
    showToast(`导出失败：${errorText(error)}`, "error");
  }
}

async function exportActiveConversation(format: ExportFormat): Promise<void> {
  const conversation = getConversation(getActiveTab());
  if (!conversation) {
    showToast("当前没有可导出的对话", "info");
    return;
  }
  await exportWithFeedback([conversation], format);
}

function exportSelectedConversations(format: ExportFormatChoice): void {
  const items = conversations.filter((item) => selectedConversationIds.has(item.id));
  void exportWithFeedback(items, format);
}

/** 当前搜索过滤后可见的对话（全选只作用于看得见的条目）。 */
function visibleConversations(): UniversalConversation[] {
  const query = searchEl.value.trim().toLowerCase();
  return sortedConversations().filter((conversation) => matchConversation(conversation, query));
}

function toggleSelectAll(): void {
  const visible = visibleConversations();
  if (visible.length === 0) return;
  const allSelected = visible.every((item) => selectedConversationIds.has(item.id));
  for (const item of visible) {
    if (allSelected) selectedConversationIds.delete(item.id);
    else selectedConversationIds.add(item.id);
  }
  renderSelectionBar();
  renderSidebar();
}

/**
 * 收起所有「导出」下拉。
 *
 * 之前只有再点一次按钮才能收起：点到别处、切标签、按 Esc 都不会关，
 * 看起来像「一打开就关不上」。返回是否有菜单被关闭。
 */
function closeExportMenus(): boolean {
  let closed = false;
  document.querySelectorAll<HTMLElement>("[data-export-menu]").forEach((menu) => {
    if (!menu.hidden) {
      menu.hidden = true;
      closed = true;
    }
  });
  document
    .querySelectorAll<HTMLElement>('[data-action="toggle-export-menu"]')
    .forEach((trigger) => trigger.setAttribute("aria-expanded", "false"));
  return closed;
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

async function togglePinned(conversationId: string): Promise<void> {
  const conversation = conversations.find((item) => item.id === conversationId);
  if (!conversation) return;
  const next = !conversation.pinned;
  const previousUpdatedAt = conversation.updatedAt;
  conversation.pinned = next;
  conversation.updatedAt = Date.now();
  try {
    await putConversation(conversation);
  } catch (error) {
    conversation.pinned = !next;
    conversation.updatedAt = previousUpdatedAt;
    renderSidebar();
    showSaveFailure(error);
    return;
  }
  renderSidebar();
  showToast(next ? "已置顶" : "已取消置顶");
}

/* 选择模式：左侧列表批量导出（见布局 #selection-bar）。 */
function renderSelectionBar(): void {
  const bar = document.getElementById("selection-bar");
  const count = document.getElementById("selection-count");
  const toggle = document.getElementById("select-mode-button");
  const exportButton = document.getElementById("selection-export") as HTMLButtonElement | null;
  const selectAll = document.getElementById("selection-select-all") as HTMLButtonElement | null;
  if (bar) bar.classList.toggle("hidden", !selectionMode);
  if (count) count.textContent = `已选 ${selectedConversationIds.size} 项`;
  if (exportButton) exportButton.disabled = selectedConversationIds.size === 0;
  if (selectAll) {
    if (!selectionMode) {
      selectAll.textContent = "全选";
      selectAll.disabled = true;
    } else {
      const visible = visibleConversations();
      const allSelected = visible.length > 0 && visible.every((item) => selectedConversationIds.has(item.id));
      selectAll.textContent = allSelected ? "取消全选" : "全选";
      selectAll.disabled = visible.length === 0;
    }
  }
  if (toggle) {
    toggle.classList.toggle("is-on", selectionMode);
    toggle.setAttribute("aria-pressed", String(selectionMode));
    toggle.textContent = selectionMode ? "✕ 退出选择" : "☑ 选择模式";
  }
}

function toggleSelectionMode(force?: boolean): void {
  selectionMode = force ?? !selectionMode;
  if (!selectionMode) selectedConversationIds.clear();
  renderSelectionBar();
  renderSidebar();
}

function toggleConversationSelection(id: string): void {
  if (selectedConversationIds.has(id)) selectedConversationIds.delete(id);
  else selectedConversationIds.add(id);
  renderSelectionBar();
  renderSidebar();
}

function renderSidebar(): void {
  const query = searchEl.value.trim().toLowerCase();
  renderSelectionBar();
  const filtered = sortedConversations().filter((conversation) => matchConversation(conversation, query));
  if (filtered.length === 0) {
    historyEl.innerHTML = `<div class="history-empty">
      <span class="history-empty-icon">⌁</span>
      <p>${query ? "没有匹配的记忆" : "还没有对话"}</p>
      <span>${query ? "换个更短的关键词，或点上方「用 AI 搜索」" : "新建对话，或导入历史 JSON"}</span>
    </div>`;
    return;
  }

  // 按 parentSessionId 分组：找出每个父对话的直接子分支。
  const childMap = new Map<string, UniversalConversation[]>();
  for (const conv of filtered) {
    if (conv.parentSessionId) {
      const arr = childMap.get(conv.parentSessionId) ?? [];
      arr.push(conv);
      childMap.set(conv.parentSessionId, arr);
    }
  }

  const itemHtml = (conversation: UniversalConversation, depth = 0): string => {
    const current = getActiveTab().conversationId === conversation.id;
    const selected = selectedConversationIds.has(conversation.id);
    const checkbox = selectionMode
      ? `<span class="history-check ${selected ? "is-checked" : ""}" aria-hidden="true">${selected ? "✓" : ""}</span>`
      : "";
    const children = childMap.get(conversation.id) ?? [];
    const hasChildren = children.length > 0;
    const expanded = expandedBranchParents.has(conversation.id);
    const expandArrow = hasChildren
      ? `<button class="tree-toggle" type="button" data-toggle-parent="${escapeHtml(conversation.id)}" aria-label="${expanded ? "收起分支" : "展开分支"}">${expanded ? "▼" : "▶"}</button>`
      : `<span class="tree-toggle tree-toggle-placeholder"></span>`;
    const branchGlyph = depth > 0 ? `<span class="tree-branch-glyph">⑂</span>` : "";
    const indentClass = depth > 0 ? "is-child" : "";
    const childHtml = hasChildren && expanded
      ? children.map((child) => itemHtml(child, depth + 1)).join("")
      : "";
    return `<div class="history-entry ${indentClass} ${current ? "is-current" : ""} ${selected ? "is-selected" : ""} ${selectionMode ? "is-selecting" : ""}" data-conversation-id="${escapeHtml(conversation.id)}">
      <div class="history-card">
        <div class="history-card-top">
          ${expandArrow}${checkbox}${branchGlyph}
          <button class="history-open" type="button" data-open-conversation="${escapeHtml(conversation.id)}" title="${escapeHtml(conversationTitle(conversation))}">
            <span class="history-item-title">${escapeHtml(conversationTitle(conversation))}</span>
          </button>
          <button class="history-pin ${conversation.pinned ? "is-pinned" : ""}" type="button" data-pin-id="${escapeHtml(conversation.id)}" aria-label="${conversation.pinned ? "取消置顶" : "置顶对话"}" title="${conversation.pinned ? "取消置顶" : "置顶对话"}">${conversation.pinned ? "📌" : "📍"}</button>
        </div>
        <div class="history-card-meta">
          <span class="history-time">${formatDate(conversation.updatedAt)}</span>
          <span class="history-count">${conversation.messages.length} 条消息</span>
          ${conversation.parentSessionId || hasChildren ? `<span class="history-branch" title="有分支对话">⑂</span>` : ""}
          ${hasChildren ? `<span class="tree-child-count">${children.length} 分支</span>` : ""}
        </div>
      </div>
      ${childHtml}
    </div>`;
  };

  // 顶层对话：没有 parentSessionId 的（子分支跟在父对话下面，不单独分组）。
  const topLevel = filtered.filter((conversation) => !conversation.parentSessionId);
  const pinned = topLevel.filter((conversation) => conversation.pinned);
  const regular = topLevel.filter((conversation) => !conversation.pinned);
  const groups = new Map<string, UniversalConversation[]>();
  for (const conversation of regular) {
    const key = monthKey(conversation.updatedAt || conversation.createdAt);
    const bucket = groups.get(key) ?? [];
    bucket.push(conversation);
    groups.set(key, bucket);
  }

  const pinnedHtml = pinned.length
    ? `<details class="month-group pinned-group" open>
        <summary>
          <span class="month-chevron">›</span>
          <span>📌 置顶</span>
          <span class="month-count">${pinned.length}</span>
        </summary>
        <div class="month-items">${pinned.map((c) => itemHtml(c)).join("")}</div>
      </details>`
    : "";

  // 手机端不做月份分组：所有对话按时间倒序平铺（置顶仍单独排最前）；
  // 桌面端保持原来的月份折叠分组。
  const flatMobileHtml = isMobileLayout()
    ? [...regular]
        .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
        .map((conversation) => itemHtml(conversation))
        .join("")
    : "";

  historyEl.innerHTML = isMobileLayout()
    ? pinnedHtml + `<div class="history-flat-list">${flatMobileHtml}</div>`
    : pinnedHtml +
      [...groups.entries()]
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([key, items], index) => {
          const open = index === 0 || Boolean(query);
          return `<details class="month-group" ${open ? "open" : ""}>
          <summary>
            <span class="month-chevron">›</span>
            <span>${escapeHtml(monthLabel(key))}</span>
            <span class="month-count">${items.length}</span>
          </summary>
          <div class="month-items">${items.map((c) => itemHtml(c)).join("")}</div>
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
  if (!conversation) return tab.title || "新对话";
  const title = conversationTitle(conversation);
  if (stripBranchPrefix(title) !== title) return title;
  const prefix = conversation.importedFrom || conversation.source === "import" ? "[📖 阅读] " : "[💬 对话] ";
  return prefix + title;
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
    // 切换标签页时移除搜索框的蓝色 focus 光晕
    if (document.activeElement === searchEl) searchEl.blur();
  }
  activeTabId = id;
  closeExportMenus();
  renderTabs();
  renderSidebar();
  for (const [panelId, state] of panelState) {
    state.element.classList.toggle("is-active", panelId === id);
    state.element.hidden = panelId !== id;
  }
  const tab = getActiveTab();
  if (isMobileLayout()) setMobileView(tab.kind === "dashboard" ? "insights" : "conversation");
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

function recordUsage(provider: ProviderConfig, usage: TokenUsage): void {
  const key = dateKey(Date.now());
  const day = usageStats.daily[key] ?? {
    date: key,
    promptTokens: 0,
    completionTokens: 0,
    requests: 0,
    models: {},
  };
  day.promptTokens += usage.promptTokens;
  day.completionTokens += usage.completionTokens;
  day.requests += 1;
  day.models[provider.model] = (day.models[provider.model] ?? 0) + 1;
  usageStats.daily[key] = day;
  usageStats.promptTokens += usage.promptTokens;
  usageStats.completionTokens += usage.completionTokens;
  usageStats.requests += 1;
  usageStats.models[provider.model] = (usageStats.models[provider.model] ?? 0) + 1;
  usageStats.updatedAt = Date.now();
  void saveUsageStats(usageStats).catch(() => undefined);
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
    // 新对话标签插入到当前活动标签旁边，让用户感觉是"从这里分出去的"。
    const activeIdx = tabs.findIndex((item) => item.id === activeTabId);
    const insertAt = activeIdx >= 0 ? activeIdx + 1 : tabs.length;
    tabs.splice(insertAt, 0, tab);
  }
  setActiveTab(tab.id);
}

let searchDebounce = 0;
let searchRequestSeq = 0;
/** 正在请求该 query 的 AI 摘要；防止切标签时重复付费。 */
let searchPendingQuery = "";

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
  const composerInput = section.querySelector<HTMLTextAreaElement>("[data-composer]");
  composerInput?.addEventListener("input", () => autoGrowComposer(composerInput));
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
  // 同一 query 复用上次摘要：切回标签/重复刷新都不再发起付费请求。
  if (tab.searchCachedQuery === query && tab.searchCachedHtml) {
    summaryEl.innerHTML = tab.searchCachedHtml;
    hardenCodeBlocks(summaryEl);
    return;
  }
  if (searchPendingQuery === query) return;
  const seq = ++searchRequestSeq;
  searchPendingQuery = query;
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
      searchPendingQuery = "";
      const html = answer.trim()
        ? renderMarkdown(answer)
        : `<p class="search-empty">模型没有返回内容。</p>`;
      summaryEl.innerHTML = html;
      hardenCodeBlocks(summaryEl);
      tab.searchCachedQuery = query;
      tab.searchCachedHtml = html;
    })
    .catch((error) => {
      if (seq !== searchRequestSeq) return;
      searchPendingQuery = "";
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
  } else if (tab.searchQuery !== text) {
    // query 变了才作废缓存；同一 query 切回标签直接复用结果，不再付费请求。
    tab.searchCachedQuery = undefined;
    tab.searchCachedHtml = undefined;
    tab.searchQuery = text;
  }
  setActiveTab(tab.id);
}

function handleSearchInput(): void {
  renderSidebar();
  window.clearTimeout(searchDebounce);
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
  // 底部操作栏：hover 消息时浮现。AI 回复有复制/删除/分支；用户提问有复制/删除。
  const inMultiSelect = multiSelectModeTab !== null && selectedMessageIndexes.size > 0;
  const isSelected = selectedMessageIndexes.has(index);
  let toolbar = "";
  if (!isSystem) {
    if (inMultiSelect) {
      toolbar = `<div class="message-toolbar msg-tool-multiselect" data-message-index="${index}">
        <button type="button" class="msg-tool-btn ${isSelected ? "is-active" : ""}" data-action="toggle-message-select" data-message-index="${index}" title="选中/取消选中" aria-label="选中">${isSelected ? "☑" : "☐"}</button>
        <button type="button" class="msg-tool-btn" data-action="multiselect-up" data-message-index="${index}" title="向上连续多选" aria-label="向上多选">↑</button>
        <button type="button" class="msg-tool-btn" data-action="multiselect-down" data-message-index="${index}" title="向下连续多选" aria-label="向下多选">↓</button>
      </div>`;
    } else {
      toolbar = `<div class="message-toolbar" data-message-index="${index}">
        <button type="button" class="msg-tool-btn" data-action="copy-message" data-message-index="${index}" title="复制文本" aria-label="复制">📋</button>
        <button type="button" class="msg-tool-btn" data-action="delete-message" data-message-index="${index}" title="删除这条消息及对应问答" aria-label="删除">🗑️</button>
        ${!isUser ? `<button type="button" class="msg-tool-btn" data-action="fork-message" data-message-index="${index}" title="从这条回复创建分支" aria-label="创建分支">🍴</button>` : ""}
        <button type="button" class="msg-tool-btn" data-action="enter-multiselect" data-message-index="${index}" title="进入多选模式" aria-label="多选">☑️</button>
      </div>`;
    }
  }
  // 重新生成产生的多条候选：气泡底部 `< 1/2 >` 切换器（数据不足时不渲染）。
  const alternatives = message.alternatives ?? [];
  const activeVariant = Math.min(Math.max(message.activeVariant ?? 0, 0), Math.max(alternatives.length - 1, 0));
  const shownContent = alternatives.length ? alternatives[activeVariant]?.content ?? message.content : message.content;
  const variantsHtml = alternatives.length > 1 && !isSystem
    ? `<div class="message-variants" data-message-index="${index}">
        <button type="button" class="variant-btn" data-action="variant-prev" data-message-index="${index}" aria-label="上一个版本" ${activeVariant === 0 ? "disabled" : ""}>‹</button>
        <span class="variant-count">${activeVariant + 1}/${alternatives.length}</span>
        <button type="button" class="variant-btn" data-action="variant-next" data-message-index="${index}" aria-label="下一个版本" ${activeVariant === alternatives.length - 1 ? "disabled" : ""}>›</button>
      </div>`
    : "";
  // 只保留形状/间距类名；气泡颜色统一交给 styles.css 的 --bubble-* 变量，
  // 否则带 ! 前缀的 Tailwind 类会生成 !important，压掉亮色主题的覆盖规则。
  const bubbleClass = isUser
    ? "!rounded-2xl !rounded-tr-sm !p-4 !max-w-[85%] !self-end"
    : "!rounded-2xl !rounded-tl-sm !p-4 !max-w-[85%]";
  return `<article class="message ${isUser ? "is-user" : isSystem ? "is-system" : "is-assistant"} ${isSelected ? "is-multiselected" : ""} !flex !items-start !gap-3 ${isUser ? "!flex-row-reverse" : ""}" data-message-index="${index}" data-longpress-message="${index}">
    <div class="message-avatar !w-8 !h-8 !shrink-0" aria-hidden="true">${isUser ? "You" : isSystem ? "SYS" : "AI"}</div>
    <div class="message-body !flex !flex-col !min-w-0 ${isUser ? "!items-end" : "!items-start"}">
      <header class="message-meta">
        <span class="message-role">${isUser ? "YOU" : isSystem ? "SYSTEM" : "MEMORY AI"}</span>
        ${!isUser && !isSystem ? `<span class="message-provider">[${escapeHtml(message.providerName || message.model || "local")}]</span>` : ""}
        <time>${formatDate(message.createdAt)}</time>
        ${extract}
      </header>
      <div class="message-content ${bubbleClass}">${renderMarkdown(shownContent)}</div>
      ${variantsHtml}
      ${memoryRefs}
      ${toolbar}
    </div>
  </article>`;
}

function autoGrowComposer(input: HTMLTextAreaElement): void {
  input.style.height = "auto";
  if (isMobileLayout()) {
    // 手机端：单行 44px 起，最多占屏幕 20%（超出后在输入框内滚动）
    const max = Math.round(window.innerHeight * 0.2);
    input.style.height = `${Math.min(Math.max(input.scrollHeight, 44), max)}px`;
    return;
  }
  input.style.height = `${Math.min(Math.max(input.scrollHeight, 100), 260)}px`;
}

function ensureConversationPanel(tab: TabState): HTMLElement {
  const existing = panelState.get(tab.id);
  if (existing) {
    refreshConversationPanel(tab);
    return existing.element;
  }
  const section = document.createElement("section");
  section.className = `tab-panel conversation-panel${tab.id === activeTabId ? " is-active" : ""}`;
  section.dataset.tabId = tab.id;
  section.hidden = tab.id !== activeTabId;
  section.innerHTML = `
    <header class="conversation-head">
      <button class="mobile-header-btn drawer-open-btn" type="button" data-action="open-drawer" title="历史记录" aria-label="历史记录">☰</button>
      <div class="conversation-title-wrap">
        <p class="eyebrow">LOCAL CONTEXT / CONVERSATION</p>
        <h1 data-conv-title>新对话</h1>
        <p class="conversation-meta" data-conv-meta>尚未开始</p>
        <p class="branch-link" data-branch-link hidden></p>
      </div>
      <div class="conversation-head-actions">
        <div class="export-menu-wrap">
          <button class="button secondary" type="button" data-action="toggle-export-menu" aria-haspopup="true" aria-expanded="false">导出 ▾</button>
          <div class="export-menu" data-export-menu hidden>
            <button type="button" data-export-format="json">JSON</button>
            <button type="button" data-export-format="markdown">Markdown</button>
            <button type="button" data-export-format="word">Word</button>
            <button type="button" class="export-menu-danger" data-action="delete-conversation">🗑 删除这段记忆</button>
          </div>
        </div>
        <button class="mobile-header-btn" type="button" data-action="mobile-new-chat" title="新建对话" aria-label="新建对话">＋</button>
        <button class="icon-button danger" type="button" data-action="delete-conversation" title="删除这段记忆" aria-label="删除这段记忆">⌫</button>
        <span class="context-badge" data-context-badge>CONTEXT · 10 MSG</span>
      </div>
    </header>
    <div class="conversation-body">
      <div class="conv-scroll">
        <div class="messages" data-messages></div>
      </div>
      <aside class="conv-outline" data-outline hidden aria-label="消息大纲"></aside>
    </div>
    <div class="composer-wrap">
      <div class="api-error" data-api-error hidden></div>
      <div class="context-hint" data-context-hint hidden>
        <span>内容较长，是否先提炼摘要以节省 API 费？</span>
        <button type="button" class="text-button" data-action="summary">提炼摘要</button>
      </div>
      <div class="composer">
        <textarea class="composer-input" data-composer rows="1" placeholder="继续这段记忆，或直接问一个问题…"></textarea>
        <div class="composer-inline-hints">
          <span class="context-status" data-context-status hidden></span>
          <span class="inherit-warning" data-inherit-warning hidden>⚠ 完整分支会发送全部历史，Token 成本可能显著增加</span>
        </div>
        <div class="composer-toolbar">
          <div class="composer-toolbar-left">
            <select class="provider-select" data-provider-select aria-label="切换模型提供商">${providerOptionsHtml()}</select>
            <button type="button" class="memory-toggle is-on" data-action="toggle-memory" role="switch" aria-checked="true" title="挂载历史记忆">
              <span class="memory-switch" aria-hidden="true"><span class="memory-thumb"></span></span>
              <span class="memory-label">记忆</span>
            </button>
            <button type="button" class="template-button" data-action="open-templates" title="调用提示词模板">⚡ 模板</button>
          </div>
          <div class="composer-toolbar-right">
            <span data-stream-status class="composer-status">Enter 发送 · Shift+Enter 换行</span>
            <button class="send-button" type="button" data-action="send" data-tab="${escapeHtml(tab.id)}">
              <span class="send-label">发送</span><span class="send-key">↑</span>
            </button>
            <button class="stop-button" type="button" data-action="stop" data-tab="${escapeHtml(tab.id)}" hidden>停止生成</button>
          </div>
        </div>
      </div>
    </div>`;
  panelsEl.append(section);
  panelState.set(tab.id, { element: section });
  refreshConversationPanel(tab);
  return section;
}

const outlineObservers = new Map<string, IntersectionObserver>();

function renderConversationOutline(tab: TabState, conversation: UniversalConversation | undefined, section: HTMLElement): void {
  const outline = section.querySelector<HTMLElement>("[data-outline]");
  const scroller = section.querySelector<HTMLElement>(".conv-scroll");
  if (!outline || !scroller) return;
  outlineObservers.get(tab.id)?.disconnect();
  outlineObservers.delete(tab.id);
  const userMessages = conversation
    ? conversation.messages.map((message, index) => ({ message, index })).filter((item) => item.message.role === "user")
    : [];
  if (!conversation || conversation.messages.length <= 10 || userMessages.length === 0) {
    outline.hidden = true;
    outline.innerHTML = "";
    return;
  }
  outline.hidden = false;
  outline.innerHTML = `<p class="outline-title">对话大纲</p>${userMessages
    .map(
      (item) => `<button type="button" class="outline-item" data-outline-index="${item.index}" title="${escapeHtml(item.message.content.slice(0, 80))}">
        <span>${String(item.index + 1).padStart(3, "0")}</span>${escapeHtml(item.message.content.replace(/\s+/g, " ").slice(0, 52))}
      </button>`,
    )
    .join("")}`;
  const items = Array.from(outline.querySelectorAll<HTMLButtonElement>(".outline-item"));
  items[0]?.classList.add("is-active");
  items.forEach((item) => {
    item.addEventListener("click", () => {
      const index = Number(item.dataset.outlineIndex);
      const messageEl = section.querySelector<HTMLElement>(`.message[data-message-index="${index}"]`);
      if (!messageEl) return;
      scroller.scrollTo({ top: Math.max(0, messageEl.offsetTop - 18), behavior: "smooth" });
      items.forEach((entry) => entry.classList.toggle("is-active", entry === item));
    });
  });
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const index = (entry.target as HTMLElement).dataset.messageIndex;
        items.forEach((item) => item.classList.toggle("is-active", item.dataset.outlineIndex === index));
      }
    },
    { root: scroller, rootMargin: "-12% 0px -66% 0px", threshold: 0.05 },
  );
  section.querySelectorAll<HTMLElement>(".message.is-user").forEach((element) => observer.observe(element));
  outlineObservers.set(tab.id, observer);
}

function openForkDialog(messageIndex: number): void {
  pendingFork = { messageIndex };
  document.getElementById("inherit-modal")?.classList.remove("hidden");
}

function closeForkDialog(): void {
  pendingFork = null;
  document.getElementById("inherit-modal")?.classList.add("hidden");
}

async function createBranchFrom(messageIndex: number, mode: BranchMode): Promise<void> {
  const conversation = getConversation(getActiveTab());
  if (!conversation) return;
  const branch = buildBranchConversation(conversation, messageIndex, mode, Date.now());
  try {
    await putConversation(branch);
  } catch (error) {
    closeForkDialog();
    showSaveFailure(error);
    return;
  }
  reloadConversations(false);
  closeForkDialog();
  openConversation(branch.id);
  renderSidebar();
  showToast(`已从这条回复分出新对话，带着 ${branch.messages.length} 条上下文。你可以在新对话里继续聊，原对话不受影响。`);
}

/** 模块三：用多选选中的消息创建一个分支对话。 */
async function createBranchFromSelected(sourceConversationId: string): Promise<void> {
  const conversation = conversations.find((c) => c.id === sourceConversationId);
  if (!conversation || selectedMessageIndexes.size === 0) return;
  const sorted = [...selectedMessageIndexes].sort((a, b) => a - b);
  const selectedMessages = sorted
    .map((i) => conversation.messages[i])
    .filter((m): m is UniversalMessage => Boolean(m));
  const now = Date.now();
  const branch: UniversalConversation = {
    id: `conv-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    title: `分支自「${conversationTitle(conversation).slice(0, 20)}」`,
    platform: conversation.platform,
    messages: selectedMessages.map((m) => ({ ...m })),
    source: conversation.source,
    createdAt: now,
    updatedAt: now,
    parentSessionId: conversation.id,
    pinned: false,
  };
  try {
    await putConversation(branch);
  } catch (error) {
    showSaveFailure(error);
    return;
  }
  selectedMessageIndexes.clear();
  multiSelectModeTab = null;
  reloadConversations(false);
  openConversation(branch.id);
  renderSidebar();
  showToast(`已用选中的 ${selectedMessages.length} 条消息创建分支，可在新对话中继续聊。`);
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
    // 多模型池：只有启用 2 个以上模型才显示切换器（否则输入框保持极简）
    providerSelect.hidden = settings.providers.filter((provider) => provider.enabled).length <= 1;
  }
  const inheritWarning = state.element.querySelector<HTMLElement>("[data-inherit-warning]");
  if (inheritWarning) inheritWarning.hidden = true;
  if (composerModel) composerModel.textContent = active ? `${providerLabel(active)} · ${active.model}` : "未配置模型";
  // 分支关系改由左侧树状列表展示，不再在对话顶部显示跳转链接。
  const branchLink = state.element.querySelector<HTMLElement>("[data-branch-link]");
  if (branchLink) { branchLink.hidden = true; branchLink.textContent = ""; }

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
    memoryToggle.setAttribute("aria-checked", String(mounted));
    memoryToggle.setAttribute("aria-pressed", String(mounted));
    memoryToggle.title = mounted ? "历史记忆已开启，点击关闭" : "历史记忆已关闭，点击开启";
    const label = memoryToggle.querySelector<HTMLElement>(".memory-label");
    if (label) label.textContent = "记忆";
  }

  if (conversation && conversation.messages.length > 0) {
    if (streamingTabId !== tab.id) {
      messagesEl.innerHTML = conversation.messages.map(messageHtml).join("");
      // 多选模式下，在消息列表顶部插入全局操作条。
      if (multiSelectModeTab === tab.id && selectedMessageIndexes.size > 0) {
        const bar = `<div class="multiselect-bar">
          <span class="multiselect-count">已选 ${selectedMessageIndexes.size} 条</span>
          <button type="button" class="btn btn-sm" data-action="batch-copy">📋 批量复制</button>
          <button type="button" class="btn btn-sm" data-action="batch-fork">🍴 用选中创建分支</button>
          <button type="button" class="btn btn-sm btn-danger" data-action="batch-delete-messages">🗑️ 批量删除</button>
          <button type="button" class="btn btn-sm btn-ghost" data-action="exit-multiselect">取消</button>
        </div>`;
        messagesEl.insertAdjacentHTML("afterbegin", bar);
      }
      hardenCodeBlocks(messagesEl);
    }
  } else if (!draftAssistant.has(tab.id)) {
    messagesEl.innerHTML = `<div class="conversation-empty">
      <span class="empty-orbit">◎</span>
      <h2>把一个问题留给记忆</h2>
      <p>回答会与当前对话的历史上下文一起发给模型；结束后自动写入本地记忆库。</p>
    </div>`;
  }
  renderConversationOutline(tab, conversation, state.element);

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
  autoGrowComposer(input);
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
/* 发送 / 上下文分支                                                   */
/* ------------------------------------------------------------------ */

function toApiMessages(conversation: UniversalConversation): ChatMessage[] {
  const history = conversation.messages.filter((message) => message.role !== "system");
  const scoped = conversation.inheritMode === "all" ? history : history.slice(-10);
  return scoped.map((message) => ({
    role: message.role === "assistant" ? "assistant" : "user",
    content: message.content,
  }));
}

async function summarizeHistory(
  conversation: UniversalConversation,
  signal?: AbortSignal,
): Promise<string> {
  const text = conversation.messages
    .map((message) => `${message.role === "user" ? "用户" : "助手"}：${message.content}`)
    .join("\n\n")
    .slice(-30_000);
  return completeOnce(
    activeApiConfig(),
    [
      {
        role: "system",
        content:
          "你是对话记忆压缩器。请把下面的历史对话压缩成一段高信息密度摘要，保留用户目标、关键事实、已做决定、未完成事项和重要实体。不要编造。只输出摘要正文。",
      },
      { role: "user", content: text },
    ],
    signal,
  );
}

function isAbortError(error: unknown): boolean {
  if ((error as { name?: string } | null)?.name === "AbortError") return true;
  const text = error instanceof Error ? error.message : String(error);
  return /user aborted|signal is aborted|aborted a request/i.test(text);
}

async function sendMessage(tabId: string): Promise<void> {
  const tab = tabs.find((item) => item.id === tabId);
  if (!tab || streamingTabId) return;
  const provider = activeProvider();
  if (!provider?.apiKey.trim()) {
    showToast("请先在设置中添加并配置模型提供商", "error");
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
    tab.memoryMounted !== false ? retrieveMemory(text, conversations, conversation.id, 6) : [];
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
  if (input) {
    input.value = "";
    autoGrowComposer(input);
  }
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
  let frame = 0;
  let latest = "";
  let tokenUsage: TokenUsage | undefined;
  // 中断控制器必须在「提炼摘要」之前就绪，否则摘要阶段点停止是空操作。
  const controller = new AbortController();
  activeAbort = controller;
  streamingTabId = tabId;
  try {
    if (useSummary) {
      updateStreamingUi(tabId, true, "正在提炼历史摘要…");
      const summary = await summarizeHistory(
        {
          ...conversation,
          messages: prior,
        },
        controller.signal,
      );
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

    updateStreamingUi(tabId, true, "正在生成…");
    renderTabs();

    const answer = await streamCompletion(
      apiConfig,
      contextMessages,
      {
        onUsage: (value) => {
          tokenUsage = value;
        },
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
      controller.signal,
    );
    if (frame) window.cancelAnimationFrame(frame);
    assistantMessage.content = answer || latest || "（模型没有返回内容）";
    assistantMessage.createdAt = Date.now();
    assistantMessage.usage = tokenUsage;
    if (tokenUsage) {
      recordUsage(provider, tokenUsage);
    }
    conversation.updatedAt = Date.now();
    try {
      await putConversation(conversation);
    } catch (error) {
      // 落盘失败：不刷新界面，避免看起来「已保存」。
      streamingTabId = null;
      activeAbort = null;
      updateStreamingUi(tabId, false);
      showSaveFailure(error);
      return;
    }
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
    if (frame) window.cancelAnimationFrame(frame);
    // 用户点「停止生成」不是失败：已生成的内容必须保留并落库。
    if (isAbortError(error)) {
      const partial = (latest || assistantMessage?.content || "").trim();
      if (assistantMessage && partial) {
        assistantMessage.content = partial;
        assistantMessage.createdAt = Date.now();
        if (tokenUsage) {
          assistantMessage.usage = tokenUsage;
          recordUsage(provider, tokenUsage);
        }
      } else if (assistantMessage) {
        conversation.messages = conversation.messages.filter((item) => item.id !== assistantMessage?.id);
      }
      conversation.updatedAt = Date.now();
      let persisted = true;
      try {
        await putConversation(conversation);
      } catch (error) {
        persisted = false;
        showSaveFailure(error);
      }
      if (persisted) await reloadConversations(false);
      summaryMode.delete(tabId);
      clearApiError(tabId);
      refreshConversationPanel(tab);
      updateStreamingUi(tabId, false);
      renderSidebar();
      renderTabs();
      refreshDashboard();
      scrollToBottom(tabId);
      if (persisted) showToast(partial ? "已停止生成，已保留上面的内容" : "已停止生成", "info");
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (assistantMessage && !assistantMessage.content.trim()) {
      conversation.messages = conversation.messages.filter((item) => item.id !== assistantMessage?.id);
    }
    conversation.updatedAt = Date.now();
    try {
      await putConversation(conversation);
    } catch (saveError) {
      showSaveFailure(saveError);
      refreshConversationPanel(tab);
      updateStreamingUi(tabId, false, `生成失败：${message}`);
      showApiError(tabId, error);
      return;
    }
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
  try {
    await putConversations(demo);
  } catch (error) {
    showSaveFailure(error);
    return;
  }
  await reloadConversations();
  showToast(`已加载 ${demo.length} 条内置示例记忆`);
}

async function deleteCurrentConversation(tabId: string): Promise<void> {
  const tab = tabs.find((item) => item.id === tabId);
  const conversation = tab ? getConversation(tab) : undefined;
  if (!tab || !conversation) return;
  const title = conversationTitle(conversation);
  // 软删除：不物理抹除，只标记 isDeleted；10 秒内可撤销，3 天后自动清理。
  try {
    await softDeleteConversation(conversation.id);
  } catch (error) {
    showSaveFailure(error);
    return;
  }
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
  showUndoToast(`对话《${title}》已移至回收站`, () => {
    void (async () => {
      try {
        await restoreConversation(conversation.id);
      } catch (error) {
        showSaveFailure(error);
        return;
      }
      await reloadConversations();
      openConversation(conversation.id);
      showToast("已恢复对话");
    })();
  });
}

/**
 * 删除指定索引的消息。
 * - 用户消息：连同它后面紧跟的 AI 回复一起删除（一个问答对）。
 * - AI 回复：连同它前面紧跟的用户提问一起删除。
 */
async function deleteMessageAt(tabId: string, index: number): Promise<void> {
  const tab = tabs.find((item) => item.id === tabId);
  const conversation = tab ? getConversation(tab) : undefined;
  if (!tab || !conversation) return;
  const messages = conversation.messages;
  if (index < 0 || index >= messages.length) return;
  const message = messages[index];

  // 确定要删除的范围：成对删除问答。
  let start = index;
  let end = index;
  if (message.role === "user") {
    // 用户消息：删到下一条 assistant 为止（含）。
    for (let i = index + 1; i < messages.length; i++) {
      end = i;
      if (messages[i].role === "assistant") break;
    }
  } else if (message.role === "assistant") {
    // AI 回复：往前找最近的 user 消息，一起删。
    for (let i = index - 1; i >= 0; i--) {
      start = i;
      if (messages[i].role === "user") break;
    }
  } else {
    // system 消息只删自己。
    start = end = index;
  }

  const removedCount = end - start + 1;
  const nextMessages = messages.filter((_, i) => i < start || i > end);
  const updated: UniversalConversation = {
    ...conversation,
    messages: nextMessages,
    updatedAt: Date.now(),
  };
  try {
    await putConversation(updated);
  } catch (error) {
    showSaveFailure(error);
    return;
  }
  // 更新内存中的对话列表。
  const idx = conversations.findIndex((item) => item.id === conversation.id);
  if (idx >= 0) conversations[idx] = updated;
  refreshConversationPanel(tab);
  renderSidebar();
  refreshDashboard();
  showToast(`已删除 ${removedCount} 条消息`);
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
  autoGrowComposer(input);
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
    try {
      await putPromptTemplate(template);
    } catch (error) {
      showSaveFailure(error);
      return;
    }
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
    showToast("请完整填写 Base URL、API Key 和默认模型", "error");
    return null;
  }
  return {
    id: editingProviderId ?? uid("provider"),
    preset,
    alias: providerAlias.value.trim() || info.label,
    baseUrl,
    apiKey,
    model,
    enabled: true,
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

// ─── 备份与恢复 ───

async function refreshLastBackupTime(): Promise<void> {
  const el = document.getElementById("last-backup-time");
  if (!el || !isTauriRuntime()) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const ts = await invoke<number | null>("get_last_backup_time");
    if (ts) {
      const d = new Date(ts * 1000);
      el.textContent = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    } else {
      el.textContent = "从未备份";
    }
  } catch {
    el.textContent = "读取失败";
  }
}

async function refreshMobileBackupTime(): Promise<void> {
  const el = document.getElementById("mobile-last-backup-time");
  if (!el || !isTauriRuntime()) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const ts = await invoke<number | null>("get_last_backup_time");
    if (ts) {
      const d = new Date(ts * 1000);
      el.textContent = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    } else {
      el.textContent = "从未备份";
    }
  } catch {
    el.textContent = "读取失败";
  }
}

async function doBackupNow(): Promise<void> {
  if (!isTauriRuntime()) { showToast("网页版不支持备份", "error"); return; }
  // 内存校验：如果 conversations 为空才提示无数据
  if (!conversations || conversations.length === 0) {
    showToast("还没有可备份的数据，请先同步或创建对话", "error");
    return;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    // 统一走 Rust 的 create_backup：打包数据目录的 ZIP，并写 backups/backup_meta.json
    const path = await invoke<string>("create_backup");
    if (hasAndroidBackupBridge()) {
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}_${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
      const saved = saveBackupToDownloads(path, `AIMemory_Backup_${stamp}.zip`);
      if (!saved.ok) {
        showToast(`备份失败：${saved.message}`, "error");
        return;
      }
    }
    showToast(`备份成功：${conversations.length} 条对话`, "success");
    void refreshLastBackupTime();
    void refreshMobileBackupTime();
  } catch (error) {
    showToast(`备份失败：${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

async function doExportBackup(): Promise<void> {
  if (!isTauriRuntime()) { showToast("网页版不支持导出", "error"); return; }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const now = new Date();
    const name = `AIMemory_Backup_${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}_${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}.zip`;
    if (hasAndroidBackupBridge()) {
      // 手机端：本机生成备份后直接调系统分享面板（可发微信 / QQ / 邮件）
      const path = await invoke<string>("create_backup");
      const shared = shareBackupFile(path, name);
      if (shared.ok) showToast("已打开系统分享面板", "success");
      else showToast(`分享失败：${shared.message}`, "error");
      void refreshLastBackupTime();
      return;
    }
    const { save } = await import("@tauri-apps/plugin-dialog");
    const filePath = await save({ defaultPath: name, filters: [{ name: "备份文件", extensions: ["zip"] }] });
    if (!filePath) return; // 用户取消
    await invoke<string>("export_backup", { target: filePath });
    showToast(`已导出到：${filePath}`);
    void refreshLastBackupTime();
  } catch (error) {
    showToast(`导出失败：${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

async function doRestoreBackup(): Promise<void> {
  if (!isTauriRuntime()) { showToast("网页版不支持恢复", "error"); return; }
  if (hasAndroidBackupBridge()) {
    // 手机端：走系统文件选择器（SAF），壳层把文件拷到缓存目录后回传路径
    const picked = await pickBackupFile();
    if (!picked) { showToast("没有选择备份文件", "info"); return; }
    if (!window.confirm(`从「${picked.name}」恢复会覆盖当前所有数据，确定继续？`)) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("restore_backup", { filePath: picked.path });
      showToast("恢复成功，正在重新加载…", "success");
      setTimeout(() => window.location.reload(), 1200);
    } catch (error) {
      showToast(`恢复失败：${error instanceof Error ? error.message : String(error)}`, "error");
    }
    return;
  }
  if (!window.confirm("恢复将覆盖当前所有数据，确定继续？")) return;
  try {
    const [{ open }, { invoke }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/api/core"),
    ]);
    const selected = await open({ multiple: false, filters: [{ name: "备份文件", extensions: ["zip"] }] });
    if (!selected || typeof selected !== "string") return;
    await invoke("restore_backup", { filePath: selected });
    showToast("恢复成功，正在重新加载…");
    setTimeout(() => window.location.reload(), 1200);
  } catch (error) {
    showToast(`恢复失败：${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

async function chooseStoragePath(): Promise<void> {
  if (!isTauriRuntime()) {
    showToast("网页版不支持更换数据目录", "error");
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
    await reloadNativeStore();
    showToast(migrate ? "数据目录已更换并迁移" : "数据目录已更换");
  } catch (error) {
    showToast(`更换目录失败：${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

async function reloadNativeStore(): Promise<void> {
  clearDataCache();
  conversations = [];
  templates = [];
  await migrateLegacyNativeDatabase().catch(() => undefined);
  conversations = await listConversations().catch(() => []);
  templates = await listPromptTemplates().catch(() => []);
  usageStats = await loadUsageStats().catch(() => emptyUsageStats());
  const nativeSettings = await loadNativeSettings().catch(() => null);
  if (nativeSettings) settings = normalizeSettings(nativeSettings);
  if (isTauriRuntime()) await saveNativeSettings(settings).catch(() => undefined);
  renderSidebar();
  refreshDashboard();
  updateModelBadge();
  updateProviderSelects();
  refreshStorageInfo();
}


let lanSyncStop: (() => Promise<void>) | null = null;
let lanSyncUnlisten: (() => void) | null = null;

function setLanStatus(message: string, tone: "info" | "success" | "error" = "info"): void {
  const el = document.getElementById("lan-sync-status");
  if (!el) return;
  el.textContent = message;
  el.dataset.tone = tone;
}

async function stopLanSync(): Promise<void> {
  try {
    lanSyncUnlisten?.();
  } catch { /* ignore */ }
  lanSyncUnlisten = null;
  const stop = lanSyncStop;
  lanSyncStop = null;
  if (stop) await stop();
}

async function openLanSync(): Promise<void> {
  if (!isTauriRuntime()) {
    showToast("手机同步仅在桌面客户端中可用", "error");
    return;
  }
  if (!conversations.length) {
    showToast("还没有可同步的对话，请先导入或新建", "error");
    return;
  }
  const modal = document.getElementById("lan-sync-modal");
  const qr = document.getElementById("lan-sync-qr") as HTMLImageElement | null;
  if (!modal || !qr) return;
  modal.classList.remove("hidden");
  qr.removeAttribute("src");
  setLanStatus("正在启动局域网服务…");
  await stopLanSync();
  try {
    const payload = JSON.stringify({
      schemaVersion: 2,
      app: "AI 记忆中枢",
      exportedAt: new Date().toISOString(),
      count: conversations.length,
      conversations,
    });
    lanSyncUnlisten = await listenTauriEvent<{ phase: string; message?: string; bytes?: number; client?: string }>(
      "lan-sync-status",
      (status) => {
        if (status.phase === "connected") setLanStatus(`手机已连接${status.client ? `（${status.client}）` : ""}，正在传输…`);
        else if (status.phase === "sent") setLanStatus(`传输成功：${((status.bytes ?? 0) / 1024).toFixed(1)} KB`, "success");
        else if (status.phase === "error") setLanStatus(status.message ?? "传输失败，请重试", "error");
        else setLanStatus("等待手机扫码…");
      },
    );
    const info = await tauriInvoke<{ url: string; bytes: number; compressedBytes: number }>("start_lan_sync", { payload });
    qr.src = await QRCode.toDataURL(info.url, { margin: 1, width: 260, color: { dark: "#0d1117", light: "#ffffff" } });
    setLanStatus(`等待手机扫码… ${(info.bytes / 1024).toFixed(1)} KB → ${(info.compressedBytes / 1024).toFixed(1)} KB`);
    lanSyncStop = async () => {
      try { await tauriInvoke("stop_lan_sync"); } catch { /* server may be gone */ }
    };
  } catch (error) {
    setLanStatus(error instanceof Error ? error.message : String(error), "error");
  }
}

async function closeLanSync(): Promise<void> {
  await stopLanSync();
  document.getElementById("lan-sync-modal")?.classList.add("hidden");
}

function openSettings(): void {
  renderProviderList();
  applyTheme();
  settingsStorage.textContent = isTauriRuntime()
    ? `${conversations.length} 条对话 · database.json · 本机`
    : `${conversations.length} 条对话 · IndexedDB · 本机`;
  void refreshStorageInfo();
  void updateTrashCount();
  settingsModal.classList.remove("hidden");
}

function closeSettings(): void {
  settingsModal.classList.add("hidden");
}

/* ------------------------------- 回收站 ------------------------------- */

const trashModal = document.getElementById("trash-modal") as HTMLElement;
const trashListEl = document.getElementById("trash-list") as HTMLElement;

async function updateTrashCount(): Promise<void> {
  const countEl = document.getElementById("trash-count");
  if (!countEl) return;
  try {
    const deleted = await listDeletedConversations();
    countEl.textContent = deleted.length > 0 ? `${deleted.length} 条对话待清理` : "";
  } catch {
    countEl.textContent = "";
  }
}

async function openTrash(): Promise<void> {
  await renderTrashList();
  trashModal.classList.remove("hidden");
}

function closeTrash(): void {
  trashModal.classList.add("hidden");
}

async function renderTrashList(): Promise<void> {
  let deleted: UniversalConversation[] = [];
  try {
    deleted = await listDeletedConversations();
  } catch (error) {
    showSaveFailure(error);
    return;
  }
  if (deleted.length === 0) {
    trashListEl.innerHTML = `<p class="trash-empty">回收站是空的</p>`;
    return;
  }
  trashListEl.innerHTML = deleted
    .map((item) => {
      const daysLeft = Math.max(0, 3 - Math.floor((Date.now() - (item.deletedAt ?? 0)) / (24 * 60 * 60 * 1000)));
      return `<div class="trash-item" data-trash-id="${escapeHtml(item.id)}">
        <div class="trash-item-info">
          <span class="trash-item-title">${escapeHtml(conversationTitle(item))}</span>
          <span class="trash-item-meta">${item.messages.length} 条消息 · ${daysLeft} 天后自动清理</span>
        </div>
        <div class="trash-item-actions">
          <button type="button" class="button secondary" data-trash-action="restore" data-trash-id="${escapeHtml(item.id)}">恢复</button>
          <button type="button" class="button danger-ghost" data-trash-action="purge" data-trash-id="${escapeHtml(item.id)}">彻底删除</button>
        </div>
      </div>`;
    })
    .join("");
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
      showToast("文件里没有识别出对话", "error");
      return;
    }
    // 重复导入同一份导出（或同一份文件的旧 id 版本）时直接跳过，避免条目翻倍。
    // 指纹里带上消息条数与首条内容，避免「同标题 + 同秒时间戳」的不同对话被误判。
    const fingerprint = (item: {
      title: string;
      createdAt: number;
      messages: { content: string }[];
    }): string =>
      `${item.title}\u0000${item.createdAt}\u0000${item.messages.length}\u0000${item.messages[0]?.content.slice(0, 40) ?? ""}`;
    const existingIds = new Set(conversations.map((item) => item.id));
    const existingKeys = new Set(conversations.map(fingerprint));
    const fresh = result.conversations.filter(
      (item) => !existingIds.has(item.id) && !existingKeys.has(fingerprint(item)),
    );
    const duplicates = result.conversations.length - fresh.length;
    if (fresh.length === 0) {
      showToast(`这 ${duplicates} 条对话之前已经导入过，无需重复导入`, "info");
      closeSettings();
      return;
    }
    await putConversations(fresh);
    await reloadConversations();
    const parts = [`已导入 ${fresh.length} 条对话`];
    if (duplicates > 0) parts.push(`跳过 ${duplicates} 条重复`);
    if (result.skipped) parts.push(`跳过 ${result.skipped} 条无法识别`);
    showToast(parts.join("，"));
    closeSettings();
  } catch (error) {
    if (error instanceof SaveFailedError) showSaveFailure(error);
    else showToast(`导入失败：${error instanceof Error ? error.message : String(error)}`, "error");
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
  updateMobileEmptyState();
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
  document.getElementById("lan-sync-button")?.addEventListener("click", () => void openLanSync());
  document.getElementById("lan-sync-close")?.addEventListener("click", () => void closeLanSync());
  document.getElementById("lan-sync-close-2")?.addEventListener("click", () => void closeLanSync());
  document.getElementById("lan-sync-stop")?.addEventListener("click", () => void closeLanSync());
  document.getElementById("lan-sync-modal")?.addEventListener("click", (event) => {
    if (event.target === event.currentTarget) void closeLanSync();
  });

  // 移动端底部导航栏：视图切换统一在 initMobileShell() 里绑定（见文件末尾）
  document.getElementById("tab-settings")?.addEventListener("click", openSettings);
  document.getElementById("settings-close")?.addEventListener("click", closeSettings);
  document.getElementById("settings-save")?.addEventListener("click", closeSettings);

  // 备份与恢复
  void refreshLastBackupTime();
  document.getElementById("btn-backup-now")?.addEventListener("click", () => void doBackupNow());
  document.getElementById("btn-backup-export")?.addEventListener("click", () => void doExportBackup());
  document.getElementById("btn-backup-restore")?.addEventListener("click", () => void doRestoreBackup());
  // 回收站
  document.getElementById("open-trash")?.addEventListener("click", () => void openTrash());
  document.getElementById("trash-close")?.addEventListener("click", closeTrash);
  trashModal.addEventListener("click", (event) => {
    if (event.target === trashModal) closeTrash();
  });
  document.getElementById("trash-empty-all")?.addEventListener("click", () => {
    void (async () => {
      if (!window.confirm("确定要清空回收站吗？所有对话将被永久删除，不可恢复。")) return;
      try {
        const deleted = await listDeletedConversations();
        for (const item of deleted) await purgeConversation(item.id);
        showToast(`已清空回收站，永久删除 ${deleted.length} 条对话`);
        await reloadConversations();
        await renderTrashList();
        void updateTrashCount();
      } catch (error) {
        showSaveFailure(error);
      }
    })();
  });
  trashListEl.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const btn = target.closest<HTMLElement>("[data-trash-action]");
    if (!btn) return;
    const id = btn.dataset.trashId;
    if (!id) return;
    const action = btn.dataset.trashAction;
    void (async () => {
      try {
        if (action === "restore") {
          await restoreConversation(id);
          showToast("已恢复对话");
        } else if (action === "purge") {
          if (!window.confirm("确定要永久删除这条对话吗？此操作不可恢复。")) return;
          await purgeConversation(id);
          showToast("已永久删除");
        }
        await reloadConversations();
        await renderTrashList();
        void updateTrashCount();
      } catch (error) {
        showSaveFailure(error);
      }
    })();
  });
  sidebarToggle.addEventListener("click", () => applySidebarCollapsed(!app.classList.contains("is-sidebar-collapsed")));
  changeStoragePath.addEventListener("click", () => void chooseStoragePath());
  document.getElementById("inherit-close")?.addEventListener("click", closeForkDialog);
  document.getElementById("inherit-modal")?.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.id === "inherit-modal") {
      closeForkDialog();
      return;
    }
    const mode = target.closest<HTMLElement>("[data-branch-mode]")?.dataset.branchMode;
    if ((mode === "recent10" || mode === "all") && pendingFork) {
      void createBranchFrom(pendingFork.messageIndex, mode);
    }
  });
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
    if (select) {
      switchProvider(select.value, true);
      return;
    }
  });
  document.getElementById("settings-info")?.addEventListener("click", () =>
    showToast(isTauriRuntime() ? "数据保存在 database.json；API Key 加密保存在 config.json，不经过任何中转服务。" : "数据只保存在本机浏览器存储；API Key 仅保存在本机，不经过任何中转服务。"),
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
  document.getElementById("ai-search-button")?.addEventListener("click", (event) => {
    window.clearTimeout(searchDebounce);
    const existingSearchTab = tabs.find((t) => t.kind === "search");
    if (existingSearchTab && activeTabId === existingSearchTab.id) {
      // 再次点击：关闭 AI 搜索标签页，回到普通搜索
      closeTab(existingSearchTab.id);
    } else {
      openIntentSearch(searchEl.value);
    }
    searchEl.blur();
    (event.currentTarget as HTMLElement).blur(); // 移除按钮本身的蓝框
  });
  document.getElementById("select-mode-button")?.addEventListener("click", () => toggleSelectionMode());
  document.getElementById("selection-select-all")?.addEventListener("click", () => toggleSelectAll());
  document.getElementById("selection-cancel")?.addEventListener("click", () => toggleSelectionMode(false));
  document.getElementById("selection-export")?.addEventListener("click", () => {
    const format = document.getElementById("selection-format") as HTMLSelectElement | null;
    exportSelectedConversations((format?.value ?? "all") as ExportFormatChoice);
  });
  document.getElementById("open-output-dir")?.addEventListener("click", () => {
    void openOutputFolder().catch((error: unknown) => {
      showToast(`无法打开 output 文件夹：${errorText(error)}`, "error");
    });
  });
  // 点面板以外的地方关闭「导出」下拉（点按钮本身由 .export-menu-wrap 内的处理负责）。
  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest(".export-menu-wrap")) return;
    closeExportMenus();
  });
  // 捕获阶段再兜一层：某个子面板 stopPropagation 时也能收起下拉。
  window.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".export-menu-wrap")) return;
      closeExportMenus();
    },
    true,
  );
  document.addEventListener("keydown", (event) => {
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && event.key.toLowerCase() === "k") {
      event.preventDefault();
      searchEl.focus();
      searchEl.select();
    } else if (modifier && event.key.toLowerCase() === "n") {
      event.preventDefault();
      createDraftTab();
    } else if (modifier && event.key === "Enter") {
      // 只有明确按 Ctrl/Cmd+Enter 才用 AI 搜索当前关键词（输入框内交给发送逻辑）。
      if ((document.activeElement as HTMLElement | null)?.matches("textarea")) return;
      event.preventDefault();
      window.clearTimeout(searchDebounce);
      openIntentSearch(searchEl.value);
    } else if (event.key === "Escape") {
      if (closeExportMenus()) return;
      if (!settingsModal.classList.contains("hidden")) closeSettings();
      else if (!document.getElementById("inherit-modal")?.classList.contains("hidden")) closeForkDialog();
      else if (document.activeElement === searchEl) {
        searchEl.value = "";
        renderSidebar();
        searchEl.blur();
      }
    }
  });

  historyEl.addEventListener("click", (event) => {
    const pin = (event.target as HTMLElement).closest<HTMLElement>("[data-pin-id]");
    if (pin?.dataset.pinId) {
      event.stopPropagation();
      void togglePinned(pin.dataset.pinId);
      return;
    }
    const toggle = (event.target as HTMLElement).closest<HTMLElement>("[data-toggle-parent]");
    if (toggle?.dataset.toggleParent) {
      event.stopPropagation();
      const pid = toggle.dataset.toggleParent;
      if (expandedBranchParents.has(pid)) expandedBranchParents.delete(pid);
      else expandedBranchParents.add(pid);
      renderSidebar();
      return;
    }
    const parent = (event.target as HTMLElement).closest<HTMLElement>("[data-open-parent]");
    if (parent?.dataset.openParent) {
      event.stopPropagation();
      openConversation(parent.dataset.openParent);
      return;
    }
    const entry = (event.target as HTMLElement).closest<HTMLElement>("[data-conversation-id]");
    if (selectionMode && entry?.dataset.conversationId) {
      event.preventDefault();
      toggleConversationSelection(entry.dataset.conversationId);
      return;
    }
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-open-conversation]");
    if (target?.dataset.openConversation) {
      if (isMobileLayout()) setDrawer(false);
      openConversation(target.dataset.openConversation);
    }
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

  panelsEl.addEventListener("click", async (event) => {
    const target = event.target as HTMLElement;
    const action = target.closest<HTMLElement>("[data-action]")?.dataset.action;
    const active = getActiveTab();
    if (action === "open-drawer") setDrawer(true);
    if (action === "mobile-new-chat") {
      setDrawer(false);
      createDraftTab();
      setMobileView("conversation");
    }
    if (action === "variant-prev" || action === "variant-next") {
      const index = Number(target.closest<HTMLElement>("[data-message-index]")?.dataset.messageIndex);
      const conversation = getConversation(active);
      const message = Number.isInteger(index) ? conversation?.messages[index] : undefined;
      if (conversation && message?.alternatives?.length) {
        const total = message.alternatives.length;
        const next = action === "variant-next" ? (message.activeVariant ?? 0) + 1 : (message.activeVariant ?? 0) - 1;
        message.activeVariant = Math.min(Math.max(next, 0), total - 1);
        message.content = message.alternatives[message.activeVariant]?.content ?? message.content;
        void putConversation(conversation).then(() => refreshConversationPanel(active)).catch(() => refreshConversationPanel(active));
      }
    }
    if (action === "import-history") fileInput.click();
    if (action === "load-demo") void loadDemoData();
    if (action === "open-settings") openSettings();
    if (action === "open-templates") void openTemplateModal();
    if (action === "fork-message") {
      const index = Number(target.closest<HTMLElement>("[data-message-index]")?.dataset.messageIndex);
      if (Number.isInteger(index)) openForkDialog(index);
    }
    if (action === "toggle-export-menu") {
      const menu = target.closest<HTMLElement>(".export-menu-wrap")?.querySelector<HTMLElement>("[data-export-menu]");
      const trigger = target.closest<HTMLElement>('[data-action="toggle-export-menu"]');
      if (menu) {
        const nextHidden = !menu.hidden;
        menu.hidden = nextHidden;
        trigger?.setAttribute("aria-expanded", String(!nextHidden));
      }
    }
    const exportButton = target.closest<HTMLElement>("[data-export-format]");
    if (exportButton?.dataset.exportFormat) {
      const menu = exportButton.closest<HTMLElement>("[data-export-menu]");
      if (menu) menu.hidden = true;
      void exportActiveConversation(exportButton.dataset.exportFormat as ExportFormat);
    }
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
    if (action === "copy-message") {
      const index = Number(target.closest<HTMLElement>("[data-message-index]")?.dataset.messageIndex);
      const conversation = getConversation(active);
      if (Number.isInteger(index) && conversation?.messages[index]) {
        const text = conversation.messages[index].content;
        void navigator.clipboard.writeText(text).then(
          () => showToast("已复制到剪贴板"),
          () => showToast("复制失败", "error"),
        );
      }
    }
    if (action === "delete-message") {
      const index = Number(target.closest<HTMLElement>("[data-message-index]")?.dataset.messageIndex);
      if (Number.isInteger(index)) void deleteMessageAt(active.id, index);
    }
    // ---- 消息多选模式 ----
    if (action === "enter-multiselect") {
      const index = Number(target.closest<HTMLElement>("[data-message-index]")?.dataset.messageIndex);
      if (Number.isInteger(index)) {
        multiSelectModeTab = active.id;
        selectedMessageIndexes.clear();
        selectedMessageIndexes.add(index);
        refreshConversationPanel(active);
      }
    }
    if (action === "toggle-message-select") {
      const index = Number(target.closest<HTMLElement>("[data-message-index]")?.dataset.messageIndex);
      if (Number.isInteger(index)) {
        if (selectedMessageIndexes.has(index)) selectedMessageIndexes.delete(index);
        else selectedMessageIndexes.add(index);
        refreshConversationPanel(active);
      }
    }
    if (action === "multiselect-up" || action === "multiselect-down") {
      const index = Number(target.closest<HTMLElement>("[data-message-index]")?.dataset.messageIndex);
      const conversation = getConversation(active);
      if (!Number.isInteger(index) || !conversation) return;
      // 找到当前选中范围的最小值和最大值，然后向指定方向扩展一条（问答对 = 2 条消息）。
      let lo = index, hi = index;
      for (const i of selectedMessageIndexes) { lo = Math.min(lo, i); hi = Math.max(hi, i); }
      if (action === "multiselect-up" && lo >= 2) {
        // 向上扩展一对问答（user + assistant）
        selectedMessageIndexes.add(lo - 2);
        selectedMessageIndexes.add(lo - 1);
      } else if (action === "multiselect-down" && hi + 2 < conversation.messages.length) {
        selectedMessageIndexes.add(hi + 1);
        selectedMessageIndexes.add(hi + 2);
      }
      refreshConversationPanel(active);
    }
    if (action === "batch-copy") {
      const conversation = getConversation(active);
      if (!conversation) return;
      const sorted = [...selectedMessageIndexes].sort((a, b) => a - b);
      const text = sorted.map((i) => `[${conversation.messages[i]?.role ?? ""}] ${conversation.messages[i]?.content ?? ""}`).join("\n\n");
      void navigator.clipboard.writeText(text).then(
        () => showToast(`已复制 ${selectedMessageIndexes.size} 条消息`),
        () => showToast("复制失败", "error"),
      );
    }
    if (action === "batch-delete-messages") {
      if (!confirm(`确认删除选中的 ${selectedMessageIndexes.size} 条消息？`)) return;
      const conversation = getConversation(active);
      if (!conversation) return;
      // 从大到小删除，避免索引偏移。
      const sorted = [...selectedMessageIndexes].sort((a, b) => b - a);
      for (const i of sorted) {
        conversation.messages.splice(i, 1);
      }
      await putConversation(conversation);
      selectedMessageIndexes.clear();
      multiSelectModeTab = null;
      reloadConversations(false);
      refreshConversationPanel(active);
      showToast("已删除选中消息");
    }
    if (action === "batch-fork") {
      // 模块三：用选中消息创建分支。
      if (active.conversationId) await createBranchFromSelected(active.conversationId);
    }
    if (action === "exit-multiselect") {
      selectedMessageIndexes.clear();
      multiSelectModeTab = null;
      refreshConversationPanel(active);
    }
    if (action === "summary") {
      summaryMode.add(active.id);
      refreshConversationPanel(active);
      showToast("已启用摘要模式；下一次发送会先提炼历史");
    }
    if (action === "send") {
      void sendMessage(active.id);
    }
    if (action === "stop" && activeAbort) {
      activeAbort.abort();
    }
    const outlineItem = target.closest<HTMLElement>("[data-outline-index]");
    if (outlineItem?.dataset.outlineIndex) {
      const index = Number(outlineItem.dataset.outlineIndex);
      const scroller = panelState.get(active.id)?.element.querySelector<HTMLElement>(".conv-scroll");
      const messageEl = panelState.get(active.id)?.element.querySelector<HTMLElement>(`.message[data-message-index="${index}"]`);
      if (scroller && messageEl) scroller.scrollTo({ top: messageEl.offsetTop - 18, behavior: "smooth" });
      return;
    }
    const memoryRef = target.closest<HTMLElement>("[data-memory-conversation]");
    if (memoryRef?.dataset.memoryConversation) {
      pushJumpPoint(active.conversationId);
      openConversation(memoryRef.dataset.memoryConversation);
      return;
    }
    const searchRef = target.closest<HTMLElement>("[data-search-conversation]");
    if (searchRef?.dataset.searchConversation) {
      pushJumpPoint(active.conversationId);
      openConversation(searchRef.dataset.searchConversation);
      return;
    }
    const parentRef = target.closest<HTMLElement>("[data-open-parent]");
    if (parentRef?.dataset.openParent) {
      openConversation(parentRef.dataset.openParent);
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
    if (settings.theme === "system") {
      applyTheme();
      window.setTimeout(refreshAllCharts, 30);
    }
  });
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

async function migrateLegacyIndexedDatabase(): Promise<void> {
  if (conversations.length > 0) return;
  try {
    const legacy = await import("./db");
    const legacyConversations = await legacy.listConversations();
    if (legacyConversations.length > 0) {
      await putConversations(legacyConversations);
      conversations = await listConversations();
    }
    const legacyTemplates = await legacy.listPromptTemplates();
    if (legacyTemplates.length > 0) {
      for (const template of legacyTemplates) await putPromptTemplate(template);
      templates = await listPromptTemplates();
    }
  } catch {
    // 首次启动或旧 IndexedDB 不存在时保持空库。
  }
}

async function migrateLegacyNativeDatabase(): Promise<void> {
  if (!isTauriRuntime() || conversations.length > 0) return;
  const legacy = await loadLegacyNativeSnapshot().catch(() => null);
  if (!legacy) return;
  if (legacy.conversations.length > 0) {
    await putConversations(legacy.conversations);
    conversations = await listConversations();
  }
  if (legacy.templates.length > 0) {
    for (const template of legacy.templates) await putPromptTemplate(template);
    templates = await listPromptTemplates();
  }
  if (legacy.settings) {
    settings = normalizeSettings(legacy.settings);
    await saveNativeSettings(settings).catch(() => undefined);
  }
  await removeLegacyNativeSnapshot().catch(() => undefined);
}

// ─── 移动端壳层：底部导航 / 安全区 / 键盘顶起 / 物理返回键 ───

type MobileView = "conversation" | "settings" | "insights";

function isMobileLayout(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 768px)").matches;
}

/**
 * 移动端视图：主区域常驻「对话」，历史列表是左边缘滑出的抽屉。
 * settings / insights 是覆盖全屏的二级页。
 */
function setMobileView(view: MobileView): void {
  const app = document.getElementById("app");
  if (!app) return;
  app.dataset.mobileView = view;
  document.querySelectorAll<HTMLElement>("[data-mobile-tab]").forEach((button) => {
    const tabName = view === "settings" ? "settings" : "chats";
    button.classList.toggle("is-active", button.dataset.mobileTab === tabName);
  });
  const capsule = document.getElementById("mobile-mode-toggle");
  if (capsule) capsule.hidden = view !== "conversation";
  if (view === "conversation") setDrawer(false);
  updateMobileEmptyState();
}

/** 键盘弹起时把输入框顶到键盘上方（visualViewport 在 Android WebView 上最可靠）。 */
function syncKeyboardInset(): void {
  const viewport = window.visualViewport;
  const app = document.getElementById("app");
  if (!viewport || !app) return;
  const overlap = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
  const inset = `${Math.round(overlap)}px`;
  app.style.setProperty("--keyboard-inset", inset);
  // 激活遮罩挂在 body 上（不在 #app 内），这里同步一份到根元素，键盘弹起时按钮不会被遮住。
  document.documentElement.style.setProperty("--keyboard-inset", inset);
}

function initMobileShell(): void {
  if (!isMobileLayout()) return;
  // Android WebView 的 env(safe-area-inset-top) 恒为 0（沉浸式后标题会被状态栏压住），用壳层桥补真实高度。
  const safeTop = statusBarHeightCss();
  if (safeTop > 0) document.documentElement.style.setProperty("--safe-top", `${safeTop}px`);
  // 键盘 / 状态栏 insets：壳层在每次 insets 变化时回调，换算成 CSS px 写进变量。
  window.__onAndroidInsets = (safeTopPx, keyboardPx) => {
    const dpr = window.devicePixelRatio || 1;
    const toCss = (px: number) => Math.round((px / dpr) * 100) / 100;
    if (safeTopPx > 0) document.documentElement.style.setProperty("--safe-top", `${toCss(safeTopPx)}px`);
    const keyboard = keyboardPx > 0 ? toCss(keyboardPx) : 0;
    document.getElementById("app")?.style.setProperty("--keyboard-inset", `${keyboard}px`);
    if (keyboard > 0) scrollToBottom(activeTabId);
  };
  window.__handleAndroidBack = handleAndroidBack;
  setMobileView("conversation");
  // 手机端默认落在「对话」：桌面主页是全局洞察面板，移动端不应把它当首屏。
  if (getActiveTab().kind === "dashboard") {
    const recent = [...conversations].sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))[0];
    if (recent) openConversation(recent.id);
    else createDraftTab();
    setMobileView("conversation");
  }
  applyReadModeClass();
  updateMobileEmptyState();
  document.querySelectorAll<HTMLElement>("[data-mobile-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      const view = button.dataset.mobileTab;
      if (view === "settings") {
        setDrawer(false);
        closeMobileInsights();
        openMobileSettings();
        return;
      }
      // 只剩「对话」一个主 Tab：回主区域，历史靠抽屉。
      closeMobileSettings();
      closeMobileInsights();
      setMobileView("conversation");
    });
  });
  // ── 历史抽屉：顶部只有搜索框 + 列表；新建/导出/删除都收在别处 ──
  document.getElementById("drawer-backdrop")?.addEventListener("click", () => setDrawer(false));
  bindDrawerSwipe();
  // ── 长按历史列表项：导出 / 删除 ──
  bindConversationLongPress();
  document.querySelectorAll<HTMLElement>("[data-conv-sheet]").forEach((button) => {
    button.addEventListener("click", () => {
      const action = button.dataset.convSheet;
      const id = sheetConversationId;
      closeConversationSheet();
      if (!id) return;
      if (action === "cancel") return;
      if (action === "delete") {
        void deleteConversationById(id);
        return;
      }
      const conversation = conversations.find((item) => item.id === id);
      if (!conversation) return;
      void exportWithFeedback([conversation], (action ?? "markdown") as ExportFormatChoice);
    });
  });
  // ── 对话模式 ↔ 阅读模式 ──
  document.getElementById("mobile-mode-toggle")?.addEventListener("click", toggleReadMode);
  // ── 长按消息：复制 / 删除 ──
  bindMessageLongPress();
  document.querySelectorAll<HTMLElement>("[data-sheet-action]").forEach((button) => {
    button.addEventListener("click", () => {
      const action = button.dataset.sheetAction;
      const index = sheetMessageIndex;
      closeMessageSheet();
      if (index === null) return;
      const conversation = getConversation(getActiveTab());
      const message = conversation?.messages[index];
      if (action === "copy" && message) {
        void navigator.clipboard.writeText(message.content).then(
          () => showToast("已复制到剪贴板"),
          () => showToast("复制失败", "error"),
        );
      }
      if (action === "delete") void deleteMessageAt(activeTabId, index);
    });
  });
  // 设置页返回按钮
  document.getElementById("mobile-settings-back")?.addEventListener("click", () => {
    closeMobileSettings();
    setMobileView("conversation");
  });
  // 洞察与统计二级页
  document.getElementById("mobile-insights-entry")?.addEventListener("click", openMobileInsights);
  document.getElementById("mobile-insights-back")?.addEventListener("click", closeMobileInsights);
  // 扫码同步按钮
  document.getElementById("mobile-scan-btn")?.addEventListener("click", () => {
    void startMobileScanSync();
  });
  // 数据与安全：一键备份到「下载」/ 分享备份文件 / 从文件恢复（安卓走 MediaStore / FileProvider / SAF）
  document.getElementById("mobile-backup-btn")?.addEventListener("click", () => {
    void doBackupNow();
  });
  document.getElementById("mobile-backup-share-btn")?.addEventListener("click", () => {
    void doExportBackup();
  });
  document.getElementById("mobile-restore-btn")?.addEventListener("click", () => {
    void doRestoreBackup();
  });
  // 主题切换：走 setTheme，才能同时保存设置 + 重画图表（亮色热力图/词云）
  document.querySelectorAll<HTMLElement>("[data-theme-set]").forEach((button) => {
    button.addEventListener("click", () => {
      const value = button.dataset.themeSet;
      if (value === "dark" || value === "light" || value === "system") setTheme(value);
    });
  });
  // 模型提供商（API Key）卡片
  initMobileProviderCard();
  // 图表自适应：手机旋转/切到洞察页时重新布局
  window.addEventListener("resize", () => {
    if (isMobileLayout()) resizeDashboardCharts();
  });
  window.visualViewport?.addEventListener("resize", syncKeyboardInset);
  window.visualViewport?.addEventListener("scroll", syncKeyboardInset);
  syncKeyboardInset();
}

/**
 * 手机端多模型池：列表展示 + 添加/编辑弹窗 + 启用/禁用 Toggle。
 */
/** 设置页每次打开时重画手机端模型列表：恢复备份/桌面改动后这里不会自动更新。 */
let refreshMobileProviderList: (() => void) | null = null;

function initMobileProviderCard(): void {
  const listEl = document.getElementById("mobile-provider-list");
  const addBtn = document.getElementById("mobile-add-provider");
  const modal = document.getElementById("mobile-provider-modal");
  if (!listEl || !addBtn || !modal) return;

  const aliasEl = document.getElementById("mobile-provider-alias") as HTMLInputElement | null;
  const presetEl = document.getElementById("mobile-provider-preset") as HTMLSelectElement | null;
  const keyEl = document.getElementById("mobile-provider-key") as HTMLInputElement | null;
  const baseEl = document.getElementById("mobile-provider-base") as HTMLInputElement | null;
  const modelEl = document.getElementById("mobile-provider-model") as HTMLInputElement | null;
  const saveBtn = document.getElementById("mobile-provider-save") as HTMLButtonElement | null;
  const cancelBtn = document.getElementById("mobile-provider-cancel") as HTMLButtonElement | null;
  const statusEl = document.getElementById("mobile-provider-status");
  const titleEl = document.getElementById("mobile-provider-modal-title");
  if (!presetEl || !keyEl || !baseEl || !modelEl || !saveBtn) return;

  let editingId: string | null = null;

  // 弹层是 #mobile-settings 的子元素，父级 450 的层叠上下文会把它压在底栏(500)下面，
  // 保存/取消按钮会被底部 Tab 盖住点不到。打开期间给整页加类抬高层级。
  const settingsPage = document.getElementById("mobile-settings");
  const setModalOpen = (open: boolean) => {
    modal.hidden = !open;
    settingsPage?.classList.toggle("is-modal-open", open);
  };

  const fillDefaults = (preset: ProviderPreset) => {
    const info = PROVIDER_PRESETS[preset];
    baseEl.value = info.baseUrl;
    modelEl.value = info.model;
  };
  presetEl.addEventListener("change", () => fillDefaults(presetEl.value as ProviderPreset));

  const renderList = () => {
    listEl.innerHTML = "";
    if (settings.providers.length === 0) {
      listEl.innerHTML = '<p style="font-size:13px;color:var(--text-dim);padding:8px 0">还没有配置模型，点击下方按钮添加。</p>';
      return;
    }
    for (const p of settings.providers) {
      const item = document.createElement("div");
      item.className = "mobile-provider-item";
      item.innerHTML = `
        <div class="mobile-provider-item-info">
          <div class="mobile-provider-item-name">${escapeHtml(p.alias || providerLabel(p))}</div>
          <div class="mobile-provider-item-model">${escapeHtml(p.model)} · ${p.enabled ? "已启用" : "已禁用"}</div>
        </div>
        <button class="mobile-provider-edit" type="button">编辑</button>
        <div class="mobile-provider-toggle ${p.enabled ? "is-on" : ""}" data-id="${p.id}"></div>
      `;
      item.querySelector(".mobile-provider-toggle")?.addEventListener("click", () => {
        p.enabled = !p.enabled;
        if (p.enabled && !settings.activeProviderId) settings.activeProviderId = p.id;
        saveSettings();
        renderList();
      });
      item.querySelector(".mobile-provider-edit")?.addEventListener("click", () => {
        editingId = p.id;
        if (titleEl) titleEl.textContent = "编辑模型";
        if (aliasEl) aliasEl.value = p.alias;
        presetEl.value = p.preset;
        keyEl.value = p.apiKey;
        baseEl.value = p.baseUrl;
        modelEl.value = p.model;
        if (statusEl) statusEl.textContent = "";
        setModalOpen(true);
      });
      listEl.appendChild(item);
    }
  };

  const openAdd = () => {
    editingId = null;
    if (titleEl) titleEl.textContent = "添加模型";
    if (aliasEl) aliasEl.value = "";
    presetEl.value = "deepseek";
    keyEl.value = "";
    fillDefaults("deepseek");
    if (statusEl) statusEl.textContent = "";
    setModalOpen(true);
  };

  addBtn.addEventListener("click", openAdd);
  cancelBtn?.addEventListener("click", () => setModalOpen(false));
  modal.addEventListener("click", (e) => { if (e.target === modal) setModalOpen(false); });

  saveBtn.addEventListener("click", () => {
    const preset = (presetEl.value || "deepseek") as ProviderPreset;
    const apiKey = keyEl.value.trim();
    const baseUrl = (baseEl.value.trim() || PROVIDER_PRESETS[preset].baseUrl).replace(/\/+$/, "");
    const model = modelEl.value.trim() || PROVIDER_PRESETS[preset].model;
    const alias = aliasEl?.value.trim() || PROVIDER_PRESETS[preset].label;
    if (!apiKey) { if (statusEl) { statusEl.textContent = "请填 API Key"; statusEl.className = "mobile-provider-status is-error"; } return; }

    let targetId: string;
    if (editingId) {
      targetId = editingId;
      settings.providers = settings.providers.map((item) =>
        item.id === editingId ? { ...item, preset, alias, apiKey, baseUrl, model, status: "unknown" } : item
      );
    } else {
      const provider: ProviderConfig = {
        id: uid("provider"), preset, alias, baseUrl, apiKey, model,
        status: "unknown", enabled: true,
      };
      settings.providers.push(provider);
      settings.activeProviderId = provider.id;
      targetId = provider.id;
    }
    if (!settings.activeProviderId) settings.activeProviderId = settings.providers[0]?.id ?? null;
    // 测试结果需要写回 settings.providers 并同步桌面列表：
    // 手机端和桌面端用的是同一份 settings，只刷手机列表会让两边状态不一致。
    const markStatus = (status: ProviderStatus) => {
      settings.providers = settings.providers.map((item) =>
        item.id === targetId ? { ...item, status, lastTestedAt: Date.now() } : item
      );
      saveSettings();
      renderList();
      renderProviderList();
    };
    saveSettings();
    renderList();
    renderProviderList();
    setModalOpen(false);
    if (statusEl) { statusEl.textContent = "正在测试连接…"; statusEl.className = "mobile-provider-status"; }
    void (async () => {
      try {
        await testConnection({ baseUrl, apiKey, model });
        markStatus("ok");
        if (statusEl) { statusEl.textContent = "连接成功"; statusEl.className = "mobile-provider-status is-ok"; }
        // 弹层此时已关闭，状态文字看不见，测试结果必须走 toast。
        showToast("连接成功 · API 可用");
      } catch (err) {
        markStatus("error");
        if (statusEl) { statusEl.textContent = apiErrorText(err); statusEl.className = "mobile-provider-status is-error"; }
        showToast(apiErrorText(err), "error");
      }
      refreshAllConversationPanels();
    })();
  });

  renderList();
  refreshMobileProviderList = renderList;
}

/** 切到洞察页 / 手机旋转 / 键盘收起后，ECharts 需要重新按容器尺寸布局。 */
function resizeDashboardCharts(): void {
  const state = panelState.get(DASHBOARD_TAB);
  state?.charts?.heat.resize();
  state?.charts?.word.resize();
  mobileInsightsCharts?.heat.resize();
  mobileInsightsCharts?.word.resize();
}

/* ────────────────────────────────────────────────────────────── */
/* 移动端：历史抽屉 / 双模式阅读 / 洞察二级页 / 长按消息菜单      */
/* ────────────────────────────────────────────────────────────── */

let mobileInsightsCharts: { heat: echarts.ECharts; word: echarts.ECharts } | null = null;
const READ_MODE_KEY = "memory-terminal.mobile.read-mode";
let sheetMessageIndex: number | null = null;

/** 主题切换后统一重画所有图表：桌面洞察面板 + 手机洞察与统计。 */
function refreshAllCharts(): void {
  const dashboard = panelState.get(DASHBOARD_TAB)?.charts;
  dashboard?.heat.setOption(buildHeatmapOption(), true);
  dashboard?.word.setOption(buildWordCloudOption(), true);
  if (mobileInsightsCharts) {
    mobileInsightsCharts.heat.setOption(buildHeatmapOption(), true);
    mobileInsightsCharts.word.setOption(buildWordCloudOption(), true);
    mobileInsightsCharts.heat.resize();
    mobileInsightsCharts.word.resize();
  }
}

function ensureMobileInsightsCharts(): void {
  const heatEl = document.querySelector<HTMLElement>('#mobile-insights [data-mchart="heatmap"]');
  const wordEl = document.querySelector<HTMLElement>('#mobile-insights [data-mchart="wordcloud"]');
  if (!heatEl || !wordEl) return;
  if (!mobileInsightsCharts) {
    mobileInsightsCharts = {
      heat: echarts.init(heatEl, undefined, { renderer: "canvas" }),
      word: echarts.init(wordEl, undefined, { renderer: "canvas" }),
    };
  }
}

function refreshMobileInsights(): void {
  ensureMobileInsightsCharts();
  if (!mobileInsightsCharts) return;
  const stats = buildDashboardStats();
  document.querySelectorAll<HTMLElement>("#mobile-insights [data-mstat]").forEach((element) => {
    const key = element.dataset.mstat as keyof DashboardStats;
    const value = stats[key] ?? 0;
    element.textContent = key === "characters" ? formatNumber(value) : String(value);
  });
  mobileInsightsCharts.heat.setOption(buildHeatmapOption(), true);
  mobileInsightsCharts.word.setOption(buildWordCloudOption(), true);
  mobileInsightsCharts.heat.resize();
  mobileInsightsCharts.word.resize();
}

function openMobileInsights(): void {
  closeMobileSettings();
  const page = document.getElementById("mobile-insights");
  if (!page) return;
  page.hidden = false;
  setMobileView("insights");
  // 容器刚从 hidden 变可见时宽高才确定，等一帧再 init / resize。
  window.setTimeout(refreshMobileInsights, 40);
}

function closeMobileInsights(): void {
  const page = document.getElementById("mobile-insights");
  if (page) page.hidden = true;
  setMobileView("conversation");
}

function isDrawerOpen(): boolean {
  return document.getElementById("app")?.dataset.drawer === "open";
}

function setDrawer(open: boolean): void {
  const app = document.getElementById("app");
  const backdrop = document.getElementById("drawer-backdrop");
  if (!app) return;
  if (open) app.dataset.drawer = "open";
  else delete app.dataset.drawer;
  if (backdrop) backdrop.hidden = !open;
}

/** 阅读模式（小说流）与对话模式（DeepSeek 气泡）由 `#app[data-read-mode]` 切换。 */
function applyReadModeClass(): void {
  const app = document.getElementById("app");
  if (!app) return;
  const read = localStorage.getItem(READ_MODE_KEY) === "read";
  app.dataset.readMode = read ? "read" : "chat";
  const capsule = document.getElementById("mobile-mode-toggle");
  if (capsule) capsule.textContent = read ? "💬" : "📖";
}

function toggleReadMode(): void {
  const read = localStorage.getItem(READ_MODE_KEY) === "read";
  localStorage.setItem(READ_MODE_KEY, read ? "chat" : "read");
  applyReadModeClass();
  showToast(read ? "已切回对话模式" : "已进入阅读模式", "info");
  window.setTimeout(() => scrollToBottom(activeTabId), 80);
}

function openMessageSheet(index: number): void {
  sheetMessageIndex = index;
  const sheet = document.getElementById("message-sheet");
  if (sheet) sheet.hidden = false;
}

function closeMessageSheet(): void {
  sheetMessageIndex = null;
  const sheet = document.getElementById("message-sheet");
  if (sheet) sheet.hidden = true;
}

/* ── 历史列表长按：导出 / 删除（抽屉顶部已按规范清空，功能收在这里） ── */
let sheetConversationId: string | null = null;

function openConversationSheet(conversationId: string): void {
  sheetConversationId = conversationId;
  const sheet = document.getElementById("conv-sheet");
  if (sheet) sheet.hidden = false;
}

function closeConversationSheet(): void {
  sheetConversationId = null;
  const sheet = document.getElementById("conv-sheet");
  if (sheet) sheet.hidden = true;
}

async function deleteConversationById(conversationId: string): Promise<void> {
  const conversation = conversations.find((item) => item.id === conversationId);
  if (!conversation) return;
  const tab = tabs.find((item) => item.conversationId === conversationId);
  if (tab) {
    await deleteCurrentConversation(tab.id);
    return;
  }
  const title = conversationTitle(conversation);
  try {
    await softDeleteConversation(conversation.id);
  } catch (error) {
    showSaveFailure(error);
    return;
  }
  await reloadConversations(false);
  renderSidebar();
  refreshDashboard();
  showUndoToast(`对话《${title}》已移至回收站`, () => {
    void (async () => {
      try {
        await restoreConversation(conversation.id);
      } catch (error) {
        showSaveFailure(error);
        return;
      }
      await reloadConversations();
      openConversation(conversation.id);
      showToast("已恢复对话");
    })();
  });
}

/** 长按历史列表项 500ms 弹操作表；移动超过 12px 视为滚动，取消。 */
function bindConversationLongPress(): void {
  let timer = 0;
  let originX = 0;
  let originY = 0;
  const cancel = () => {
    if (timer) window.clearTimeout(timer);
    timer = 0;
  };
  document.addEventListener(
    "touchstart",
    (event) => {
      if (!isMobileLayout()) return;
      const entry = (event.target as HTMLElement).closest<HTMLElement>(".history-entry[data-conversation-id]");
      if (!entry?.dataset.conversationId) return;
      const touch = event.touches[0];
      if (!touch) return;
      originX = touch.clientX;
      originY = touch.clientY;
      cancel();
      timer = window.setTimeout(() => {
        timer = 0;
        openConversationSheet(entry.dataset.conversationId as string);
      }, 500);
    },
    { passive: true },
  );
  document.addEventListener(
    "touchmove",
    (event) => {
      if (!timer) return;
      const touch = event.touches[0];
      if (!touch) return;
      if (Math.abs(touch.clientX - originX) > 12 || Math.abs(touch.clientY - originY) > 12) cancel();
    },
    { passive: true },
  );
  document.addEventListener("touchend", cancel, { passive: true });
  document.addEventListener("touchcancel", cancel, { passive: true });
}

/**
 * 原生抽拉抽屉：左缘向右滑拉出，抽屉内向左滑收起。
 * 手势判定先看方向——只有横向位移明显大于纵向时才接管并 preventDefault，
 * 因此手势外的上下滚动不会被吞掉。
 */
function bindDrawerSwipe(): void {
  const EDGE = 40;
  const DIRECTION_SLOP = 8;
  let sidebar: HTMLElement | null = null;
  let tracking = false;
  let dragging = false;
  let opened = false;
  let startX = 0;
  let startY = 0;
  let width = 0;

  const resetInline = () => {
    if (!sidebar) return;
    sidebar.style.transition = "";
    sidebar.style.translate = "";
  };

  document.addEventListener(
    "touchstart",
    (event) => {
      if (!isMobileLayout() || event.touches.length !== 1) return;
      const touch = event.touches[0];
      sidebar = document.querySelector<HTMLElement>(".sidebar");
      if (!sidebar) return;
      opened = isDrawerOpen();
      // 关闭态只允许从屏幕左缘起手，避免误触横向滚动的内容
      if (!opened && touch.clientX > EDGE) return;
      startX = touch.clientX;
      startY = touch.clientY;
      width = sidebar.getBoundingClientRect().width || 300;
      tracking = true;
      dragging = false;
    },
    { passive: true },
  );

  document.addEventListener(
    "touchmove",
    (event) => {
      if (!tracking || !sidebar) return;
      const touch = event.touches[0];
      if (!touch) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!dragging) {
        // 纵向意图优先：立刻放行给页面滚动
        if (Math.abs(dy) > DIRECTION_SLOP && Math.abs(dy) >= Math.abs(dx)) {
          tracking = false;
          return;
        }
        if (Math.abs(dx) < DIRECTION_SLOP) return;
        // 关闭态向左、开启态向右都不该跟手
        if (!opened && dx <= 0) {
          tracking = false;
          return;
        }
        if (opened && dx >= 0) {
          tracking = false;
          return;
        }
        dragging = true;
        sidebar.style.transition = "none";
      }

      const base = opened ? 0 : -width;
      const next = Math.max(-width, Math.min(0, base + dx));
      sidebar.style.translate = `${next}px 0`;
      if (event.cancelable) event.preventDefault();
    },
    { passive: false },
  );

  const finish = (event: TouchEvent) => {
    if (!tracking) return;
    tracking = false;
    if (!dragging || !sidebar) {
      resetInline();
      return;
    }
    dragging = false;
    const touch = event.changedTouches[0];
    const dx = touch ? touch.clientX - startX : 0;
    // 拖过抽屉宽度的 35% 即视为「要开 / 要关」
    const shouldOpen = opened ? dx > -width * 0.35 : dx > width * 0.35;
    resetInline();
    setDrawer(shouldOpen);
  };

  document.addEventListener("touchend", finish, { passive: true });
  document.addEventListener("touchcancel", finish, { passive: true });
}

/** 长按气泡 500ms 弹出【复制 / 删除】操作表（移动端替代 hover 工具栏）。 */
function bindMessageLongPress(): void {
  let timer = 0;
  let originX = 0;
  let originY = 0;
  const cancel = () => {
    if (timer) window.clearTimeout(timer);
    timer = 0;
  };
  document.addEventListener(
    "touchstart",
    (event) => {
      if (!isMobileLayout()) return;
      const bubble = (event.target as HTMLElement).closest<HTMLElement>("[data-longpress-message]");
      if (!bubble) return;
      const touch = event.touches[0];
      if (!touch) return;
      originX = touch.clientX;
      originY = touch.clientY;
      cancel();
      timer = window.setTimeout(() => {
        const index = Number(bubble.dataset.longpressMessage);
        if (Number.isInteger(index)) openMessageSheet(index);
      }, 500);
    },
    { passive: true },
  );
  document.addEventListener(
    "touchmove",
    (event) => {
      if (!timer) return;
      const touch = event.touches[0];
      if (!touch) return;
      if (Math.abs(touch.clientX - originX) > 12 || Math.abs(touch.clientY - originY) > 12) cancel();
    },
    { passive: true },
  );
  document.addEventListener("touchend", cancel, { passive: true });
  document.addEventListener("touchcancel", cancel, { passive: true });
}

function openMobileSettings(): void {
  const el = document.getElementById("mobile-settings");
  if (el) {
    // 用 hidden 属性控制显隐：CSS 里只写 `.mobile-settings:not([hidden]){display:block}`，
    // 避免和全局 `[hidden]{display:none!important}` 互相打架导致「点了设置不弹面板」。
    el.hidden = false;
    el.classList.add("is-open");
  }
  // 恢复备份 / 桌面端改动后，手机设置页里的模型列表可能是旧的，打开时重画一次。
  refreshMobileProviderList?.();
  setDrawer(false);
  setMobileView("settings");
  const status = document.getElementById("mobile-sync-status");
  if (status) {
    status.textContent = "⚠️ 未同步";
    status.classList.remove("is-synced");
  }
  void refreshMobileBackupTime();
}

function closeMobileSettings(): void {
  const el = document.getElementById("mobile-settings");
  if (!el) return;
  el.hidden = true;
  el.classList.remove("is-open", "is-modal-open");
  // 输入法/返回键可能在添加模型弹层打开时关掉整页，重开设置时不能残留弹层。
  const providerModal = document.getElementById("mobile-provider-modal");
  if (providerModal) providerModal.hidden = true;
  // 关掉设置页后回到主区域（底栏高亮由 setMobileView 负责）
  const view = document.getElementById("app")?.dataset.mobileView;
  if (view === "settings") setMobileView("conversation");
}

const MOBILE_EMPTY_ID = "mobile-empty-state";

/**
 * 移动端主区域空状态：没有对话时不能白屏。
 * 有对话时主区域由「新对话」面板自己的引导态承担，不再额外盖一层。
 */
function updateMobileEmptyState(): void {
  document.querySelectorAll(`#${MOBILE_EMPTY_ID}`).forEach((node) => node.remove());
  const app = document.getElementById("app");
  if (!app || !isMobileLayout()) return;
  if ((app.dataset.mobileView ?? "conversation") !== "conversation") return;
  if (conversations.length > 0) return;

  const state = document.createElement("div");
  state.id = MOBILE_EMPTY_ID;
  state.className = "mobile-empty-state";
  state.innerHTML = `
    <div class="empty-icon">💬</div>
    <div class="empty-title">记忆库还是空的</div>
    <div class="empty-desc">从电脑端扫码同步，或在左下角 ☰ 里新建一条对话。</div>
    <button class="button primary empty-action" type="button" data-empty-action="open-drawer">打开历史抽屉</button>
  `;
  state.querySelector<HTMLElement>('[data-empty-action="open-drawer"]')?.addEventListener("click", () => {
    setDrawer(true);
  });
  app.appendChild(state);
}

async function startMobileScanSync(): Promise<void> {
  const btn = document.getElementById("mobile-scan-btn") as HTMLButtonElement | null;
  if (btn) btn.disabled = true;
  showToast("正在打开扫码…", "info");
  try {
    const result = await runScanSync();
    if (!result) {
      showToast("已取消扫码", "info");
      return;
    }
    const status = document.getElementById("mobile-sync-status");
    if (status) {
      status.textContent = "✅ 已同步";
      status.classList.add("is-synced");
    }
    showToast(`授权与数据同步成功（${result.imported} 条对话）`, "success");
    closeMobileSettings();
    await reloadConversations();
    setMobileView("conversation");
    updateMobileEmptyState();
  } catch (error) {
    showToast(`同步失败：${error instanceof Error ? error.message : String(error)}`, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}


let lastBackPressAt = 0;

/** Android 物理返回键：先关浮层，再回主区域，最后二次确认退出。 */
/* ── 引用跳转：记住来源对话与滚动位置，返回时原地恢复 ── */
interface JumpPoint {
  conversationId: string;
  scrollTop: number;
}

const jumpStack: JumpPoint[] = [];

function activeScroller(): HTMLElement | null {
  const tab = getActiveTab();
  return panelState.get(tab.id)?.element.querySelector<HTMLElement>(".conv-scroll") ?? null;
}

function pushJumpPoint(fromConversationId: string | undefined): void {
  if (!fromConversationId) return;
  jumpStack.push({ conversationId: fromConversationId, scrollTop: activeScroller()?.scrollTop ?? 0 });
}

/** 返回上一条引用来源：切回原对话并把滚动位置还原。 */
function popJumpPoint(): boolean {
  const point = jumpStack.pop();
  if (!point) return false;
  openConversation(point.conversationId);
  const scroller = activeScroller();
  if (scroller) scroller.scrollTop = point.scrollTop;
  return true;
}

function handleAndroidBack(): boolean {
  // 添加/编辑模型弹层：先只关弹层，别把整个设置页一起关掉。
  const providerModal = document.getElementById("mobile-provider-modal");
  if (providerModal && !providerModal.hidden) {
    providerModal.hidden = true;
    document.getElementById("mobile-settings")?.classList.remove("is-modal-open");
    return true;
  }
  const convSheet = document.getElementById("conv-sheet");
  if (convSheet && !convSheet.hidden) {
    closeConversationSheet();
    return true;
  }
  const sheet = document.getElementById("message-sheet");
  if (sheet && !sheet.hidden) {
    closeMessageSheet();
    return true;
  }
  if (isDrawerOpen()) {
    setDrawer(false);
    return true;
  }
  const insights = document.getElementById("mobile-insights");
  if (insights && !insights.hidden) {
    closeMobileInsights();
    return true;
  }
  const mobileSettings = document.getElementById("mobile-settings");
  if (mobileSettings?.classList.contains("is-open")) {
    closeMobileSettings();
    return true;
  }
  const settingsModal = document.getElementById("settings-modal");
  if (settingsModal && !settingsModal.classList.contains("hidden")) {
    closeSettings();
    return true;
  }
  const forkModal = document.getElementById("fork-modal");
  if (forkModal && !forkModal.classList.contains("hidden")) {
    closeForkDialog();
    return true;
  }
  if (document.querySelector(".export-menu:not([hidden])")) {
    closeExportMenus();
    return true;
  }
  // 引用原文跳转后，返回键/手势先回到来源对话并还原滚动位置
  if (jumpStack.length > 0 && popJumpPoint()) return true;
  // 系统「返回」手势会先于网页吃掉左缘右滑：统一解释成「拉出历史抽屉」，
  // 这样真机上从左缘划一下同样能得到抽屉，而不是直接弹退出提示。
  if (isMobileLayout() && document.getElementById("app")?.dataset.mobileView !== "chats") {
    if (!isDrawerOpen()) {
      setDrawer(true);
      return true;
    }
  }
  const now = Date.now();
  if (now - lastBackPressAt < 2000) return false;
  lastBackPressAt = now;
  showToast("再按一次返回键退出应用", "info");
  return true;
}

declare global {
  interface Window {
    __handleAndroidBack?: () => boolean;
  }
}

/** 启动阶段单步最长等待：任何一步卡死或抛错都不应该让主界面白屏。 */
const BOOT_STEP_TIMEOUT_MS = 8000;

async function bootStep(name: string, fn: () => Promise<void> | void): Promise<void> {
  console.log(`[boot] 开始: ${name}`);
  let timer = 0;
  const timeout = new Promise<void>((resolve) => {
    timer = window.setTimeout(() => {
      console.warn(`[boot] ${name} 超时（${BOOT_STEP_TIMEOUT_MS}ms），跳过`);
      resolve();
    }, BOOT_STEP_TIMEOUT_MS);
  });
  try {
    await Promise.race([Promise.resolve().then(fn), timeout]);
    console.log(`[boot] 完成: ${name}`);
  } catch (error) {
    console.error(`[boot] ${name} 失败：`, error);
  } finally {
    window.clearTimeout(timer);
  }
}

async function boot(): Promise<void> {
  console.log("开始校验激活...");
  const licensed = await ensureLicenseGate();
  if (!licensed) {
    console.log("未激活，拦截启动");
    return;
  }
  console.log("已激活，开始渲染主界面...");
  console.log("[boot] step0a: 等待 100ms");
  await new Promise(r => setTimeout(r, 100));
  console.log("[boot] step0b: 等待完成");
  const skeleton = document.getElementById("boot-skeleton");
  console.log("[boot] step0c: skeleton =", skeleton?.tagName);
  try {
    await bootStep("读取设置", async () => {
      const nativeSettings = await loadNativeSettings().catch(() => null);
      if (nativeSettings) settings = normalizeSettings(nativeSettings);
    });
    await bootStep("绑定界面", () => {
      applySidebarCollapsed(localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1", false);
      bindEvents();
      applyTheme();
      updateModelBadge();
      updateProviderSelects();
    });
    await bootStep("读取提示词模板", async () => {
      templates = await listPromptTemplates().catch(() => []);
    });
    await bootStep("读取用量统计", async () => {
      usageStats = await loadUsageStats().catch(() => emptyUsageStats());
    });
    // 启动时自动清理：物理删除回收站里超过 3 天的对话。
    await bootStep("清理回收站", async () => {
      const purged = await purgeExpiredDeleted();
      if (purged > 0) console.log(`自动清理回收站：已永久删除 ${purged} 条过期对话`);
    });
    await bootStep("加载对话", async () => {
      await reloadConversations(false);
    });
    await bootStep("迁移旧数据", async () => {
      await migrateLegacyIndexedDatabase();
      await migrateLegacyNativeDatabase();
    });
    await bootStep("清理模拟数据", async () => {
      await purgeLegacyMockArtifacts();
    });
    await bootStep("保存设置", async () => {
      if (isTauriRuntime()) await saveNativeSettings(settings).catch(() => undefined);
    });
  } finally {
    // 前面任何一步失败都要把主界面渲染出来，否则用户看到的是纯白/纯黑屏。
    await bootStep("渲染界面", () => {
      renderSidebar();
      ensureDashboardPanel();
      setActiveTab(DASHBOARD_TAB);
      updateTabTitles();
      renderTabs();
      initMobileShell();
    });
    document.getElementById("boot-skeleton")?.classList.add("hidden");
  }
}

// 全局捕获未处理的 Promise 错误，输出详细信息便于排查
window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  console.error("[unhandledrejection]", reason?.message ?? reason?.toString?.() ?? reason, reason?.stack ?? "");
});

void setupWindowChrome();
void boot().catch((error) => console.error("[boot] 启动失败：", error));
