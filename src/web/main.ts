import type { ChatPlatform, DeepSeekConversation, MessageRole } from "../types";
import { PLATFORM_META, conversationPlatform } from "../types";
import { listCategories } from "../core/classifier-rules";
import { buildZip, formatAsMarkdown, sanitizeFilename } from "../core/zip-builder";
import {
  expandImportedSource,
  importDatasetFile,
  importDatasetValue,
  isSameSource,
  makeDataset,
  removeSource,
  sourceFromLegacy,
  type WebDataset,
  type WebSource,
} from "./dataset";
import { buildSearchIndex, parseSearchQuery, search, type SearchIndex, type SearchResponse } from "./search";
import {
  buildCategoryMarkdownZip,
  buildFullBackupZip,
  exportStamp,
  APP_VERSION,
  getOutputFolder,
  readFullBackup,
  saveBlobToOutput,
  type BackupRestoreData,
} from "./export-output";
import { clearDataset, loadDataset, requestPersistentStorage, saveDataset } from "./store";
import {
  addCustomCategory,
  applyLibrary,
  clearLibrary,
  collectTags,
  loadLibrary,
  saveLibrary,
  setLibraryMeta,
  type LibraryState,
} from "./library";
import { renderMarkdown, hardenLinks, hardenImages, hardenCodeBlocks, highlightElement } from "./markdown";
import { escapeHtml, highlightHtml, truncate } from "./html";
import { buildHeatmap, computeStats, formatStatsNumber } from "./stats";
import { extractKeywords } from "./keywords";
import * as echarts from "echarts";
import "echarts-wordcloud";
import { mergeBadge } from "./dedup";
import { buildOutline } from "./outline";
import { PLATFORM_ICONS } from "./platform-icons";
import {
  allPlatforms,
  loadAppSettings,
  resolveTheme,
  saveAppSettings,
  type AppSettings,
  type ThemePreference,
} from "./app-settings";
import { categoryIcon, icon, type IconName } from "./icons";
import { isTauriRuntime, notifyDesktop, openLocalPath, pickDirectory, setupTauriBridge, setupWindowChrome } from "./tauri";
import { backupDaily, changeStoragePath, getStorageInfo, readNativeDataset, writeNativeDataset } from "./native-storage";
import { formatSyncBytes, startLanSync, type LanSyncSession } from "./lan-sync";
import {
  downloadSyncPayload,
  isMobileRuntime,
  parseJsonOffMainThread,
  readStoredSync,
  scanSyncUrl,
  whenIdle,
} from "./mobile-sync";
import QRCode from "qrcode";
import { buildWordDocument, type BatchExportFormat } from "./export-document";
import {
  TIME_FILTERS,
  countTimeFilters,
  groupByMonth,
  matchesTimeFilter,
  type TimeFilterValue,
} from "./time";

type SortMode = "updated" | "messages" | "title";
type RoleFilter = "all" | MessageRole;
type MatchScope = "all" | "title" | "body";
type DateField = "updated" | "created";
type SettingsSection = "security" | "preferences";

interface State {
  dataset: WebDataset | null;
  index: SearchIndex | null;
  library: LibraryState;
  query: string;
  search: SearchResponse | null;
  categoryFilter: Set<string>;
  timeFilter: TimeFilterValue;
  roleFilter: RoleFilter;
  /** "all" 或某个来源 id。 */
  sourceFilter: string;
  /** "all" 或某个 AI 平台。 */
  platformFilter: ChatPlatform | "all";
  /** 平台专属导入时记住用户点的是哪个平台。 */
  pendingPlatform: ChatPlatform | null;
  sort: SortMode;
  selectedId: string | null;
  selectedMessageIndex: number | null;
  starOnly: boolean;
  tagFilter: string;
  filterImage: boolean;
  filterSources: boolean;
  filterThinking: boolean;
  dateFrom: string;
  dateTo: string;
  dateField: DateField;
  matchScope: MatchScope;
  searchLimit: number;
  batchMode: boolean;
  batchSelected: Set<string>;
  batchExportFormat: BatchExportFormat;
  batchIncludeThinking: boolean;
  batchIncludeTimestamps: boolean;
  /** 词云使用全部数据还是当前筛选结果 */
  statsKeywordScope: "all" | "filtered";
  theme: "light" | "dark";
  themePreference: ThemePreference;
  enabledPlatforms: ChatPlatform[];
  autoBackup: boolean;
  settingsSection: SettingsSection;
  companionOnline: boolean;
  storagePath: string;
  storageDefaultPath: string;
  autoBackupFolder: string;
  outlineCollapsed: boolean;
  sidebarCollapsed: boolean;
  listCollapsed: boolean;
  listLimit: number;
}

const ROLE_LABELS: Record<MessageRole, string> = {
  user: "用户",
  assistant: "DeepSeek",
  system: "系统",
  other: "其他",
};

const ROLE_ICONS: Record<MessageRole, IconName> = {
  user: "user",
  assistant: "bot",
  system: "settings",
  other: "message-circle",
};

const INITIAL_APP_SETTINGS = loadAppSettings();
const CATEGORY_ORDER = listCategories();
const state: State = {
  dataset: null,
  index: null,
  library: loadLibrary(),
  query: "",
  search: null,
  categoryFilter: new Set(),
  timeFilter: "all",
  roleFilter: "all",
  sourceFilter: "all",
  platformFilter: "all",
  pendingPlatform: null,
  sort: "updated",
  selectedId: null,
  selectedMessageIndex: null,
  starOnly: false,
  tagFilter: "",
  filterImage: false,
  filterSources: false,
  filterThinking: false,
  dateFrom: "",
  dateTo: "",
  dateField: "updated",
  matchScope: "all",
  searchLimit: 100,
  batchMode: false,
  batchSelected: new Set(),
  batchExportFormat: "zip",
  batchIncludeThinking: true,
  batchIncludeTimestamps: true,
  statsKeywordScope: "all",
  theme: resolveTheme(INITIAL_APP_SETTINGS.themePreference),
  themePreference: INITIAL_APP_SETTINGS.themePreference,
  enabledPlatforms: INITIAL_APP_SETTINGS.enabledPlatforms,
  autoBackup: INITIAL_APP_SETTINGS.autoBackup,
  settingsSection: "preferences",
  companionOnline: false,
  storagePath: "",
  storageDefaultPath: "",
  autoBackupFolder: localStorage.getItem("ai-memory-auto-backup-folder") ?? "",
  outlineCollapsed: localStorage.getItem("deepseek-organizer-outline-collapsed") === "1",
  sidebarCollapsed: localStorage.getItem("deepseek-organizer-sidebar-collapsed") === "1",
  listCollapsed: localStorage.getItem("deepseek-organizer-list-collapsed") === "1",
  listLimit: 300,
};

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`缺少页面元素 #${id}`);
  return element as T;
}

const searchInput = byId<HTMLInputElement>("search-input");
const searchClear = byId<HTMLButtonElement>("search-clear");
const exportButton = byId<HTMLButtonElement>("export-button");
const syncButton = byId<HTMLButtonElement>("sync-button");
const themeToggle = byId<HTMLButtonElement>("theme-toggle");
const settingsButton = byId<HTMLButtonElement>("settings-button");
const settingsDialog = byId<HTMLDialogElement>("settings-dialog");
const settingsBody = byId<HTMLElement>("settings-body");
const settingsTitle = byId<HTMLElement>("settings-title");
const settingsSubtitle = byId<HTMLElement>("settings-subtitle");
const fileInput = byId<HTMLInputElement>("file-input");
const main = byId<HTMLElement>("main");
const emptyState = byId<HTMLElement>("empty-state");
const metaBar = byId<HTMLElement>("meta-bar");
const sidebar = byId<HTMLElement>("sidebar");
const listPane = byId<HTMLElement>("list-pane");
const detailPane = byId<HTMLElement>("detail-pane");
const overlay = byId<HTMLElement>("overlay");
const overlayText = byId<HTMLElement>("overlay-text");
const overlayBar = byId<HTMLElement>("overlay-bar");
const toastElement = byId<HTMLElement>("toast");
const exportDialog = byId<HTMLDialogElement>("export-dialog");
const exportOutputPath = byId<HTMLElement>("export-output-path");
const exportNote = byId<HTMLElement>("export-note");
const dropOverlay = byId<HTMLElement>("drop-overlay");
const statsButton = byId<HTMLButtonElement>("stats-button");
const statsDialog = byId<HTMLDialogElement>("stats-dialog");
const statsBody = byId<HTMLElement>("stats-body");
const versionsDialog = byId<HTMLDialogElement>("versions-dialog");
const versionsBody = byId<HTMLElement>("versions-body");
const textPromptDialog = byId<HTMLDialogElement>("text-prompt-dialog");
const textPromptTitle = byId<HTMLElement>("text-prompt-title");
const textPromptHint = byId<HTMLElement>("text-prompt-hint");
const textPromptInput = byId<HTMLInputElement>("text-prompt-input");
const categoryDialog = byId<HTMLDialogElement>("category-dialog");
const categoryDialogList = byId<HTMLElement>("category-dialog-list");
const mobileReaderStar = byId<HTMLButtonElement>("mobile-reader-star");
const searchChipBar = byId<HTMLElement>("search-chip-bar");
const searchChipLabel = byId<HTMLElement>("search-chip-label");
const batchExportDialog = byId<HTMLDialogElement>("batch-export-dialog");
const batchExportSummary = byId<HTMLElement>("batch-export-summary");
const lanSyncButton = byId<HTMLButtonElement>("lan-sync-button");
const lanSyncDialog = byId<HTMLDialogElement>("lan-sync-dialog");
const lanSyncQr = byId<HTMLImageElement>("lan-sync-qr");
const lanSyncStatusElement = byId<HTMLElement>("lan-sync-status");
const lanSyncSummary = byId<HTMLElement>("lan-sync-summary");
const lanSyncStopButton = byId<HTMLButtonElement>("lan-sync-stop");
const mobileMenuButton = byId<HTMLButtonElement>("mobile-menu-button");
const mobileBackButton = byId<HTMLButtonElement>("mobile-back-button");
const mobileScanButton = byId<HTMLButtonElement>("mobile-scan-button");
const mobileDrawerOverlay = byId<HTMLElement>("mobile-drawer-overlay");
const mobilePills = byId<HTMLElement>("mobile-pills");
const mobileBottomNav = byId<HTMLElement>("mobile-bottom-nav");
const mobileSyncFab = byId<HTMLButtonElement>("mobile-sync-fab");
const mobileReaderBar = byId<HTMLElement>("mobile-reader-bar");
const mobileReaderBack = byId<HTMLButtonElement>("mobile-reader-back");
const mobileReaderTitle = byId<HTMLElement>("mobile-reader-title");
const mobileFontSizeButton = byId<HTMLButtonElement>("mobile-font-size");
const mobileReaderMore = byId<HTMLButtonElement>("mobile-reader-more");
const mobileReaderMenu = byId<HTMLElement>("mobile-reader-menu");
const mobileReaderToc = byId<HTMLButtonElement>("mobile-reader-toc");
const mobileReadProgress = byId<HTMLElement>("mobile-read-progress");
const mobileTocDialog = byId<HTMLDialogElement>("mobile-toc-dialog");
const mobileTocList = byId<HTMLElement>("mobile-toc-list");
const mobileTocCount = byId<HTMLElement>("mobile-toc-count");
const mobileScanError = byId<HTMLDialogElement>("mobile-scan-error");
const mobileScanErrorText = byId<HTMLElement>("mobile-scan-error-text");

let toastTimer: number | undefined;
let searchTimer: number | undefined;
let dragDepth = 0;
let lanSyncSession: LanSyncSession | null = null;
let lanSyncStarting = false;
type MobileView = "home" | "list" | "reader";
let mobileView: MobileView = "home";
let mobileTab: "insight" | "bookshelf" | "settings" = "insight";
let mobileFontSize: "sm" | "md" | "lg" = (localStorage.getItem("ai-memory-mobile-font") as "sm" | "md" | "lg") || "md";
let mobileDrawerOpen = false;
let mobileSyncBusy = false;

/* ------------------------------------------------------------------ */
/* 基础工具                                                            */
/* ------------------------------------------------------------------ */

function categoriesOf(conversation: DeepSeekConversation): string[] {
  const list = (conversation.categories ?? []).map((item) => item.trim()).filter(Boolean);
  if (list.length) return Array.from(new Set(list));
  return [conversation.category?.trim() || "未分类"];
}

function categoryOf(conversation: DeepSeekConversation): string {
  return categoriesOf(conversation)[0] ?? "未分类";
}

function categoryClass(category: string): string {
  let hash = 0;
  for (const char of category) hash = (hash * 31 + char.codePointAt(0)!) % 997;
  return `cat-${hash % 8}`;
}

function formatDate(timestamp?: number): string {
  if (!timestamp) return "";
  const ms = timestamp < 1e12 ? timestamp * 1000 : timestamp;
  try {
    return new Date(ms).toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
  } catch {
    return "";
  }
}

function formatDateTime(timestamp?: number): string {
  if (!timestamp) return "";
  const ms = timestamp < 1e12 ? timestamp * 1000 : timestamp;
  try {
    return new Date(ms).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return "";
  }
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
}

function toast(message: string, tone: "info" | "error" = "info"): void {
  toastElement.textContent = message;
  toastElement.classList.toggle("toast-error", tone === "error");
  toastElement.classList.remove("hidden", "toast-hide");
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastElement.classList.add("toast-hide");
    toastTimer = window.setTimeout(() => {
      toastElement.classList.add("hidden");
      toastElement.classList.remove("toast-hide");
    }, 260);
  }, 3000);
}

let textPromptResolve: ((value: string | null) => void) | null = null;

function askText(options: { title: string; hint?: string; initial?: string; maxLength?: number }): Promise<string | null> {
  if (textPromptResolve) textPromptResolve(null);
  textPromptTitle.textContent = options.title;
  textPromptHint.textContent = options.hint ?? "";
  textPromptInput.value = options.initial ?? "";
  textPromptInput.maxLength = options.maxLength ?? 24;
  textPromptDialog.showModal();
  window.setTimeout(() => textPromptInput.focus(), 30);
  return new Promise((resolve) => {
    textPromptResolve = resolve;
  });
}

function finishTextPrompt(value: string | null): void {
  if (textPromptDialog.open) textPromptDialog.close();
  const resolve = textPromptResolve;
  textPromptResolve = null;
  resolve?.(value);
}

let categoryDialogSession = "";
let mobileLongPressTimer = 0;
let mobileLongPressStart = { x: 0, y: 0 };
let suppressConversationClickUntil = 0;

function openCategoryDialog(sessionId: string): void {
  const conversation = state.dataset?.conversations.find((item) => item.sessionId === sessionId);
  if (!conversation) return;
  categoryDialogSession = sessionId;
  const selected = new Set(categoriesOf(conversation));
  categoryDialogList.innerHTML = categoryNames()
    .map(
      (category) => `<label class="category-pick"><input type="checkbox" value="${escapeHtml(category)}" ${
        selected.has(category) ? "checked" : ""
      } /><span>${escapeHtml(category)}</span></label>`,
    )
    .join("");
  categoryDialog.showModal();
}

function saveCategoryDialog(): void {
  if (!categoryDialogSession) return;
  const checked = Array.from(
    categoryDialogList.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked'),
  ).map((input) => input.value);
  setCategoriesEverywhere(categoryDialogSession, checked.length ? checked : ["未分类"]);
  categoryDialogSession = "";
  suppressConversationClickUntil = 0;
  categoryDialog.close();
  refreshAfterMetaChange();
  toast("分类已更新");
}

function showOverlay(text: string, ratio = 0): void {
  overlayText.textContent = text;
  overlayBar.style.width = `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
  overlay.classList.remove("hidden");
}

function updateOverlay(text?: string, ratio?: number): void {
  if (text) overlayText.textContent = text;
  if (typeof ratio === "number") overlayBar.style.width = `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
}

function hideOverlay(): void {
  overlay.classList.add("hidden");
  overlayBar.style.width = "0%";
}

function activeSource(): WebSource | null {
  const dataset = state.dataset;
  if (!dataset || state.sourceFilter === "all") return null;
  return dataset.sources.find((source) => source.id === state.sourceFilter) ?? null;
}

/** 当前来源 + 当前平台的对话；选择「全部来源」时使用合并去重后的视图。 */
function enabledPlatformSet(): Set<ChatPlatform> {
  return new Set(state.enabledPlatforms);
}

function isPlatformEnabled(platform: ChatPlatform): boolean {
  return state.enabledPlatforms.includes(platform);
}

function baseConversations(): DeepSeekConversation[] {
  const dataset = state.dataset;
  if (!dataset) return [];
  const enabled = enabledPlatformSet();
  const list = (activeSource()?.conversations ?? dataset.conversations).filter((conversation) =>
    enabled.has(conversationPlatform(conversation)),
  );
  if (state.platformFilter === "all") return list;
  return list.filter((conversation) => conversationPlatform(conversation) === state.platformFilter);
}

function selectedConversation(): DeepSeekConversation | null {
  if (!state.selectedId) return null;
  return baseConversations().find((conversation) => conversation.sessionId === state.selectedId) ?? null;
}

function datasetMessageCount(dataset: WebDataset): number {
  return dataset.conversations.reduce((sum, conversation) => sum + conversation.messages.length, 0);
}

function datasetImportedAt(dataset: WebDataset): number {
  return dataset.sources.reduce((latest, source) => Math.max(latest, source.importedAt), 0);
}

function datasetSourceSize(dataset: WebDataset): number {
  return dataset.sources.reduce((sum, source) => sum + (source.sourceSize ?? 0), 0);
}

/* ------------------------------------------------------------------ */
/* 数据装载 / 持久化                                                    */
/* ------------------------------------------------------------------ */

function applyLibraryToDataset(dataset: WebDataset): void {
  applyLibrary(dataset.conversations, state.library);
  for (const source of dataset.sources) applyLibrary(source.conversations, state.library);
}

/** 修改任意整理字段（分类、星标、标签）并同步所有来源里的同一条对话。 */
function updateConversationMeta(sessionId: string, patch: Parameters<typeof setLibraryMeta>[2]): void {
  const dataset = state.dataset;
  if (!dataset) return;
  setLibraryMeta(state.library, sessionId, patch);
  saveLibrary(state.library);
  for (const conversation of dataset.conversations) {
    if (conversation.sessionId === sessionId) applyLibrary([conversation], state.library);
  }
  for (const source of dataset.sources) {
    for (const conversation of source.conversations) {
      if (conversation.sessionId === sessionId) applyLibrary([conversation], state.library);
    }
  }
}

/** 修改分类时同步所有来源中的同一对话，避免切换来源后又变回旧分类。 */
function setCategoryEverywhere(sessionId: string, category: string): void {
  updateConversationMeta(sessionId, { category, categories: [category] });
}

function setCategoriesEverywhere(sessionId: string, categories: string[]): void {
  const unique = Array.from(new Set(categories.map((item) => item.trim()).filter(Boolean)));
  const primary = unique[0] ?? "未分类";
  updateConversationMeta(sessionId, { category: primary, categories: unique.length ? unique : [primary] });
}

async function persistDataset(dataset: WebDataset | null): Promise<boolean> {
  const saved = await saveDataset(dataset as WebDataset);
  if (isTauriRuntime()) {
    void writeNativeDataset(dataset);
  }
  return saved;
}

function installDataset(dataset: WebDataset): void {
  state.dataset = dataset;
  applyLibraryToDataset(dataset);
  state.index = buildSearchIndex(dataset.conversations);
  state.query = "";
  state.search = null;
  state.categoryFilter = new Set();
  state.timeFilter = "all";
  state.roleFilter = "all";
  state.starOnly = false;
  state.tagFilter = "";
  state.filterImage = false;
  state.filterSources = false;
  state.filterThinking = false;
  state.dateFrom = "";
  state.dateTo = "";
  state.matchScope = "all";
  state.searchLimit = 100;
  state.listLimit = 300;
  state.batchMode = false;
  state.batchSelected.clear();
  if (state.sourceFilter !== "all" && !dataset.sources.some((source) => source.id === state.sourceFilter)) {
    state.sourceFilter = "all";
  }
  if (
    state.platformFilter !== "all" &&
    !dataset.conversations.some((conversation) => conversationPlatform(conversation) === state.platformFilter)
  ) {
    state.platformFilter = "all";
  }
  state.sort = "updated";
  state.selectedId = null;
  state.selectedMessageIndex = null;
  searchInput.value = "";
  searchInput.disabled = false;
  exportButton.disabled = false;
  statsButton.disabled = false;
  renderAll();
  if ((dataset.duplicates ?? 0) > 0) {
    toast(`已自动合并 ${dataset.duplicates.toLocaleString()} 条重复对话，当前有效对话 ${dataset.conversations.length.toLocaleString()} 条`);
  }
}

/** 重新合并来源（例如更换重复对话的首选版本），保留当前筛选。 */
function rebuildDataset(): void {
  const dataset = state.dataset;
  if (!dataset) return;
  const next = makeDataset(dataset.sources, { preferredSources: state.library.preferredSources });
  state.dataset = next;
  applyLibraryToDataset(next);
  state.index = buildSearchIndex(next.conversations);
  runSearch();
  renderAll();
  void persistDataset(next);
}

async function handleFile(file: File, expectedPlatform?: ChatPlatform): Promise<void> {
  if (!file) return;
  if (file.size > 512 * 1024 * 1024) {
    toast("文件超过 512 MB，浏览器内存可能不足；建议先在桌面转换器里拆分。", "error");
    return;
  }

  // 完整备份 ZIP 走恢复流程；普通导入 ZIP 仍由 importDatasetFile 处理。
  if (/\.zip$/i.test(file.name)) {
    try {
      const backup = await readFullBackup(file);
      if (await restoreBackupData(backup, file.name)) return;
    } catch {
      // 不是完整备份（例如分类 Markdown ZIP），继续按普通导入处理。
    }
  }
  showOverlay(`正在读取 ${file.name}…`, 0.05);
  try {
    const imported = await importDatasetFile(file, (text) => updateOverlay(text), {
      platform: expectedPlatform,
    });
    const expanded = expandImportedSource(imported);
    const previous = state.dataset;
    const fresh = expanded.filter(
      (source) => !previous?.sources.some((existing) => isSameSource(existing, source)),
    );
    if (fresh.length === 0) {
      toast(`「${imported.fileName}」已经在来源列表里，无需重复导入。`);
      return;
    }

    // 同名文件（例如官方导出和回读 ZIP 都叫 conversations.json）加序号，避免来源列表无法区分。
    const usedNames = new Set(previous?.sources.map((source) => source.fileName) ?? []);
    for (const source of fresh) {
      if (!usedNames.has(source.fileName)) {
        usedNames.add(source.fileName);
        continue;
      }
      const base = source.fileName;
      let index = 2;
      while (usedNames.has(`${base}（来源 ${index}）`)) index += 1;
      source.fileName = `${base}（来源 ${index}）`;
      usedNames.add(source.fileName);
    }

    updateOverlay("正在合并来源并建立全文搜索索引…", 0.72);
    await nextPaint();
    const next = makeDataset([...(previous?.sources ?? []), ...fresh], {
      preferredSources: state.library.preferredSources,
    });
    const knownIds = new Set(previous?.conversations.map((conversation) => conversation.sessionId) ?? []);
    const incoming = fresh.flatMap((source) => source.conversations);
    const duplicates = incoming.filter((conversation) => knownIds.has(conversation.sessionId)).length;
    const added = incoming.length - duplicates;

    state.sourceFilter = "all";
    state.platformFilter = expectedPlatform ?? "all";
    installDataset(next);
    if (expectedPlatform) {
      state.platformFilter = expectedPlatform;
      renderAll();
    }
    updateOverlay("正在写入本地缓存…", 0.9);
    const cached = await persistDataset(next);
    if (!cached) {
      toast("已导入，但本地缓存失败；刷新页面后需要重新导入。", "error");
    } else {
      if (previous) {
        toast(
          `已加入 ${fresh.length} 个来源：新增 ${added.toLocaleString()} 条，重复 ${Math.max(
            0,
            duplicates,
          ).toLocaleString()} 条；共 ${next.sources.length} 个来源 / ${next.conversations.length.toLocaleString()} 条对话`,
        );
      } else {
        toast(
          `已导入 ${next.conversations.length.toLocaleString()} 条对话 / ${datasetMessageCount(
            next,
          ).toLocaleString()} 条消息${imported.skipped ? `（跳过 ${imported.skipped} 条）` : ""}`,
        );
      }
      void requestPersistentStorage();
    }
  } catch (error) {
    console.error(error);
    toast(error instanceof Error ? error.message : "导入失败，请检查文件。", "error");
  } finally {
    hideOverlay();
    fileInput.value = "";
    state.pendingPlatform = null;
  }
}

/* ------------------------------------------------------------------ */
/* 主题 / 桌面客户端通信                                               */
/* ------------------------------------------------------------------ */

const COMPANION_ORIGIN = "http://127.0.0.1:34567";

function currentAppSettings(): AppSettings {
  return {
    enabledPlatforms: [...state.enabledPlatforms],
    themePreference: state.themePreference,
    autoBackup: state.autoBackup,
  };
}

function persistAppSettings(): void {
  saveAppSettings(currentAppSettings());
}

function applyTheme(): void {
  state.theme = resolveTheme(state.themePreference);
  document.documentElement.dataset.theme = state.theme;
  themeToggle.innerHTML = icon(state.theme === "dark" ? "sun" : "moon");
  themeToggle.title = state.theme === "dark" ? "切换到浅色主题" : "切换到深色主题";
  themeToggle.setAttribute("aria-label", themeToggle.title);
  localStorage.setItem("deepseek-organizer-theme", state.theme);
  persistAppSettings();
  if (state.dataset && !selectedConversation()) {
    disposeInsightCharts();
    renderInsightDashboard();
  }
}

function setThemePreference(preference: ThemePreference): void {
  state.themePreference = preference;
  applyTheme();
  if (settingsDialog.open) renderSettings();
}

function updateCompanionState(): void {
  const element = document.getElementById("companion-state");
  if (!element) return;
  element.classList.toggle("online", state.companionOnline);
  element.innerHTML = `<span class="dot"></span><span>${
    state.companionOnline ? "已连接桌面端" : "未连接桌面端"
  }</span>`;
}

async function checkCompanion(): Promise<void> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 900);
    const response = await fetch(`${COMPANION_ORIGIN}/api/health`, {
      signal: controller.signal,
      cache: "no-store",
    });
    window.clearTimeout(timer);
    const data = (await response.json()) as { ok?: boolean };
    state.companionOnline = response.ok && data.ok === true;
  } catch {
    state.companionOnline = false;
  }
  updateCompanionState();
}

async function syncFromCompanion(): Promise<void> {
  syncButton.disabled = true;
  syncButton.textContent = "同步中…";
  try {
    const tokenResponse = await fetch(`${COMPANION_ORIGIN}/api/sync-token`, {
      cache: "no-store",
    });
    if (!tokenResponse.ok) throw new Error("桌面客户端未授权本次同步");
    const { token } = (await tokenResponse.json()) as { token?: string };
    if (!token) throw new Error("桌面客户端没有返回同步令牌");
    const response = await fetch(
      `${COMPANION_ORIGIN}/api/latest?token=${encodeURIComponent(token)}`,
      { cache: "no-store" },
    );
    if (!response.ok) throw new Error("桌面客户端没有可同步的数据");
    const data = (await response.json()) as {
      fileName?: string;
      payload?: unknown;
      importedAt?: string;
    };
    if (data.payload == null) throw new Error("桌面客户端还没有收到扩展数据");
    const file = new File([JSON.stringify(data.payload)], data.fileName ?? "companion-import.json", {
      type: "application/json",
    });
    await handleFile(file);
    state.companionOnline = true;
    updateCompanionState();
    toast(`已从桌面客户端同步 ${data.fileName ?? "最新对话"}`);
    void notifyDesktop("对话已同步", `已从桌面客户端接收 ${data.fileName ?? "最新对话"}`);
  } catch (error) {
    state.companionOnline = false;
    updateCompanionState();
    const message = error instanceof Error ? error.message : String(error);
    toast(`请先启动桌面客户端：${message}`, "error");
  } finally {
    syncButton.disabled = false;
    syncButton.textContent = "⇅ 同步";
  }
}

declare global {
  interface Window {
    __handleAndroidBack?: () => boolean;
  }
}

/** Android 物理返回键：先处理页面内部层级，返回 false 才退出应用。 */
function installAndroidBackHandler(): void {
  window.__handleAndroidBack = () => {
    if (!isMobileLayout()) return false;
    if (textPromptDialog.open) {
      finishTextPrompt(null);
      return true;
    }
    if (categoryDialog.open) {
      categoryDialogSession = "";
      categoryDialog.close();
      return true;
    }
    if (settingsDialog.open) {
      settingsDialog.close();
      applyMobileView(mobileView);
      return true;
    }
    if (!mobileReaderMenu.classList.contains("hidden")) {
      mobileReaderMenu.classList.add("hidden");
      return true;
    }
    if (mobileDrawerOpen) {
      closeMobileDrawer();
      return true;
    }
    if (mobileView === "reader" || mobileView === "list") {
      mobileBack();
      return true;
    }
    return false;
  };
}

async function boot(): Promise<void> {
  document.documentElement.dataset.theme = state.theme;
  bindEvents();
  applyTheme();
  setupTauriBridge(() => void syncFromCompanion());
  setupWindowChrome();
  void checkCompanion();
  renderAll();
  applyMobileView("home");
  installAndroidBackHandler();
  showOverlay("正在加载本地缓存…", 0.2);
  let loadedMobile = false;
  try {
    // Android：优先读取扫码同步写入沙盒的 data.json；
    // 解析放到 Worker，图表/索引安装放到空闲帧，避免 40MB 数据卡死首屏。
    if (isMobileRuntime()) {
      loadedMobile = await loadStoredMobileDataset();
    }
    if (!loadedMobile && isTauriRuntime()) {
      const info = await getStorageInfo();
      if (info) {
        state.storagePath = info.path;
        state.storageDefaultPath = info.defaultPath;
      }
      const native = await readNativeDataset();
      if (native?.sources?.length) {
        updateOverlay("正在加载本地 data.json…", 0.6);
        await nextPaint();
        installDataset(makeDataset(native.sources));
        loadedMobile = true;
      }
    }
    if (!loadedMobile) {
      const cached = await loadDataset();
      if (cached) {
        applyLibraryToDataset(cached);
        updateOverlay("正在建立搜索索引…", 0.7);
        await nextPaint();
        installDataset(cached);
        if (isTauriRuntime()) void writeNativeDataset(cached);
        toast("已恢复上次导入的数据。点右上角可重新导入。");
      }
    }
  } catch (error) {
    console.error(error);
    toast(error instanceof Error ? error.message : "本地数据加载失败。", "error");
  } finally {
    hideOverlay();
    renderAll();
    applyMobileView("home");
    if (!state.dataset && isMobileRuntime()) {
      toast("暂无数据，请点击「扫码同步」连接电脑端。");
    }
    void maybeAutoBackup();
  }
}

/* ------------------------------------------------------------------ */
/* 渲染：顶部信息 / 侧栏                                                */
/* ------------------------------------------------------------------ */

function renderMeta(): void {
  const dataset = state.dataset;
  if (!dataset) {
    metaBar.classList.add("hidden");
    return;
  }
  const categories = new Set(dataset.conversations.map(categoryOf));
  const sourceCount = dataset.sources.length;
  const label = sourceCount === 1 ? dataset.sources[0].fileName : `${sourceCount} 个来源`;
  const active = activeSource();
  const sourceTitle = dataset.sources.map((source) => source.fileName).join("\n");
  const size = datasetSourceSize(dataset);
  metaBar.classList.remove("hidden");
  metaBar.innerHTML = `
    <div class="meta-file" title="${escapeHtml(sourceTitle)}">
      <span class="meta-dot"></span>
      <strong>${escapeHtml(label)}</strong>
      <span>导入于 ${escapeHtml(formatDateTime(datasetImportedAt(dataset)))}</span>
      ${active ? `<span class="meta-active">浏览：${escapeHtml(active.fileName)}</span>` : ""}
    </div>
    <div class="meta-stats">
      <span><strong>${sourceCount}</strong> 来源</span>
      <span><strong>${dataset.conversations.length.toLocaleString()}</strong> 对话</span>
      <span><strong>${datasetMessageCount(dataset).toLocaleString()}</strong> 消息</span>
      <span><strong>${categories.size}</strong> 分类</span>
      ${size ? `<span>${(size / 1024 / 1024).toFixed(1)} MB</span>` : ""}
    </div>
  `;
}

function paneToggleHtml(kind: "sidebar" | "list"): string {
  const collapsed = kind === "sidebar" ? state.sidebarCollapsed : state.listCollapsed;
  const label =
    kind === "sidebar"
      ? collapsed
        ? "展开左侧导航栏"
        : "折叠左侧导航栏"
      : collapsed
        ? "展开对话列表栏"
        : "折叠对话列表栏";
  // 悬浮在面板右缘中点的极细胶囊按钮；折叠后用 24px rail 重新展开。
  return `<button type="button" class="pane-toggle ${collapsed ? "is-collapsed" : ""}" data-pane-toggle="${kind}" aria-label="${label}" title="${label}">
    ${icon(collapsed ? "chevron-right" : "chevron-left", "pane-arrow")}
  </button>`;
}

function applyPaneState(): void {
  main.classList.toggle("sidebar-collapsed", state.sidebarCollapsed);
  main.classList.toggle("list-collapsed", state.listCollapsed);
  sidebar.classList.toggle("is-collapsed", state.sidebarCollapsed);
  listPane.classList.toggle("is-collapsed", state.listCollapsed);
}

function togglePane(kind: "sidebar" | "list"): void {
  if (kind === "sidebar") {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    localStorage.setItem("deepseek-organizer-sidebar-collapsed", state.sidebarCollapsed ? "1" : "0");
  } else {
    state.listCollapsed = !state.listCollapsed;
    localStorage.setItem("deepseek-organizer-list-collapsed", state.listCollapsed ? "1" : "0");
  }
  applyPaneState();
  const collapsed = kind === "sidebar" ? state.sidebarCollapsed : state.listCollapsed;
  const label = collapsed
    ? kind === "sidebar"
      ? "展开左侧导航栏"
      : "展开对话列表栏"
    : kind === "sidebar"
      ? "折叠左侧导航栏"
      : "折叠对话列表栏";
  for (const button of main.querySelectorAll<HTMLButtonElement>(`[data-pane-toggle="${kind}"]`)) {
    button.classList.toggle("is-collapsed", collapsed);
    button.innerHTML = icon(collapsed ? "chevron-right" : "chevron-left", "pane-arrow");
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
  }
}

function platformLabel(platform: ChatPlatform | "all"): string {
  return PLATFORM_META.find((item) => item.id === platform)?.label ?? platform;
}

function platformPillsHtml(): string {
  const platforms: Array<ChatPlatform | "all"> = ["all", ...state.enabledPlatforms];
  return `<div class="platform-pills ${state.enabledPlatforms.length === 0 ? "is-empty" : ""}" role="group" aria-label="按平台筛选">
    ${platforms
      .map((platform) => {
        const label = platform === "all" ? "全部" : platformLabel(platform);
        const active = state.platformFilter === platform;
        return `<button type="button" class="platform-pill ${active ? "active" : ""}" data-pill-platform="${platform}" aria-pressed="${active}">${escapeHtml(label)}</button>`;
      })
      .join("")}
  </div>`;
}

function platformCounts(): Map<ChatPlatform | "all", number> {
  const counts = new Map<ChatPlatform | "all", number>();
  const conversations = state.dataset?.conversations ?? [];
  counts.set("all", conversations.length);
  for (const conversation of conversations) {
    const platform = conversationPlatform(conversation) as ChatPlatform;
    counts.set(platform, (counts.get(platform) ?? 0) + 1);
  }
  return counts;
}

function platformNavHtml(): string {
  const counts = platformCounts();
  return `<div class="platform-nav" role="group" aria-label="按平台筛选">
    ${PLATFORM_META.map(
      (platform) => `
      <button type="button" class="platform-tile ${
        state.platformFilter === platform.id ? "active" : ""
      }" data-platform="${platform.id}" style="--platform-color:${platform.color}" title="${escapeHtml(
        platform.label,
      )} · ${(counts.get(platform.id) ?? 0).toLocaleString()} 条对话">
        <span class="platform-mark ${platform.id === "all" ? "platform-mark-all" : ""}">${
          platform.id === "all"
            ? `<span>ALL</span>`
            : `<img src="${PLATFORM_ICONS[platform.id]}" alt="" loading="lazy" />`
        }</span>
        <span class="platform-name">${escapeHtml(platform.label)}</span>
      </button>`,
    ).join("")}
  </div>`;
}

function renderSidebar(): void {
  const dataset = state.dataset;
  if (!dataset) {
    sidebar.innerHTML = "";
    return;
  }

  const base = baseConversations();
  const counts = new Map<string, number>();
  for (const conversation of base) {
    for (const category of categoriesOf(conversation)) {
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
  }
  const known = CATEGORY_ORDER.filter((category) => counts.has(category));
  const custom = Array.from(counts.keys())
    .filter((category) => !CATEGORY_ORDER.includes(category))
    .sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0));
  const unusedCustom = state.library.customCategories
    .filter((category) => !known.includes(category) && !custom.includes(category))
    .sort((a, b) => a.localeCompare(b, "zh-CN"));
  const categories = [...known, ...custom, ...unusedCustom];
  const allActive = state.categoryFilter.size === 0;
  const timeCounts = countTimeFilters(base);
  const starredCount = base.filter((conversation) => conversation.starred).length;
  const tagCounts = new Map<string, number>();
  for (const conversation of base) {
    for (const tag of conversation.tags ?? []) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
  }
  const tags = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN"));
  const hasAdvanced =
    state.filterImage ||
    state.filterSources ||
    state.filterThinking ||
    Boolean(state.dateFrom) ||
    Boolean(state.dateTo) ||
    state.matchScope !== "all";
  const sourceButtons = dataset.sources
    .map((source) => {
      const active = state.sourceFilter === source.id;
      return `<div class="source-row ${active ? "active" : ""}">
        <button type="button" class="source-item" data-source="${escapeHtml(source.id)}" title="${escapeHtml(
          `${source.fileName} · 导入于 ${formatDateTime(source.importedAt)}`,
        )}">
          <span class="source-name">${escapeHtml(source.fileName)}</span>
          ${
            state.sourceFilter === "all"
              ? ""
              : `<span class="source-count">${source.conversations.length.toLocaleString()}</span>`
          }
        </button>
        ${
          dataset.sources.length > 1
            ? `<button type="button" class="source-remove" data-remove-source="${escapeHtml(
                source.id,
              )}" title="移除这个来源" aria-label="移除来源">×</button>`
            : ""
        }
      </div>`;
    })
    .join("");

  sidebar.innerHTML = `
    <div class="pane-head">
      <div class="pane-title">
        <span class="pane-logo">AI</span>
        <span class="pane-name">记忆中枢</span>
      </div>
    </div>
    <div class="pane-body">
    <div class="companion-bar ${state.companionOnline ? "online" : ""}" id="companion-state">
      <span class="dot"></span><span>${state.companionOnline ? "已连接桌面端" : "未连接桌面端"}</span>
    </div>

    <div class="side-section">
      <div class="side-heading">
        <span>分类</span>
        <button type="button" class="link-button" id="clear-filters">重置</button>
      </div>
      <button type="button" class="cat-item ${allActive ? "active" : ""}" data-cat="">
        <span class="cat-name">${icon("inbox", "cat-icon")}<span>全部对话</span></span>
        <span class="cat-count">${base.length.toLocaleString()}</span>
      </button>
      ${categories
        .map(
          (category) => `
        <button type="button" class="cat-item ${state.categoryFilter.has(category) ? "active" : ""}" data-cat="${escapeHtml(
          category,
        )}">
          <span class="cat-name">${categoryIcon(category)}<span>${escapeHtml(category)}</span></span>
          <span class="cat-count">${(counts.get(category) ?? 0).toLocaleString()}</span>
        </button>`,
        )
        .join("")}
      <button type="button" class="cat-item add-category" data-action="new-category">
        <span class="cat-name">${icon("plus", "cat-icon")}<span>新建分类</span></span>
      </button>
    </div>

    <div class="side-section">
      <div class="side-heading"><span>整理</span></div>
      <button type="button" class="cat-item ${state.starOnly ? "active" : ""}" data-filter="starred">
        <span class="cat-name">${icon("star", "cat-icon")}<span>星标</span></span>
        <span class="cat-count">${starredCount.toLocaleString()}</span>
      </button>
    </div>

    ${
      tags.length
        ? `<div class="side-section">
      <div class="side-heading"><span>标签</span></div>
      ${tags
        .map(
          ([tag, count]) => `<button type="button" class="cat-item ${state.tagFilter === tag ? "active" : ""}" data-tag="${escapeHtml(
            tag,
          )}">
            <span class="cat-name">${icon("hash", "cat-icon")}<span>${escapeHtml(tag)}</span></span>
            <span class="cat-count">${count.toLocaleString()}</span>
          </button>`,
        )
        .join("")}
    </div>`
        : ""
    }

    <div class="side-section">
      <div class="side-heading">
        <span>来源</span>
        <button type="button" class="link-button" data-action="source-files" title="查看物理文件">⚙</button>
      </div>
      <button type="button" class="source-item source-all active" data-source="all">
        <span class="source-name">全部来源</span>
        <span class="source-count">${dataset.conversations.length.toLocaleString()}</span>
      </button>
      <p class="side-hint">全部来源已按会话去重合并；点齿轮查看物理文件。</p>
    </div>

    <div class="side-section">
      <div class="side-heading"><span>时间</span><span class="side-sub">按更新时间</span></div>
      <div class="time-list">
        ${TIME_FILTERS.map(
          (option) => `
          <button type="button" class="time-item ${state.timeFilter === option.value ? "active" : ""}" data-time="${
            option.value
          }" title="${escapeHtml(option.hint)}">
            <span>${escapeHtml(option.label)}</span>
            <span class="time-count">${timeCounts[option.value].toLocaleString()}</span>
          </button>`,
        ).join("")}
      </div>
    </div>

    <details class="side-section advanced" ${hasAdvanced ? "open" : ""}>
      <summary class="side-heading"><span>更多筛选</span><span class="side-sub">${hasAdvanced ? "已启用" : ""}</span></summary>
      <div class="advanced-body">
        <label class="check-row"><input type="checkbox" data-filter-flag="image" ${
          state.filterImage ? "checked" : ""
        } /> 有图片附件</label>
        <label class="check-row"><input type="checkbox" data-filter-flag="sources" ${
          state.filterSources ? "checked" : ""
        } /> 有联网来源</label>
        <label class="check-row"><input type="checkbox" data-filter-flag="thinking" ${
          state.filterThinking ? "checked" : ""
        } /> 有思考过程</label>
        <div class="advanced-row">
          <span>日期</span>
          <input id="date-from" type="date" value="${escapeHtml(state.dateFrom)}" aria-label="起始日期" />
          <span>至</span>
          <input id="date-to" type="date" value="${escapeHtml(state.dateTo)}" aria-label="结束日期" />
        </div>
        <label class="advanced-row">
          <span>按</span>
          <select id="date-field" class="select">
            <option value="updated" ${state.dateField === "updated" ? "selected" : ""}>更新时间</option>
            <option value="created" ${state.dateField === "created" ? "selected" : ""}>创建时间</option>
          </select>
        </label>
        <label class="advanced-row">
          <span>命中</span>
          <select id="match-scope" class="select">
            <option value="all" ${state.matchScope === "all" ? "selected" : ""}>标题 + 正文</option>
            <option value="title" ${state.matchScope === "title" ? "selected" : ""}>仅标题</option>
            <option value="body" ${state.matchScope === "body" ? "selected" : ""}>仅正文</option>
          </select>
        </label>
        <button type="button" class="link-button" data-action="clear-advanced">清空更多筛选</button>
      </div>
    </details>

    </div>
    ${paneToggleHtml("sidebar")}
  `;
}

/* ------------------------------------------------------------------ */
/* 渲染：对话列表 / 搜索结果                                             */
/* ------------------------------------------------------------------ */

function conversationHasImage(conversation: DeepSeekConversation): boolean {
  return conversation.messages.some((message) =>
    (message.attachments ?? []).some((attachment) =>
      /\.(?:png|jpe?g|gif|webp|bmp|svg|heic|heif)$/i.test(attachment.name),
    ),
  );
}

function conversationHasSources(conversation: DeepSeekConversation): boolean {
  return conversation.messages.some((message) => (message.sources ?? []).length > 0);
}

function conversationHasThinking(conversation: DeepSeekConversation): boolean {
  return conversation.messages.some((message) => Boolean(message.thinking?.trim()));
}

function localDayBoundary(value: string, endOfDay: boolean): number | null {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

function conversationFilterDate(conversation: DeepSeekConversation): number | undefined {
  return state.dateField === "created"
    ? conversation.createdAt
    : conversation.updatedAt ?? conversation.createdAt;
}

function matchesAdvancedFilters(conversation: DeepSeekConversation): boolean {
  if (state.starOnly && !conversation.starred) return false;
  if (state.tagFilter && !(conversation.tags ?? []).includes(state.tagFilter)) return false;
  if (state.categoryFilter.size > 0 && !categoriesOf(conversation).some((item) => state.categoryFilter.has(item))) return false;
  if (!matchesTimeFilter(conversation, state.timeFilter)) return false;
  if (state.filterImage && !conversationHasImage(conversation)) return false;
  if (state.filterSources && !conversationHasSources(conversation)) return false;
  if (state.filterThinking && !conversationHasThinking(conversation)) return false;

  const from = localDayBoundary(state.dateFrom, false);
  const to = localDayBoundary(state.dateTo, true);
  if (from || to) {
    const timestamp = conversationFilterDate(conversation);
    if (!timestamp) return false;
    const ms = timestamp < 1e12 ? timestamp * 1000 : timestamp;
    if (from && ms < from) return false;
    if (to && ms > to) return false;
  }
  return true;
}

function filteredConversations(): DeepSeekConversation[] {
  const list = baseConversations().filter(matchesAdvancedFilters);
  return [...list].sort((a, b) => {
    if (state.sort === "messages") return b.messages.length - a.messages.length;
    if (state.sort === "title") return a.title.localeCompare(b.title, "zh-CN");
    return (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.title.localeCompare(b.title, "zh-CN");
  });
}

function conversationExcerpt(conversation: DeepSeekConversation): string {
  const userMessage = conversation.messages.find((message) => message.role === "user" && message.content.trim());
  const text = userMessage?.content ?? conversation.messages.find((message) => message.content.trim())?.content ?? "";
  return truncate(text || "（无文本内容）", 110);
}

function platformBadgeHtml(conversation: DeepSeekConversation): string {
  const platform = conversationPlatform(conversation);
  const meta = PLATFORM_META.find((item) => item.id === platform);
  return `<span class="platform-badge" style="--platform-color:${meta?.color ?? "#4d6bfe"}" title="${escapeHtml(
    meta?.label ?? platform,
  )}">${escapeHtml(meta?.short ?? platform)}</span>`;
}

function renderConversationItem(conversation: DeepSeekConversation): string {
  const checked = state.batchSelected.has(conversation.sessionId);
  const mergeLabel = mergeBadge(conversation);
  const conversationCategories = categoriesOf(conversation);
  const categoryBadges = conversationCategories
    .slice(0, 2)
    .map(
      (category) =>
        `<span class="badge ${categoryClass(category)}">${escapeHtml(category)}</span>`,
    )
    .join("");
  const moreCategories =
    conversationCategories.length > 2
      ? `<span class="badge cat-more" title="${escapeHtml(conversationCategories.join("、"))}">+${
          conversationCategories.length - 2
        }</span>`
      : "";
  return `
        <div class="conv-row ${checked ? "batch-checked" : ""}">
          ${
            state.batchMode
              ? `<label class="conv-check" title="选择这条对话"><input type="checkbox" data-batch-id="${escapeHtml(
                  conversation.sessionId,
                )}" ${checked ? "checked" : ""} /></label>`
              : ""
          }
          <button type="button" class="conv-item ${
            conversation.sessionId === state.selectedId ? "selected" : ""
          }" data-conv-id="${escapeHtml(conversation.sessionId)}">
            <div class="conv-top">
              <span class="conv-title">${conversation.starred ? icon("star", "inline-icon star-filled") : ""}${escapeHtml(conversation.title)}${
                mergeLabel
                  ? `<span class="merged-badge" title="${escapeHtml(mergeLabel)}">[合并 ×${conversation.mergedFrom}]</span>`
                  : ""
              }</span>
              <span class="conv-badges">${platformBadgeHtml(conversation)}${categoryBadges}${moreCategories}</span>
            </div>
            <p class="conv-excerpt">${escapeHtml(conversationExcerpt(conversation))}</p>
            ${
              conversation.tags?.length
                ? `<div class="conv-tags">${conversation.tags
                    .map((tag) => `<span class="tag-chip">${escapeHtml(tag)}</span>`)
                    .join("")}</div>`
                : ""
            }
            <div class="conv-meta">
              <span>${conversation.messages.length.toLocaleString()} 条消息</span>
              <span>${escapeHtml(formatDate(conversation.updatedAt ?? conversation.createdAt))}</span>
            </div>
          </button>
        </div>`;
}

function conversationListBody(list: DeepSeekConversation[]): string {
  if (list.length === 0) {
    if (state.enabledPlatforms.length === 0) {
      return `<div class="empty-list"><p>请在设置中启用至少一个平台</p><p class="muted">未启用的平台不会出现在列表与洞察中。</p><button type="button" class="button small primary" data-action="open-settings">打开设置</button></div>`;
    }
    if (state.platformFilter !== "all") {
      const label = platformLabel(state.platformFilter);
      return `<div class="empty-list"><p>还没有 ${escapeHtml(
        label,
      )} 的对话。</p><button type="button" class="button small primary" data-action="import-platform">导入 ${escapeHtml(
        label,
      )} 数据</button></div>`;
    }
    return `<div class="empty-list"><p>没有符合筛选的对话。</p><button type="button" class="link-button" data-action="clear-filters">清除筛选</button></div>`;
  }
  if (state.sort !== "updated") return list.map(renderConversationItem).join("");
  // 默认按更新时间浏览时，以月为组插入时间标题，避免长列表失去时间感。
  return groupByMonth(list)
    .map(
      (group) => `
        <section class="time-group">
          <h3 class="time-group-head">
            <span>${escapeHtml(group.label)}</span>
            <span>${group.conversations.length.toLocaleString()} 条</span>
          </h3>
          ${group.conversations.map(renderConversationItem).join("")}
        </section>`,
    )
    .join("");
}

function categoryNames(): string[] {
  const names = new Set<string>(CATEGORY_ORDER);
  for (const category of state.library.customCategories) names.add(category);
  for (const conversation of state.dataset?.conversations ?? []) {
    for (const category of categoriesOf(conversation)) names.add(category);
  }
  return Array.from(names);
}

function batchBar(): string {
  const selected = state.batchSelected.size;
  return `<div class="batch-bar">
    <label class="batch-all"><input type="checkbox" id="batch-all" ${
      selected > 0 && selected === filteredConversations().length ? "checked" : ""
    } /> 全选</label>
    <button type="button" class="link-button" data-batch="clear-selection" ${selected ? "" : "disabled"}>取消全选</button>
    <span class="batch-count">已选择 ${selected.toLocaleString()} 个对话</span>
    <select id="batch-category" class="select" aria-label="批量分类">
      <option value="">批量改为…</option>
      ${categoryNames()
        .map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`)
        .join("")}
      <option value="__new__">+ 新建分类…</option>
    </select>
    <button type="button" class="button small secondary" data-batch="category" ${selected ? "" : "disabled"}>应用分类</button>
    <button type="button" class="button small secondary" data-batch="export" ${selected ? "" : "disabled"}>导出所选</button>
    <button type="button" class="button small danger" data-batch="delete" ${selected ? "" : "disabled"}>删除</button>
    <button type="button" class="link-button" data-batch="exit">退出批量</button>
  </div>`;
}

function renderConversationList(): void {
  const list = filteredConversations();
  const total = baseConversations().length;
  const visible = list.slice(0, state.listLimit);
  listPane.innerHTML = `
    <div class="pane-head">
      <div class="pane-title">
        <h2>对话</h2>
        <p>${list.length.toLocaleString()} / ${total.toLocaleString()} 条</p>
      </div>
    </div>
    ${platformPillsHtml()}
    <div class="pane-toolbar">
      <select id="sort-select" class="select" aria-label="排序">
        <option value="updated" ${state.sort === "updated" ? "selected" : ""}>按时间</option>
        <option value="messages" ${state.sort === "messages" ? "selected" : ""}>消息数</option>
        <option value="title" ${state.sort === "title" ? "selected" : ""}>标题</option>
      </select>
      ${
        state.platformFilter !== "all"
          ? `<button type="button" class="button small primary" data-action="import-platform">导入 ${escapeHtml(
              platformLabel(state.platformFilter),
            )} 数据</button>`
          : ""
      }
      <button type="button" class="link-button" data-action="toggle-batch">${state.batchMode ? "退出批量" : "批量整理"}</button>
      <button type="button" class="button small secondary" data-action="sync-companion" title="从桌面客户端同步">⇅ 同步</button>
    </div>
    <div class="pane-body">
    ${state.batchMode ? batchBar() : ""}
    <div class="list-scroll">
      ${conversationListBody(visible)}
      ${
        visible.length < list.length
          ? `<div class="list-more"><button type="button" class="button small secondary" data-action="load-more">加载更多（剩余 ${(
              list.length - visible.length
            ).toLocaleString()} 条）</button></div>`
          : ""
      }
    </div>
    </div>
    ${paneToggleHtml("list")}
  `;
}

let listGrowPending = false;

/** 追加一页对话，并保持当前滚动位置；供桌面“加载更多”和移动端触底自动加载复用。 */
function growConversationList(): void {
  if (listGrowPending) return;
  const list = filteredConversations();
  if (state.listLimit >= list.length) return;
  const scroller = listPane.querySelector<HTMLElement>(
    isMobileLayout() ? ".pane-body" : ".list-scroll",
  );
  const previousTop = scroller?.scrollTop ?? 0;
  listGrowPending = true;
  state.listLimit += 300;
  renderList();
  window.requestAnimationFrame(() => {
    const next = listPane.querySelector<HTMLElement>(
      isMobileLayout() ? ".pane-body" : ".list-scroll",
    );
    if (next) next.scrollTop = previousTop;
    listGrowPending = false;
  });
}

function roleLabel(role: MessageRole): string {
  return `${icon(ROLE_ICONS[role] ?? ROLE_ICONS.other, "inline-icon")}<span>${ROLE_LABELS[role] ?? ROLE_LABELS.other}</span>`;
}

function renderSearchList(): void {
  const response = state.search;
  if (!response) {
    listPane.innerHTML = `<div class="pane-head"><div class="pane-title"><h2>搜索</h2><p>输入关键词开始搜索</p></div></div>${paneToggleHtml("list")}`;
    return;
  }

  const tokens = response.tokens;
  const groups = response.results
    .map((result) => {
      const hits = result.matches
        .map(
          (hit) => `
        <button type="button" class="search-hit" data-conv-id="${escapeHtml(
          result.conversation.sessionId,
        )}" data-msg-index="${hit.messageIndex}">
          <span class="hit-role role-${hit.role}">${roleLabel(hit.role)}</span>
          <span class="hit-field">${hit.field === "thinking" ? "思考过程" : hit.field === "meta" ? "来源 / 附件" : ""}</span>
          <p>${highlightHtml(hit.snippet, tokens)}</p>
        </button>`,
        )
        .join("");

      return `
      <section class="search-group">
        <button type="button" class="search-conv" data-conv-id="${escapeHtml(result.conversation.sessionId)}">
          <span class="search-conv-title">${highlightHtml(result.conversation.title, tokens)}</span>
          ${platformBadgeHtml(result.conversation)}
          <span class="badge ${categoryClass(categoryOf(result.conversation))}">${escapeHtml(
            categoryOf(result.conversation),
          )}</span>
          ${
            result.titleMatched
              ? `<span class="title-match">标题命中</span>`
              : `<span class="hit-count">${result.matchCount} 条消息命中</span>`
          }
        </button>
        ${hits || `<div class="search-title-only">标题匹配，消息正文未命中。</div>`}
        ${result.matchCount > result.matches.length ? `<div class="more-hits">还有 ${result.matchCount - result.matches.length} 条命中，打开对话查看</div>` : ""}
      </section>`;
    })
    .join("");

  listPane.innerHTML = `
    <div class="pane-head">
      <div class="pane-title">
        <h2>搜索结果</h2>
        <p>${response.conversationCount.toLocaleString()} 条对话 · ${response.messageCount.toLocaleString()} 条消息 · ${response.elapsedMs} ms</p>
      </div>
    </div>
    ${platformPillsHtml()}
    <div class="pane-toolbar">
      <button type="button" class="link-button" data-action="clear-search">清除搜索</button>
      <span class="pane-toolbar-note">按 Esc 返回全部对话</span>
    </div>
    <div class="pane-body">
    <div class="list-scroll search-scroll">
      ${
        response.results.length === 0
          ? `<div class="empty-list"><p>暂无包含该关键词的对话。</p><p class="muted">试试减少关键词，或清除筛选后查看全部对话。</p><button type="button" class="link-button" data-action="clear-search">清除关键词</button></div>`
          : groups
      }
      ${
        response.conversationCount > response.results.length
          ? `<div class="limit-note">
              已显示 ${response.results.length.toLocaleString()} / ${response.conversationCount.toLocaleString()} 条对话。
              <button type="button" class="link-button" data-action="search-more">显示更多</button>
            </div>`
          : ""
      }
    </div>
    </div>
    ${paneToggleHtml("list")}
  `;
}

function renderList(): void {
  if (!state.dataset) return;
  if (state.query.trim()) renderSearchList();
  else renderConversationList();
  // 侧栏筛选变化后，词云按当前筛选结果做 300ms 防抖重算。
  scheduleInsightWordCloud();
}

/* ------------------------------------------------------------------ */
/* 渲染：未选中对话时的全局洞察（ECharts）                              */
/* ------------------------------------------------------------------ */

let insightCharts: echarts.ECharts[] = [];
let wordCloudChart: echarts.ECharts | null = null;
let insightCloudTimer: number | undefined;
let lastInsightCloudKey = "";
let insightResizeObserver: ResizeObserver | null = null;

function disposeInsightCharts(): void {
  for (const chart of insightCharts) chart.dispose();
  insightCharts = [];
  wordCloudChart?.dispose();
  wordCloudChart = null;
  insightResizeObserver?.disconnect();
  insightResizeObserver = null;
  if (insightCloudTimer) window.clearTimeout(insightCloudTimer);
}

/** 只包含会改变词云数据集的侧栏筛选，避免搜索输入触发整轮重算。 */
function insightFilterKey(): string {
  return JSON.stringify({
    categories: Array.from(state.categoryFilter).sort(),
    platform: state.platformFilter,
    source: state.sourceFilter,
    time: state.timeFilter,
    starred: state.starOnly,
    tag: state.tagFilter,
    image: state.filterImage,
    sources: state.filterSources,
    thinking: state.filterThinking,
    from: state.dateFrom,
    to: state.dateTo,
    field: state.dateField,
  });
}

function wordCloudOption(
  keywords: ReturnType<typeof extractKeywords>,
  animate: boolean,
): echarts.EChartsCoreOption {
  return {
    backgroundColor: "transparent",
    animationDurationUpdate: animate ? 320 : 0,
    animationEasingUpdate: "cubicOut",
    tooltip: {
      formatter: (params: { name?: string; value?: number }) =>
        `${params.name ?? ""}：TF-IDF ${Math.round(params.value ?? 0)}`,
    },
    series: [
      {
        type: "wordCloud",
        shape: "circle",
        left: "center",
        top: "center",
        width: "96%",
        height: "96%",
        sizeRange: [12, 40],
        rotationRange: [0, 0],
        gridSize: 7,
        drawOutOfBound: false,
        selectedMode: "single",
        textStyle: {
          fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
          fontWeight: 600,
          color: () => {
            const palette = ["#3150d8", "#5a6ff0", "#0f8f7a", "#b05a24", "#4855a8", "#7a4ba8"];
            return palette[Math.floor(Math.random() * palette.length)];
          },
        },
        data: keywords.map((keyword) => ({
          name: keyword.word,
          value: keyword.score,
          textStyle: keyword.pinned ? { color: "#d97706" } : undefined,
        })),
      },
    ],
  };
}

function updateInsightWordCloud(conversations: DeepSeekConversation[], animate = true): void {
  const wordElement = document.getElementById("insight-wordcloud");
  if (!wordElement) return;
  if (state.enabledPlatforms.length === 0) {
    wordCloudChart?.dispose();
    wordCloudChart = null;
    wordElement.innerHTML = `<p class="muted">请在设置中启用至少一个平台。</p>`;
    return;
  }
  const settings = state.library.settings;
  // 平台隔离时，保护词只在该平台的数据里真实出现才置顶，避免把别的平台的词带进洞察。
  const protectedWords =
    state.platformFilter === "all"
      ? settings.protectedWords
      : settings.protectedWords.filter((word) => {
          const needle = word.toLowerCase();
          return conversations.some(
            (conversation) =>
              conversation.title.toLowerCase().includes(needle) ||
              conversation.messages.some(
                (message) =>
                  message.role === "user" && message.content.toLowerCase().includes(needle),
              ),
          );
        });
  const keywords = extractKeywords(conversations, {
    maxKeywords: 32,
    maxCharacters: 150_000,
    protectedWords,
    blockedWords: settings.blockedWords,
    includeAssistant: settings.onlyUserMessages === false,
    platform: "all",
  });
  const list = document.getElementById("insight-wordlist");
  if (list) {
    list.innerHTML = keywords
      .slice(0, 10)
      .map(
        (keyword) =>
          `<button type="button" class="insight-word" data-insight-word="${escapeHtml(
            keyword.word,
          )}">${escapeHtml(keyword.word)}<span>${Math.round(keyword.score)}</span></button>`,
      )
      .join("");
  }

  if (keywords.length === 0) {
    wordCloudChart?.dispose();
    wordCloudChart = null;
    wordElement.innerHTML = `<p class="muted">当前筛选下还没有足够的关键词。</p>`;
    return;
  }

  if (!wordCloudChart || wordCloudChart.isDisposed()) {
    wordElement.innerHTML = "";
    wordCloudChart = echarts.init(wordElement, undefined, { renderer: "canvas" });
    wordCloudChart.on("click", (params) => {
      const name = (params as { name?: string }).name;
      if (name) applyKeywordSearch(name);
    });
  }
  wordCloudChart.setOption(wordCloudOption(keywords, animate), { notMerge: false, lazyUpdate: true });
}

function scheduleInsightWordCloud(): void {
  if (!state.dataset || selectedConversation()) return;
  const key = insightFilterKey();
  if (key === lastInsightCloudKey) return;
  const loading = document.getElementById("insight-wordcloud-loading");
  loading?.classList.remove("hidden");
  if (insightCloudTimer) window.clearTimeout(insightCloudTimer);
  // 300ms 防抖，等用户停止连续点击筛选后再重算 TF-IDF。
  insightCloudTimer = window.setTimeout(() => {
    const target = document.getElementById("insight-wordcloud");
    if (!target || selectedConversation()) {
      loading?.classList.add("hidden");
      return;
    }
    const conversations = filteredConversations();
    updateInsightWordCloud(conversations, true);
    lastInsightCloudKey = key;
    loading?.classList.add("hidden");
  }, 300);
}

function isoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

function updateSearchChip(): void {
  const label = state.query.trim();
  searchChipBar.classList.toggle("hidden", !label);
  searchChipLabel.textContent = label;
}

function applyKeywordSearch(word: string): void {
  state.query = word;
  state.searchLimit = 100;
  state.selectedId = null;
  state.selectedMessageIndex = null;
  searchInput.value = word;
  searchClear.classList.remove("hidden");
  updateSearchChip();
  runSearch();
  renderAll();
  toast(`已按「${word}」筛选对话`);
}

function renderInsightDashboard(): void {
  const base = baseConversations();
  const stats = computeStats(base);
  detailPane.innerHTML = `
    <div class="insight-dashboard">
      <header class="insight-head">
        <div>
          <p class="eyebrow">INSIGHT · 全局洞察</p>
          <h2>你的 ${escapeHtml(
            state.platformFilter === "all" ? "AI" : platformLabel(state.platformFilter),
          )} 记忆地图</h2>
          <p class="muted">当前范围 ${escapeHtml(
            state.platformFilter === "all"
              ? "全部平台"
              : platformLabel(state.platformFilter),
          )} · ${escapeHtml(
            activeSource()?.fileName ?? "全部来源",
          )} · 选择左侧对话进入阅读模式</p>
        </div>
        <button type="button" class="button small secondary" data-action="open-stats">完整统计</button>
      </header>
      <div class="insight-cards">
        <div class="insight-card"><strong>${formatStatsNumber(stats.conversations)}</strong><span>有效对话</span></div>
        <div class="insight-card"><strong>${formatStatsNumber(stats.messages)}</strong><span>消息</span></div>
        <div class="insight-card"><strong>${formatStatsNumber(stats.activeDays)}</strong><span>活跃天</span></div>
        <div class="insight-card"><strong>${formatStatsNumber(stats.starred)}</strong><span>星标</span></div>
      </div>
      <section class="insight-section">
        <div class="insight-section-head"><h3>活跃度日历</h3><span class="muted">点击某天筛选列表</span></div>
        <div id="insight-heatmap" class="insight-chart heatmap-chart"></div>
      </section>
      <section class="insight-section">
        <div class="insight-section-head"><h3>高频关键词</h3><span class="muted">跟随左侧筛选 · TF-IDF · 点击单词直接搜索</span></div>
        <div class="wordcloud-wrap">
          <div id="insight-wordcloud-loading" class="chart-loading hidden">正在按当前筛选重算词云…</div>
          <div id="insight-wordcloud" class="insight-chart wordcloud-chart"></div>
        </div>
        <div id="insight-wordlist" class="insight-wordlist"></div>
      </section>
    </div>`;
  requestAnimationFrame(() => initInsightCharts());
}

function initInsightCharts(): void {
  disposeInsightCharts();
  const heatElement = document.getElementById("insight-heatmap");
  const wordElement = document.getElementById("insight-wordcloud");
  if (!heatElement || !wordElement || !state.dataset) return;

  const conversations = baseConversations();
  const stats = computeStats(conversations);
  const days = buildHeatmap(stats.days, new Date(), 365);
  const maxCount = Math.max(1, ...days.map((day) => day.count));
  const start = days[0]?.date ?? new Date();
  const end = days.at(-1)?.date ?? new Date();
  const dark = state.theme === "dark";
  const axisColor = dark ? "#7f90a8" : "#6f7688";
  const heatColors = dark
    ? ["#182238", "#263652", "#3a5480", "#6d8bc7", "#9db8ff"]
    : ["#e8edff", "#bdc9ff", "#788fff", "#3150d8"];

  const heat = echarts.init(heatElement, undefined, { renderer: "canvas" });
  heat.setOption({
    backgroundColor: "transparent",
    tooltip: {
      formatter: (params: { data?: [string, number] }) =>
        `${params.data?.[0] ?? ""}：${params.data?.[1] ?? 0} 条对话`,
    },
    visualMap: { show: false, min: 0, max: maxCount, inRange: { color: heatColors } },
    calendar: {
      top: 12,
      left: 26,
      right: 12,
      bottom: 4,
      range: [isoDate(start), isoDate(end)],
      cellSize: ["auto", 13],
      splitLine: { show: false },
      itemStyle: { color: "transparent" },
      dayLabel: { firstDay: 1, fontSize: 10, color: axisColor },
      monthLabel: { fontSize: 10, color: axisColor },
      yearLabel: { show: false },
    },
    series: [
      {
        type: "heatmap",
        coordinateSystem: "calendar",
        data: days.map((day) => [isoDate(day.date), day.count]),
        itemStyle: {
          borderRadius: 2,
          borderWidth: 1,
          borderColor: dark ? "rgba(0,0,0,.35)" : "rgba(255,255,255,.35)",
        },
      },
    ],
  });
  heat.on("click", (params) => {
    const value = (params as { data?: [string, number] }).data?.[0];
    if (value) applyDateRange(value, value, { message: `已筛选 ${value} 的对话` });
  });

  updateInsightWordCloud(
    filteredConversations(),
    false,
  );
  lastInsightCloudKey = insightFilterKey();
  insightCharts.push(heat);
  // Tauri 拖拽窗口 / 浏览器侧栏折叠都会改变容器尺寸，用 ResizeObserver 兜底。
  if (typeof ResizeObserver !== "undefined") {
    insightResizeObserver = new ResizeObserver(() => {
      for (const chart of insightCharts) chart.resize();
      wordCloudChart?.resize();
    });
    insightResizeObserver.observe(heatElement);
    insightResizeObserver.observe(wordElement);
  }
}


/* ------------------------------------------------------------------ */
/* 渲染：对话详情                                                       */
/* ------------------------------------------------------------------ */

function isImageAttachment(name: string): boolean {
  return /\.(?:png|jpe?g|gif|webp|bmp|svg|heic|heif)$/i.test(name);
}

function renderMessage(conversation: DeepSeekConversation, index: number, tokens: string[]): string {
  const message = conversation.messages[index];
  const content = message.content?.trim() ?? "";
  const thinking = message.thinking?.trim() ?? "";
  const thinkingMatched = tokens.some((token) => thinking.toLowerCase().includes(token));
  const sources = (message.sources ?? []).filter((source) => /^https?:\/\//i.test(source.url));
  const attachments = message.attachments ?? [];
  const imageAttachments = attachments.filter((attachment) => isImageAttachment(attachment.name));
  const roleClass = message.role === "user" ? "message-user" : message.role === "assistant" ? "message-assistant" : "message-other";

  return `
    <article class="message ${roleClass}" id="msg-${index}" data-message-index="${index}">
      <div class="message-head">
        <span class="role-label role-${message.role}">${roleLabel(message.role)}</span>
        ${message.createdAt ? `<time>${escapeHtml(formatDateTime(message.createdAt))}</time>` : ""}
      </div>
      ${
        thinking
          ? `<details class="thinking" ${thinkingMatched ? "open" : ""}>
              <summary>思考过程${thinkingMatched ? " · 命中" : ""}</summary>
              <div class="thinking-body">${renderMarkdown(thinking)}</div>
            </details>`
          : ""
      }
      <div class="message-body">${content ? renderMarkdown(content) : `<p class="muted">（无正文）</p>`}</div>
      ${
        sources.length
          ? `<div class="message-extra"><span class="extra-label">参考来源</span><ul class="source-list">${sources
              .map(
                (source) =>
                  `<li><a href="${escapeHtml(source.url)}">${escapeHtml(source.title || source.url)}</a></li>`,
              )
              .join("")}</ul></div>`
          : ""
      }
      ${
        attachments.length
          ? `<div class="message-extra attachment-box">
              <span class="extra-label">附件 · ${attachments.length} 个</span>
              <div class="attachment-list">${attachments
                .map((attachment) =>
                  isImageAttachment(attachment.name)
                    ? `<span class="attachment attachment-image">
                        <span class="attachment-icon" aria-hidden="true">${icon("image", "inline-icon")}</span>
                        <span class="attachment-info"><strong>${escapeHtml(attachment.name)}</strong><span>${
                          attachment.size ? `${(attachment.size / 1024).toFixed(1)} KB · ` : ""
                        }图片未随导出提供</span></span>
                      </span>`
                    : `<span class="attachment">${escapeHtml(attachment.name)}${
                        attachment.size ? ` · ${(attachment.size / 1024).toFixed(1)} KB` : ""
                      }</span>`,
                )
                .join("")}</div>
              ${
                imageAttachments.length > 0
                  ? `<p class="attachment-hint">DeepSeek 官方导出的 conversations.json 只保存图片的文件名和大小，不包含图片本体；本工具完全离线，因此无法还原这些图片。需要原图时，请到 DeepSeek 网页对话中单独保存。正文里以 Markdown / 外链形式出现的图片不受影响，会按原地址尝试加载。</p>`
                  : ""
              }
            </div>`
          : ""
      }
    </article>
  `;
}

function categoryOptions(conversation: DeepSeekConversation): string {
  const names = new Set<string>(categoryNames());
  names.add(categoryOf(conversation));
  return `${Array.from(names)
    .map(
      (category) =>
        `<option value="${escapeHtml(category)}" ${category === categoryOf(conversation) ? "selected" : ""}>${escapeHtml(
          category,
        )}</option>`,
    )
    .join("")}<option value="__new__">+ 新建分类…</option>`;
}

function outlineHtml(conversation: DeepSeekConversation): string {
  const items = buildOutline(conversation);
  if (items.length === 0) return "";
  return `<aside class="outline-pane" aria-label="对话大纲">
      <div class="outline-head">
        <span>文档大纲</span>
        <span class="outline-count">${items.length}</span>
      </div>
      <nav class="outline-list" aria-label="用户提问导航">
        ${items
          .map(
            (item, index) => `
            <button type="button" class="outline-item" data-outline-index="${item.messageIndex}" title="${escapeHtml(item.fullText)}">
              <span class="outline-index">${String(index + 1).padStart(3, "0")}</span>
              <span class="outline-label">${escapeHtml(item.label)}</span>
            </button>`,
          )
          .join("")}
      </nav>
    </aside>`;
}

let outlineObserver: IntersectionObserver | null = null;

function bindOutline(): void {
  const scroll = detailPane.querySelector<HTMLElement>(".detail-scroll");
  const pane = detailPane.querySelector<HTMLElement>(".outline-pane");
  if (!scroll || !pane) return;

  outlineObserver?.disconnect();
  const items = Array.from(pane.querySelectorAll<HTMLButtonElement>(".outline-item"));
  const targets = items
    .map((item) => document.getElementById(`msg-${item.dataset.outlineIndex}`))
    .filter((target): target is HTMLElement => Boolean(target));
  if (targets.length === 0) return;

  const setActive = (index: number) => {
    items.forEach((item, itemIndex) => item.classList.toggle("active", itemIndex === index));
  };

  // 视口内可见比例最高的消息作为当前章节；rootMargin 让“到达顶部附近”更早触发。
  outlineObserver = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
      if (visible.length === 0) return;
      const target = visible[0].target as HTMLElement;
      const index = targets.indexOf(target);
      if (index >= 0) setActive(index);
    },
    { root: scroll, threshold: [0, 0.25, 0.5, 0.75, 1], rootMargin: "-12% 0px -62% 0px" },
  );
  targets.forEach((target) => outlineObserver?.observe(target));
  setActive(0);
  items.forEach((item, index) => {
    item.addEventListener("click", () => {
      targets[index]?.scrollIntoView({ behavior: "smooth", block: "start" });
      setActive(index);
    });
  });
}

function updateBackToTop(): void {
  const button = detailPane.querySelector<HTMLButtonElement>("[data-back-to-top]");
  const scroll = detailPane.querySelector<HTMLElement>(".detail-scroll");
  if (!button || !scroll) return;
  button.classList.toggle("visible", scroll.scrollTop > 420);
}

function bindBackToTop(): void {
  const button = detailPane.querySelector<HTMLButtonElement>("[data-back-to-top]");
  const scroll = detailPane.querySelector<HTMLElement>(".detail-scroll");
  if (!button || !scroll) return;
  scroll.addEventListener("scroll", updateBackToTop, { passive: true });
  button.addEventListener("click", () => scroll.scrollTo({ top: 0, behavior: "smooth" }));
  updateBackToTop();
}

function bindReaderSticky(): void {
  const bar = detailPane.querySelector<HTMLElement>(".reader-sticky-bar");
  const scroll = detailPane.querySelector<HTMLElement>(".detail-scroll");
  if (!bar || !scroll) return;
  const update = () => {
    const visible = scroll.scrollTop > 112;
    bar.classList.toggle("is-visible", visible);
    bar.setAttribute("aria-hidden", String(!visible));
    const max = Math.max(1, scroll.scrollHeight - scroll.clientHeight);
    const percent = Math.max(0, Math.min(100, Math.round((scroll.scrollTop / max) * 100)));
    mobileReadProgress.textContent = `${percent}%`;
    mobileReadProgress.setAttribute("aria-label", `阅读进度 ${percent}%`);
  };
  scroll.addEventListener("scroll", update, { passive: true });
  update();
}

function renderDetail(): void {
  const conversation = selectedConversation();
  if (!conversation) {
    disposeInsightCharts();
    renderInsightDashboard();
    return;
  }

  disposeInsightCharts();
  const tokens = state.query.trim() ? (state.search?.tokens ?? parseSearchQuery(state.query)) : [];
  const messages = conversation.messages.map((_, index) => renderMessage(conversation, index, tokens)).join("");

  const outline = outlineHtml(conversation);
  const updated = conversation.updatedAt ?? conversation.createdAt;
  detailPane.innerHTML = `
    <div class="detail-shell ${outline ? "has-outline" : "no-outline"}">
      <div class="detail-scroll">
        <div class="reader-sticky-bar" aria-hidden="true">
          <span class="reader-sticky-title" title="${escapeHtml(conversation.title)}">${escapeHtml(conversation.title)}</span>
          <div class="reader-sticky-actions">
            <button type="button" class="reader-sticky-action" data-action="export-conversation" data-format="md">Markdown</button>
            <button type="button" class="reader-sticky-action" data-action="export-conversation" data-format="doc">Word</button>
          </div>
        </div>
        <header class="detail-banner">
          <div class="banner-copy">
            <p class="banner-kicker">DEEPSEEK · READING</p>
            <h2 title="${escapeHtml(conversation.title)}">${conversation.starred ? icon("star", "inline-icon star-filled") : ""}${escapeHtml(conversation.title)}</h2>
            <p class="banner-meta">
              <span>${conversation.messages.length.toLocaleString()} 条消息</span>
              <span>DeepSeek</span>
              ${updated ? `<span>更新于 ${escapeHtml(formatDateTime(updated))}</span>` : ""}
            </p>
          </div>
          <div class="banner-actions">
            <button type="button" class="banner-action" data-action="export-conversation" data-format="md">Markdown</button>
            <button type="button" class="banner-action" data-action="export-conversation" data-format="doc">Word</button>
          </div>
        </header>

        <div class="detail-toolbar">
          ${
            (conversation.mergedFrom ?? 1) > 1
              ? `<div class="detail-merge-notice" role="status">本对话在多个来源中存在，已自动合并保留最全版本${
                  conversation.mergedFrom ? `（合并 ${conversation.mergedFrom} 份）` : ""
                }</div>`
              : ""
          }
          <div class="detail-toolbar-row">
            <select id="category-select" class="select category-select" aria-label="修改分类">
              ${categoryOptions(conversation)}
            </select>
            <span class="detail-meta-inline">
              ${conversation.createdAt ? `创建 ${escapeHtml(formatDateTime(conversation.createdAt))}` : ""}
              ${conversation.updatedAt ? ` · 更新 ${escapeHtml(formatDateTime(conversation.updatedAt))}` : ""}
              · <span class="mono" title="${escapeHtml(conversation.sessionId)}">ID ${escapeHtml(conversation.sessionId.slice(0, 12))}</span>
            </span>
            <button type="button" class="link-button" id="copy-markdown">复制 Markdown</button>
          </div>
          <div class="detail-actions">
            <button type="button" class="button small secondary" data-action="toggle-star">
              ${icon("star", conversation.starred ? "inline-icon star-filled" : "inline-icon")}${conversation.starred ? "取消星标" : "星标"}
            </button>
            <button type="button" class="button small secondary" data-action="export-conversation" data-format="json">
              导出 JSON
            </button>
            <button type="button" class="button small danger" data-action="delete-conversation">删除</button>
          </div>
          <div class="tag-editor">
            <span class="extra-label">标签</span>
            ${(conversation.tags ?? [])
              .map(
                (tag) =>
                  `<span class="tag-chip">${escapeHtml(tag)}<button type="button" data-remove-tag="${escapeHtml(
                    tag,
                  )}" aria-label="移除标签">×</button></span>`,
              )
              .join("")}
            <input id="tag-input" type="text" maxlength="30" placeholder="输入标签后回车" aria-label="添加标签" />
          </div>
        </div>

        <div class="messages">${messages}</div>
      </div>
      ${outline}
    </div>
    <button type="button" class="back-to-top" data-back-to-top aria-label="回到顶部">↑ 回顶</button>
  `;

  hardenLinks(detailPane);
  hardenImages(detailPane, false);
  hardenCodeBlocks(detailPane);
  bindOutline();
  bindBackToTop();
  bindReaderSticky();
  highlightElement(detailPane, tokens);

  if (state.selectedMessageIndex != null) {
    const target = detailPane.querySelector<HTMLElement>(`#msg-${state.selectedMessageIndex}`);
    if (target) {
      requestAnimationFrame(() => {
        target.scrollIntoView({ block: "center" });
        target.classList.add("flash");
        window.setTimeout(() => target.classList.remove("flash"), 1600);
      });
    }
  }
}

/* ------------------------------------------------------------------ */
/* 搜索 / 选择                                                         */
/* ------------------------------------------------------------------ */

function runSearch(): void {
  if (!state.dataset || !state.index || !state.query.trim()) {
    state.search = null;
    return;
  }
  const source = activeSource();
  const sourceIds = source ? new Set(source.conversations.map((conversation) => conversation.sessionId)) : null;
  state.search = search(state.index, state.query, {
    categories: state.categoryFilter,
    roles: state.roleFilter === "all" ? undefined : new Set([state.roleFilter]),
    matchScope: state.matchScope,
    limit: state.searchLimit,
    offset: 0,
    conversationFilter: (conversation) => {
      const platform = conversationPlatform(conversation);
      if (!enabledPlatformSet().has(platform)) return false;
      if (state.platformFilter !== "all" && platform !== state.platformFilter) return false;
      return (
        (!sourceIds || sourceIds.has(conversation.sessionId)) &&
        matchesAdvancedFilters(conversation)
      );
    },
  });
}

function scheduleSearch(immediate = false): void {
  if (searchTimer) window.clearTimeout(searchTimer);
  const apply = () => {
    if (searchInput.value !== state.query) state.searchLimit = 100;
    state.query = searchInput.value;
    searchClear.classList.toggle("hidden", !state.query);
    updateSearchChip();
    runSearch();
    renderList();
  };
  if (immediate || !state.query.trim()) apply();
  else searchTimer = window.setTimeout(apply, 140);
}

function clearSearch(): void {
  searchInput.value = "";
  state.query = "";
  state.search = null;
  state.searchLimit = 100;
  searchClear.classList.add("hidden");
  updateSearchChip();
  renderList();
  searchInput.focus();
}

function selectConversation(sessionId: string, messageIndex: number | null = null): void {
  state.selectedId = sessionId;
  state.selectedMessageIndex = messageIndex;
  renderList();
  renderDetail();
  if (isMobileLayout()) applyMobileView("reader");
  if (messageIndex != null) {
    // 列表重绘会替换按钮，但详情滚动在 renderDetail 里完成。
    detailPane.focus?.();
  }
}

/* ------------------------------------------------------------------ */
/* 导出 / 数据清理                                                      */
/* ------------------------------------------------------------------ */

function exportSourceInfos(conversations: DeepSeekConversation[]) {
  const dataset = state.dataset;
  if (!dataset) return [];
  const ids = new Set(conversations.map((conversation) => conversation.sessionId));
  return dataset.sources
    .map((source) => ({
      id: source.id,
      fileName: source.fileName,
      importedAt: source.importedAt,
      sourceSize: source.sourceSize,
      skipped: source.skipped,
      conversationIds: source.conversations
        .filter((conversation) => ids.has(conversation.sessionId))
        .map((conversation) => conversation.sessionId),
    }))
    .filter((source) => source.conversationIds.length > 0);
}

function currentCategoryLabel(): string {
  const selected = [...state.categoryFilter];
  if (selected.length === 0) return "全部分类";
  if (selected.length === 1) return selected[0];
  return `已选 ${selected.length} 个分类`;
}

async function refreshExportOutputPath(): Promise<void> {
  const folder = await getOutputFolder();
  exportOutputPath.textContent = folder ?? "浏览器默认下载目录（网页版）";
}

function openExportDialog(): void {
  if (!state.dataset) return;
  const conversations = filteredConversations();
  exportNote.textContent = `当前范围：${currentCategoryLabel()} · ${conversations.length.toLocaleString()} 条对话`;
  exportDialog.showModal();
  void refreshExportOutputPath();
}

async function exportFullBackup(): Promise<void> {
  if (!state.dataset) {
    toast("还没有可备份的数据。", "error");
    return;
  }
  showOverlay("正在打包完整备份…", 0.1);
  try {
    const built = await buildFullBackupZip(state.dataset, state.library);
    updateOverlay("正在写入 output 文件夹…", 0.85);
    const saved = await saveBlobToOutput(built.fileName, built.blob);
    toast(
      saved.downloaded
        ? "备份已生成，浏览器正在下载。"
        : "备份成功！已保存至 output 文件夹。",
    );
  } catch (error) {
    console.error(error);
    toast(error instanceof Error ? error.message : "备份失败。", "error");
  } finally {
    hideOverlay();
  }
}

async function exportCategoryMarkdown(): Promise<void> {
  if (!state.dataset) return;
  const conversations = filteredConversations();
  if (conversations.length === 0) {
    toast("当前筛选没有可导出的对话。", "error");
    return;
  }
  const categoryName = currentCategoryLabel();
  showOverlay("正在整理 Markdown…", 0.1);
  try {
    const built = await buildCategoryMarkdownZip(conversations, categoryName);
    updateOverlay("正在写入 output 文件夹…", 0.85);
    const saved = await saveBlobToOutput(built.fileName, built.blob);
    toast(
      saved.downloaded
        ? "Markdown ZIP 已生成，浏览器正在下载。"
        : `已导出 ${conversations.length.toLocaleString()} 条对话至 output 文件夹。`,
    );
  } catch (error) {
    console.error(error);
    toast(error instanceof Error ? error.message : "导出失败。", "error");
  } finally {
    hideOverlay();
  }
}

async function openOutputFolder(): Promise<void> {
  const folder = await getOutputFolder();
  if (!folder) {
    toast("网页版没有固定输出目录，请使用浏览器下载。", "error");
    return;
  }
  try {
    await openLocalPath(folder);
  } catch (error) {
    toast(error instanceof Error ? error.message : "无法打开输出文件夹。", "error");
  }
}

async function handleRemoveSource(sourceId: string): Promise<void> {
  const dataset = state.dataset;
  if (!dataset) return;
  if (dataset.sources.length <= 1) {
    toast("至少保留一个来源。", "error");
    return;
  }
  const source = dataset.sources.find((item) => item.id === sourceId);
  if (!source) return;
  if (
    !window.confirm(
      `移除来源「${source.fileName}」？该文件里的 ${source.conversations.length.toLocaleString()} 条对话会从当前视图删除；分类调整会保留。`,
    )
  ) {
    return;
  }

  const next = removeSource(dataset, sourceId);
  if (state.sourceFilter === sourceId) state.sourceFilter = "all";
  installDataset(next);
  const cached = await persistDataset(next);
  if (!cached) toast("来源已移除，但本地缓存写入失败。", "error");
  else toast(`已移除「${source.fileName}」；剩余 ${next.sources.length} 个来源 / ${next.conversations.length} 条对话。`);
}


async function clearLocalState(): Promise<void> {
  await clearDataset();
  if (isTauriRuntime()) await writeNativeDataset(null);
  state.library = clearLibrary();
  state.dataset = null;
  state.index = null;
  state.search = null;
  state.query = "";
  state.selectedId = null;
  state.selectedMessageIndex = null;
  state.categoryFilter = new Set();
  state.timeFilter = "all";
  state.sourceFilter = "all";
  state.starOnly = false;
  state.tagFilter = "";
  state.batchMode = false;
  state.batchSelected.clear();
  searchInput.value = "";
  searchInput.disabled = true;
  exportButton.disabled = true;
  statsButton.disabled = true;
  renderAll();
  toast("本地数据已清除。");
}

/* ------------------------------------------------------------------ */
/* 整理操作 / 版本对比 / 统计                                            */
/* ------------------------------------------------------------------ */

function resetFilters(): void {
  state.categoryFilter.clear();
  state.timeFilter = "all";
  state.roleFilter = "all";
  state.starOnly = false;
  state.tagFilter = "";
  state.filterImage = false;
  state.filterSources = false;
  state.filterThinking = false;
  state.dateFrom = "";
  state.dateTo = "";
  state.matchScope = "all";
  state.searchLimit = 100;
  state.listLimit = 300;
  runSearch();
  renderSidebar();
  renderList();
}

function refreshAfterMetaChange(): void {
  if (state.query.trim()) runSearch();
  renderSidebar();
  renderList();
  renderDetail();
  applyMobileView();
}

function toggleStar(): void {
  const conversation = selectedConversation();
  if (!conversation) return;
  const next = !conversation.starred;
  updateConversationMeta(conversation.sessionId, { starred: next });
  refreshAfterMetaChange();
  toast(next ? "已收藏对话" : "已取消收藏");
}


function addTagToConversation(tag: string): void {
  const conversation = selectedConversation();
  if (!conversation) return;
  const name = tag.trim();
  if (!name) return;
  updateConversationMeta(conversation.sessionId, { tags: [...(conversation.tags ?? []), name] });
  refreshAfterMetaChange();
}

function removeTagFromConversation(tag: string): void {
  const conversation = selectedConversation();
  if (!conversation) return;
  updateConversationMeta(conversation.sessionId, {
    tags: (conversation.tags ?? []).filter((item) => item !== tag),
  });
  refreshAfterMetaChange();
}

function deleteConversations(ids: string[]): void {
  const dataset = state.dataset;
  if (!dataset || ids.length === 0) return;
  const removeIds = new Set(ids);
  for (const id of removeIds) {
    delete state.library.meta[id];
    delete state.library.preferredSources[id];
  }
  saveLibrary(state.library);
  const sources = dataset.sources
    .map((source) => ({
      ...source,
      conversations: source.conversations.filter((conversation) => !removeIds.has(conversation.sessionId)),
    }))
    .filter((source) => source.conversations.length > 0);
  if (sources.length === 0) {
    void clearLocalState();
    return;
  }
  const next = makeDataset(sources, { preferredSources: state.library.preferredSources });
  installDataset(next);
  void persistDataset(next);
  toast(`已删除 ${removeIds.size.toLocaleString()} 条对话。`);
}

function deleteCurrentConversation(): void {
  const conversation = selectedConversation();
  if (!conversation) return;
  if (!window.confirm(`删除对话「${conversation.title}」？这会从所有来源中移除，且不可撤销。`)) return;
  deleteConversations([conversation.sessionId]);
}

async function exportCurrentConversation(format: "md" | "json" | "doc"): Promise<void> {
  const conversation = selectedConversation();
  if (!conversation) return;
  const base = conversationFileBase(conversation);
  try {
    let blob: Blob;
    let fileName: string;
    if (format === "doc") {
      blob = buildWordDocument([conversation], { includeThinking: true, includeTimestamps: true });
      fileName = `${base}.doc`;
    } else if (format === "json") {
      blob = new Blob([JSON.stringify(conversation, null, 2)], { type: "application/json;charset=utf-8" });
      fileName = `${base}.json`;
    } else {
      blob = new Blob([formatAsMarkdown(conversation, conversation.category?.trim() || "未分类")], {
        type: "text/markdown;charset=utf-8",
      });
      fileName = `${base}.md`;
    }
    const saved = await saveBlobToOutput(fileName, blob);
    toast(
      saved.downloaded
        ? `已生成「${conversation.title}」的 ${format.toUpperCase()} 文件（浏览器下载）。`
        : `已导出「${conversation.title}」到 output 文件夹。`,
    );
  } catch (error) {
    toast(error instanceof Error ? error.message : "导出失败。", "error");
  }
}

function conversationDocument(conversation: DeepSeekConversation): string {
  const roleLabel = (role: MessageRole): string =>
    role === "user" ? "用户" : role === "assistant" ? "DeepSeek" : role === "system" ? "系统" : "其他";
  const messageHtml = conversation.messages
    .map((message) => {
      const sources = (message.sources ?? [])
        .map(
          (source) =>
            `<li><a href="${escapeHtml(source.url)}">${escapeHtml(source.title || source.url)}</a></li>`,
        )
        .join("");
      const attachments = (message.attachments ?? [])
        .map(
          (attachment) =>
            `<li>${escapeHtml(attachment.name)}${
              attachment.size ? `（${Math.round(attachment.size / 1024).toLocaleString()} KB）` : ""
            }</li>`,
        )
        .join("");
      const thinking = message.thinking
        ? `<details><summary>思考过程</summary>${renderMarkdown(message.thinking)}</details>`
        : "";
      return `<section class="message ${message.role}">
        <div class="message-meta">${roleLabel(message.role)}${
          message.createdAt ? ` · ${escapeHtml(formatDateTime(message.createdAt))}` : ""
        }</div>
        <div class="message-body">${message.content ? renderMarkdown(message.content) : ""}${thinking}</div>
        ${sources ? `<div class="message-extra"><strong>参考来源</strong><ul>${sources}</ul></div>` : ""}
        ${attachments ? `<div class="message-extra"><strong>附件</strong><ul>${attachments}</ul></div>` : ""}
      </section>`;
    })
    .join("\n");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" />
<title>${escapeHtml(conversation.title)}</title>
<style>
  body { font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; line-height: 1.7; color: #1d2330; max-width: 820px; margin: 32px auto; padding: 0 24px; }
  h1 { font-size: 24px; margin-bottom: 4px; }
  .doc-meta { color: #667085; font-size: 12px; margin-bottom: 24px; }
  .message { border-top: 1px solid #e4e7ec; padding: 16px 0; page-break-inside: avoid; }
  .message-meta { color: #667085; font-size: 12px; margin-bottom: 8px; }
  .message.user .message-body { background: #f3f6ff; border-radius: 10px; padding: 12px 16px; }
  .message-body pre { background: #f5f6f8; padding: 12px; overflow-x: auto; white-space: pre-wrap; }
  .message-body code { font-family: Consolas, monospace; }
  .message-body img { max-width: 100%; }
  .message-extra { font-size: 12px; color: #475467; }
  details { margin-top: 8px; color: #475467; }
  @media print { body { margin: 0; max-width: none; } a { color: inherit; text-decoration: none; } }
</style></head><body>
<h1>${escapeHtml(conversation.title || "未命名对话")}</h1>
<div class="doc-meta">${conversation.messages.length.toLocaleString()} 条消息${
    conversation.updatedAt ? ` · 更新于 ${escapeHtml(formatDateTime(conversation.updatedAt))}` : ""
  } · 由 AI 记忆中枢导出</div>
${messageHtml}
</body></html>`;
}

function conversationFileBase(conversation: DeepSeekConversation): string {
  return `${sanitizeFilename(conversation.title || "未命名对话")}_${sanitizeFilename(
    conversation.sessionId.slice(0, 8) || "session",
  )}`;
}



interface DuplicateVersion {
  source: WebSource;
  conversation: DeepSeekConversation;
}

function duplicateGroups(): Array<{ id: string; title: string; versions: DuplicateVersion[] }> {
  const dataset = state.dataset;
  if (!dataset) return [];
  const groups = new Map<string, DuplicateVersion[]>();
  for (const source of dataset.sources) {
    for (const conversation of source.conversations) {
      const versions = groups.get(conversation.sessionId) ?? [];
      versions.push({ source, conversation });
      groups.set(conversation.sessionId, versions);
    }
  }
  return Array.from(groups.entries())
    .filter(([, versions]) => versions.length > 1)
    .map(([id, versions]) => ({ id, title: versions[0].conversation.title, versions }))
    .sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
}

function versionDiff(
  base: DeepSeekConversation,
  candidate: DeepSeekConversation,
): { added: number; removed: number; preview: string } {
  const keyOf = (message: DeepSeekConversation["messages"][number]) =>
    `${message.role}\u0000${message.content}`;
  const baseKeys = new Set(base.messages.map(keyOf));
  const candidateKeys = new Set(candidate.messages.map(keyOf));
  const added = candidate.messages.filter((message) => !baseKeys.has(keyOf(message)));
  const removed = base.messages.filter((message) => !candidateKeys.has(keyOf(message)));
  return {
    added: added.length,
    removed: removed.length,
    preview: (added[0]?.content ?? "").replace(/\s+/g, " ").slice(0, 70),
  };
}

function renderVersions(): void {
  const groups = duplicateGroups();
  if (groups.length === 0) {
    versionsBody.innerHTML = `<div class="empty-list"><p>当前没有重复对话。</p></div>`;
    return;
  }
  versionsBody.innerHTML = groups
    .slice(0, 50)
    .map((group) => {
      const merged =
        state.dataset?.conversations.find((conversation) => conversation.sessionId === group.id) ??
        group.versions[0].conversation;
      return `<section class="version-group">
        <h4>${escapeHtml(group.title)}</h4>
        <div class="version-list">
          ${group.versions
            .map(({ source, conversation }) => {
              const preferred = state.library.preferredSources[group.id] === source.id;
              const diff = versionDiff(merged, conversation);
              return `<button type="button" class="version-item ${preferred ? "active" : ""}" data-preferred-source="${escapeHtml(
                source.id,
              )}" data-conv-id="${escapeHtml(group.id)}" title="${escapeHtml(
                diff.preview ? `新增内容：${diff.preview}` : "与当前合并版本内容一致",
              )}">
                <span class="version-file">${escapeHtml(source.fileName)}</span>
                <span class="version-meta">${conversation.messages.length.toLocaleString()} 条消息 · 更新 ${escapeHtml(
                  formatDateTime(conversation.updatedAt ?? conversation.createdAt),
                )} ${preferred ? "· 当前版本" : ""}</span>
                <span class="version-diff">${diff.added || diff.removed ? `较当前 +${diff.added} / -${diff.removed} 条` : "与当前内容一致"}${
                  diff.preview ? ` · ${escapeHtml(diff.preview)}` : ""
                }</span>
              </button>`;
            })
            .join("")}
        </div>
      </section>`;
    })
    .join("") + (groups.length > 50 ? `<p class="muted">只列出前 50 组；共 ${groups.length} 组重复对话。</p>` : "");
}

function openVersionsDialog(): void {
  renderVersions();
  versionsDialog.showModal();
}

function barList(buckets: Array<{ label: string; count: number }>, limit = 10): string {
  const shown = buckets.slice(0, limit);
  const max = Math.max(1, ...shown.map((bucket) => bucket.count));
  if (shown.length === 0) return `<p class="muted">暂无数据。</p>`;
  return `<div class="bar-list">${shown
    .map(
      (bucket) => `<div class="bar-row">
        <span class="bar-label" title="${escapeHtml(bucket.label)}">${escapeHtml(bucket.label)}</span>
        <span class="bar-track"><span class="bar-fill" style="width:${Math.max(3, (bucket.count / max) * 100)}%"></span></span>
        <span class="bar-value">${bucket.count.toLocaleString()}</span>
      </div>`,
    )
    .join("")}</div>`;
}

function keywordCloudHtml(conversations: DeepSeekConversation[]): string {
  const settings = state.library.settings;
  const keywords = extractKeywords(conversations, {
    maxKeywords: 36,
    maxCharacters: 150_000,
    protectedWords: settings.protectedWords,
    blockedWords: settings.blockedWords,
    includeAssistant: settings.onlyUserMessages === false,
  });
  if (keywords.length === 0) {
    return `<p class="muted">没有足够的关键词；试试切换范围或先导入更多数据。</p>`;
  }
  const normalKeywords = keywords.filter((keyword) => !keyword.pinned);
  const maxScore = Math.max(1, ...normalKeywords.map((keyword) => keyword.score));
  const minScore = Math.min(...normalKeywords.map((keyword) => keyword.score));
  const span = Math.max(1, maxScore - minScore);
  return `<div class="keyword-cloud">${keywords
    .map((keyword) => {
      const ratio = keyword.pinned ? 1 : (keyword.score - minScore) / span;
      const size = keyword.pinned ? 24 : 13 + Math.round(ratio * 15);
      const opacity = keyword.pinned ? 1 : 0.6 + ratio * 0.4;
      return `<button type="button" class="keyword ${keyword.pinned ? "pinned" : ""}" data-keyword="${escapeHtml(
        keyword.word,
      )}" title="${escapeHtml(
        `${keyword.pinned ? "保护词 · " : ""}${keyword.count} 次 · 用户 ${keyword.userCount} 次 · TF合计 ${keyword.tf?.toFixed(3) ?? "-"} · IDF ${keyword.idf?.toFixed(2) ?? "-"} · TF-IDF ${keyword.score.toFixed(2)} · 出现于 ${keyword.docCount ?? 0} 个对话`,
      )}" style="font-size:${size}px;opacity:${opacity.toFixed(2)}">${escapeHtml(
        keyword.word,
      )}<span>${Math.round(keyword.score)}</span></button>`;
    })
    .join("")}</div>`;
}

function applyDateRange(
  from: string,
  to: string,
  options: { closeStats?: boolean; message?: string } = {},
): void {
  let start = from;
  let end = to;
  if (start && end && start > end) [start, end] = [end, start];
  state.dateFrom = start;
  state.dateTo = end;
  // 日期是更精确的筛选，避免和“今天/近 7 天”叠加造成困惑
  state.timeFilter = "all";
  state.searchLimit = 100;
  runSearch();
  renderAll();
  if (statsDialog.open) renderStats();
  if (options.closeStats) statsDialog.close();
  if (options.message) toast(options.message);
}

function addProtectedWord(raw: string): boolean {
  const word = raw.trim().replace(/\s+/g, " ");
  if (!word) {
    toast("请输入要保护的关键词。", "error");
    return false;
  }
  const exists = state.library.settings.protectedWords.some(
    (item) => item.toLowerCase() === word.toLowerCase(),
  );
  if (exists) {
    toast(`「${word}」已经在保护词里了。`);
    return false;
  }
  state.library.settings.protectedWords.push(word);
  saveLibrary(state.library);
  renderStats();
  if (settingsDialog?.open) renderSettings();
  const input = document.getElementById("protected-word-input") as HTMLInputElement | null;
  input?.focus();
  return true;
}

function removeProtectedWord(word: string): void {
  state.library.settings.protectedWords = state.library.settings.protectedWords.filter(
    (item) => item !== word,
  );
  saveLibrary(state.library);
  renderStats();
  if (settingsDialog?.open) renderSettings();
}

function addBlockedWord(raw: string): boolean {
  const word = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!word) {
    toast("请输入要屏蔽的关键词。", "error");
    return false;
  }
  if (state.library.settings.blockedWords.some((item) => item.toLowerCase() === word)) {
    toast(`「${word}」已经在屏蔽词里了。`);
    return false;
  }
  state.library.settings.blockedWords.push(word);
  // 黑名单优先级高于白名单：同一个词不能既保护又屏蔽。
  state.library.settings.protectedWords = state.library.settings.protectedWords.filter(
    (item) => item.toLowerCase() !== word,
  );
  saveLibrary(state.library);
  renderStats();
  if (settingsDialog?.open) renderSettings();
  const input = document.getElementById("blocked-word-input") as HTMLInputElement | null;
  input?.focus();
  return true;
}

function removeBlockedWord(word: string): void {
  state.library.settings.blockedWords = state.library.settings.blockedWords.filter(
    (item) => item !== word,
  );
  saveLibrary(state.library);
  renderStats();
  if (settingsDialog?.open) renderSettings();
}

function setOnlyUserMessages(enabled: boolean): void {
  state.library.settings.onlyUserMessages = enabled;
  saveLibrary(state.library);
  renderStats();
}

function renderStats(): void {
  const dataset = state.dataset;
  if (!dataset) return;
  const enabledConversations = baseConversations();
  if (state.enabledPlatforms.length === 0) {
    statsBody.innerHTML = `<div class="empty-list"><p>请在设置中启用至少一个平台</p><button type="button" class="button small primary" data-action="open-settings">打开设置</button></div>`;
    return;
  }
  const stats = computeStats(enabledConversations);
  const heatmap = buildHeatmap(stats.days);
  const first = heatmap[0];
  const last = heatmap.at(-1);
  const keywordConversations =
    state.statsKeywordScope === "filtered" ? filteredConversations() : enabledConversations;
  const selectedFrom = state.dateFrom;
  const selectedTo = state.dateTo;
  const hasRange = Boolean(selectedFrom || selectedTo);
  statsBody.innerHTML = `
    <div class="stats-toolbar">
      <div class="stats-date-fields">
        <label>从 <input id="stats-date-from" type="date" value="${escapeHtml(
          selectedFrom,
        )}" ${first ? `min="${first.key}"` : ""} ${last ? `max="${last.key}"` : ""} /></label>
        <span>至</span>
        <label><input id="stats-date-to" type="date" value="${escapeHtml(selectedTo)}" ${
          first ? `min="${first.key}"` : ""
        } ${last ? `max="${last.key}"` : ""} /></label>
        <button type="button" class="button small" data-stats="apply-date">筛选列表</button>
        <button type="button" class="button small secondary" data-stats="clear-date">清除日期</button>
      </div>
      <p class="stats-hint">起止相同 = 单日；也可以直接点下面的热力格选中当天。${
        hasRange
          ? `当前筛选：<strong>${escapeHtml(selectedFrom || "最早")} → ${escapeHtml(
              selectedTo || "最新",
            )}</strong>`
          : ""
      }</p>
    </div>
    <div class="stat-cards">
      <div class="stat-card"><strong>${formatStatsNumber(stats.conversations)}</strong><span>对话</span></div>
      <div class="stat-card"><strong>${formatStatsNumber(stats.messages)}</strong><span>消息</span></div>
      <div class="stat-card"><strong>${formatStatsNumber(stats.characters)}</strong><span>正文字符</span></div>
      <div class="stat-card"><strong>${formatStatsNumber(stats.starred)}</strong><span>星标</span></div>
      <div class="stat-card"><strong>${formatStatsNumber(stats.withImages)}</strong><span>含图片附件</span></div>
      <div class="stat-card"><strong>${formatStatsNumber(stats.withThinking)}</strong><span>含思考过程</span></div>
      <div class="stat-card"><strong>${formatStatsNumber(stats.withSources)}</strong><span>含联网来源</span></div>
      <div class="stat-card"><strong>${formatStatsNumber(stats.activeDays)}</strong><span>活跃天数</span></div>
    </div>
    <p class="muted">统计范围：全部来源合并去重后的 ${stats.conversations.toLocaleString()} 条对话。</p>
    <section class="stats-section">
      <h4>活跃度日历 <span class="muted-inline">点击某天筛选列表</span></h4>
      <p class="muted">${first ? first.key : ""} 至 ${last ? last.key : ""} · 每个格子代表一天，颜色越深对话越多。</p>
      <div class="heatmap" role="group" aria-label="按天统计的对话活跃度热力图">
        ${heatmap
          .map((day) => {
            const inRange =
              Boolean(selectedFrom && selectedTo) &&
              day.key >= (selectedFrom || "") &&
              day.key <= (selectedTo || "");
            const selected =
              (selectedFrom && day.key === selectedFrom) ||
              (selectedTo && day.key === selectedTo) ||
              inRange;
            return `<button type="button" class="heat-cell level-${day.level} ${
              selected ? "selected" : ""
            }" title="${day.key} · ${day.count} 条对话" data-date="${day.key}" aria-label="${day.key}，${day.count} 条对话"></button>`;
          })
          .join("")}
      </div>
    </section>
    <section class="stats-section">
      <h4>高频关键词 <span class="muted-inline">${
        state.library.settings.onlyUserMessages ? "只统计你的提问" : "标题 + 用户 + DeepSeek 回答"
      }</span></h4>
      <label class="switch-row">
        <input id="only-user-messages" type="checkbox" ${
          state.library.settings.onlyUserMessages ? "checked" : ""
        } />
        <span class="switch-track" aria-hidden="true"></span>
        <span>只统计我的提问（推荐）</span>
      </label>
      <p class="stats-hint">开启后绝不扫描 DeepSeek 回答，能过滤掉约 90% 的命令行和代码文本。</p>
      <div class="protected-editor">
        <input
          id="protected-word-input"
          type="text"
          maxlength="60"
          placeholder="自定义保护词，如 openclaw"
          aria-label="自定义保护词"
        />
        <button type="button" class="button small" data-stats="add-protected">置顶</button>
      </div>
      ${
        state.library.settings.protectedWords.length
          ? `<div class="protected-words">${state.library.settings.protectedWords
              .map(
                (word) => `<span class="tag-chip">${escapeHtml(
                  word,
                )}<button type="button" class="tag-remove" data-stats="remove-protected" data-word="${escapeHtml(
                  word,
                )}" aria-label="移除保护词">×</button></span>`,
              )
              .join("")}</div>`
          : ""
      }
      <div class="protected-editor blocked-editor">
        <input
          id="blocked-word-input"
          type="text"
          maxlength="60"
          placeholder="强制屏蔽词，如 users、main、root（回车或逗号添加）"
          aria-label="强制屏蔽词"
        />
        <button type="button" class="button small secondary" data-stats="add-blocked">屏蔽</button>
      </div>
      ${
        state.library.settings.blockedWords.length
          ? `<div class="protected-words blocked-words">${state.library.settings.blockedWords
              .map(
                (word) => `<span class="tag-chip blocked-chip">${escapeHtml(
                  word,
                )}<button type="button" class="tag-remove" data-stats="remove-blocked" data-word="${escapeHtml(
                  word,
                )}" aria-label="移除屏蔽词">×</button></span>`,
              )
              .join("")}</div>`
          : ""
      }
      <div class="segmented">
        <button type="button" class="segment ${
          state.statsKeywordScope === "all" ? "active" : ""
        }" data-stats-scope="all">全部数据</button>
        <button type="button" class="segment ${
          state.statsKeywordScope === "filtered" ? "active" : ""
        }" data-stats-scope="filtered">当前筛选（${keywordConversations.length.toLocaleString()} 条）</button>
      </div>
      ${keywordCloudHtml(keywordConversations)}
      <p class="muted">segmentit 纯 JS 分词 + 词性过滤（名词/动名词/专名/英文）；每篇对话的 TF 按总词数归一化、单词封顶 3 次，IDF 使用 +1 平滑，分数放大 100 倍并按 TF-IDF 排序。保护词始终置顶，屏蔽词优先级最高。</p>
    </section>
    <div class="stats-grid">
      <section class="stats-section"><h4>分类分布</h4>${barList(stats.categories, 12)}</section>
      <section class="stats-section"><h4>每月对话</h4>${barList(stats.months, 12)}</section>
    </div>
    ${
      stats.tags.length
        ? `<section class="stats-section"><h4>标签</h4><div class="tag-cloud">${stats.tags
            .slice(0, 30)
            .map((tag) => `<span class="tag-chip">#${escapeHtml(tag.label)} · ${tag.count}</span>`)
            .join("")}</div></section>`
        : ""
    }
  `;
}

function openStatsDialog(): void {
  renderStats();
  statsDialog.showModal();
}

const BATCH_FORMAT_LABELS: Record<BatchExportFormat, string> = {
  zip: "Markdown ZIP",
  doc: "Word",
};

function selectedBatchConversations(): DeepSeekConversation[] {
  const dataset = state.dataset;
  if (!dataset) return [];
  return dataset.conversations.filter((conversation) => state.batchSelected.has(conversation.sessionId));
}

function syncBatchExportDialog(): void {
  for (const card of batchExportDialog.querySelectorAll<HTMLElement>("[data-batch-format]")) {
    const active = card.dataset.batchFormat === state.batchExportFormat;
    card.classList.toggle("selected", active);
    card.setAttribute("aria-checked", String(active));
  }
  const thinking = batchExportDialog.querySelector<HTMLInputElement>("#batch-include-thinking");
  const timestamps = batchExportDialog.querySelector<HTMLInputElement>("#batch-include-timestamps");
  if (thinking) thinking.checked = state.batchIncludeThinking;
  if (timestamps) timestamps.checked = state.batchIncludeTimestamps;
  batchExportSummary.textContent = `已选择 ${state.batchSelected.size.toLocaleString()} 个对话 · 将导出为 ${
    BATCH_FORMAT_LABELS[state.batchExportFormat]
  }`;
}

function resetBatchExportDialog(): void {
  state.batchExportFormat = "zip";
  state.batchIncludeThinking = true;
  state.batchIncludeTimestamps = true;
  syncBatchExportDialog();
}

function openBatchExportDialog(): void {
  if (selectedBatchConversations().length === 0) {
    toast("请先勾选要导出的对话。", "error");
    return;
  }
  resetBatchExportDialog();
  batchExportDialog.showModal();
}

function closeBatchExportDialog(): void {
  if (batchExportDialog.open) batchExportDialog.close();
  resetBatchExportDialog();
}

async function runBatchExport(): Promise<void> {
  const selected = selectedBatchConversations();
  if (selected.length === 0) {
    toast("请先勾选要导出的对话。", "error");
    return;
  }
  const format = state.batchExportFormat;
  const options = {
    includeThinking: state.batchIncludeThinking,
    includeTimestamps: state.batchIncludeTimestamps,
  };
  // 关闭弹窗并重置格式/选项，避免下一次打开残留上一次的选择。
  closeBatchExportDialog();

  showOverlay(`正在生成 ${BATCH_FORMAT_LABELS[format]}…`, 0.02);
  try {
    if (format === "zip") {
      const zip = await buildZip(selected, (ratio, text) => updateOverlay(text, ratio), {
        sources: exportSourceInfos(selected),
        includeThinking: options.includeThinking,
        includeTimestamps: options.includeTimestamps,
      });
      updateOverlay("正在写入 output 文件夹…", 0.9);
      const saved = await saveBlobToOutput(zip.filename, zip.blob);
      toast(
        saved.downloaded
          ? `已导出 ${selected.length.toLocaleString()} 条对话（浏览器下载）。`
          : `已导出 ${selected.length.toLocaleString()} 条对话至 output 文件夹。`,
      );
    } else {
      const blob = buildWordDocument(selected, options);
      const saved = await saveBlobToOutput(`批量导出_${exportStamp()}.doc`, blob);
      toast(
        saved.downloaded
          ? `已导出 Word 文档（浏览器下载）。`
          : `已导出 Word 文档至 output 文件夹。`,
      );
    }
  } catch (error) {
    console.error(error);
    toast(error instanceof Error ? error.message : "导出失败。", "error");
  } finally {
    hideOverlay();
  }
}

function batchApplyCategory(category: string): void {
  if (!category) {
    toast("请选择要应用到的分类。", "error");
    return;
  }
  const ids = Array.from(state.batchSelected);
  for (const id of ids) updateConversationMeta(id, { category, categories: [category] });
  state.batchSelected.clear();
  refreshAfterMetaChange();
  toast(`已把 ${ids.length.toLocaleString()} 条对话改为 ${category}`);
}


function batchDelete(): void {
  const ids = Array.from(state.batchSelected);
  if (ids.length === 0) return;
  if (!window.confirm(`删除选中的 ${ids.length.toLocaleString()} 条对话？这会从所有来源中移除，且不可撤销。`)) return;
  deleteConversations(ids);
  state.batchSelected.clear();
}

/* ------------------------------------------------------------------ */
/* 事件绑定                                                             */
/* ------------------------------------------------------------------ */



/* ------------------------------------------------------------------ */
/* 手机同步：前端持有选中数据，Rust 压缩并通过局域网二维码分享          */
/* ------------------------------------------------------------------ */

function lanSyncConversations(): DeepSeekConversation[] {
  const dataset = state.dataset;
  if (!dataset) return [];
  if (state.batchSelected.size > 0) {
    return dataset.conversations.filter((conversation) =>
      state.batchSelected.has(conversation.sessionId),
    );
  }
  const selected = selectedConversation();
  if (selected) return [selected];
  return [];
}

function setLanSyncStatus(message: string, tone: "info" | "success" | "error" = "info"): void {
  lanSyncStatusElement.textContent = message;
  lanSyncStatusElement.classList.toggle("is-success", tone === "success");
  lanSyncStatusElement.classList.toggle("is-error", tone === "error");
}

async function stopLanSyncSession(): Promise<void> {
  const session = lanSyncSession;
  lanSyncSession = null;
  if (session) await session.stop();
}

async function openLanSyncDialog(): Promise<void> {
  if (lanSyncStarting) return;
  if (!isTauriRuntime()) {
    toast("手机同步仅在桌面客户端中可用", "error");
    return;
  }
  const conversations = lanSyncConversations();
  if (!conversations.length) {
    toast("请先选择一条对话；需要多条时打开“批量整理”多选", "error");
    return;
  }

  lanSyncStarting = true;
  lanSyncQr.removeAttribute("src");
  lanSyncSummary.textContent = "";
  setLanSyncStatus("正在启动局域网服务…");
  if (!lanSyncDialog.open) lanSyncDialog.showModal();

  try {
    const session = await startLanSync(conversations, (status) => {
      if (status.phase === "connected") {
        setLanSyncStatus(`手机已连接${status.client ? `（${status.client}）` : ""}，正在传输…`);
      } else if (status.phase === "sent") {
        setLanSyncStatus(`传输成功！已发送 ${formatSyncBytes(status.bytes ?? 0)} 压缩数据`, "success");
      } else if (status.phase === "error") {
        setLanSyncStatus(status.message ?? "传输失败，请重试", "error");
      }
    });
    if (!lanSyncDialog.open) {
      await session.stop();
      return;
    }
    lanSyncSession = session;
    const dataUrl = await QRCode.toDataURL(session.info.url, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#111827", light: "#ffffff" },
    });
    lanSyncQr.src = dataUrl;
    lanSyncSummary.textContent = `将同步 ${conversations.length.toLocaleString()} 条对话 · 原始 ${formatSyncBytes(session.info.bytes)} · 压缩后 ${formatSyncBytes(session.info.compressedBytes)}`;
    setLanSyncStatus("等待手机扫码…");
  } catch (error) {
    setLanSyncStatus(error instanceof Error ? error.message : String(error), "error");
    toast("局域网同步启动失败，请检查端口占用和防火墙", "error");
    if (lanSyncDialog.open) lanSyncDialog.close();
  } finally {
    lanSyncStarting = false;
  }
}

async function closeLanSyncDialog(): Promise<void> {
  await stopLanSyncSession();
  if (lanSyncDialog.open) lanSyncDialog.close();
}

/* ------------------------------------------------------------------ */
/* 手机端：扫码同步 / 抽屉导航 / 全屏阅读                               */
/* ------------------------------------------------------------------ */

function isMobileLayout(): boolean {
  return window.matchMedia("(max-width: 768px)").matches;
}

function applyMobileFont(): void {
  const valid = ["sm", "md", "lg"].includes(mobileFontSize) ? mobileFontSize : "md";
  mobileFontSize = valid as "sm" | "md" | "lg";
  document.documentElement.dataset.mobileFont = mobileFontSize;
  if (mobileFontSizeButton) {
    mobileFontSizeButton.textContent = mobileFontSize === "sm" ? "A-" : mobileFontSize === "lg" ? "A+" : "Aa";
    mobileFontSizeButton.setAttribute("aria-label", `当前字号：${mobileFontSize === "sm" ? "小" : mobileFontSize === "lg" ? "大" : "中"}，点击切换`);
  }
}

function syncMobilePills(): void {
  if (!mobilePills) return;
  mobilePills.innerHTML = platformPillsHtml();
  mobilePills.classList.toggle("hidden", mobileView === "reader");
}

function syncMobileChrome(view: MobileView): void {
  const mobile = isMobileLayout();
  document.body.classList.toggle("mobile-layout", mobile);
  document.body.classList.toggle("mobile-reader-active", mobile && view === "reader");
  document.body.classList.toggle("mobile-list-active", mobile && view === "list");
  document.body.classList.toggle("mobile-settings-open", mobile && settingsDialog.open);
  mobileReaderBar.classList.toggle("hidden", !(mobile && view === "reader"));
  mobileBottomNav.classList.toggle("hidden", !(mobile && view !== "reader"));
  mobileSyncFab.classList.toggle("hidden", !(mobile && view === "home"));
  if (mobile && view === "reader") {
    const conversation = selectedConversation();
    mobileReaderTitle.textContent = conversation?.title || "阅读";
    const starred = Boolean(conversation?.starred);
    mobileReaderStar.classList.toggle("starred", starred);
    mobileReaderStar.setAttribute("aria-label", starred ? "取消收藏" : "收藏对话");
    mobileReaderStar.setAttribute("title", starred ? "取消收藏" : "收藏对话");
  } else {
    mobileReaderMenu.classList.add("hidden");
  }
  const settingsActive = mobileTab === "settings" && settingsDialog.open;
  for (const button of mobileBottomNav.querySelectorAll<HTMLElement>("[data-mobile-tab]")) {
    const tab = button.dataset.mobileTab;
    button.classList.toggle(
      "active",
      !settingsActive &&
        (tab === "insight" ? view === "home" : tab === "bookshelf" ? view === "list" || view === "reader" : false),
    );
    if (tab === "settings") button.classList.toggle("active", settingsActive);
  }
  syncMobilePills();
}

function applyMobileView(view: MobileView = mobileView): void {
  mobileView = view;
  if (!isMobileLayout()) {
    main.removeAttribute("data-mobile-view");
    main.classList.remove("mobile-drawer-open");
    document.body.classList.remove("mobile-drawer-open");
    mobileMenuButton.classList.add("hidden");
    mobileBackButton.classList.add("hidden");
    mobileDrawerOverlay.classList.add("hidden");
    mobileBottomNav.classList.add("hidden");
    mobileSyncFab.classList.add("hidden");
    mobileReaderBar.classList.add("hidden");
    mobileReaderMenu.classList.add("hidden");
    document.body.classList.remove("mobile-layout", "mobile-reader-active", "mobile-list-active", "mobile-settings-open");
    return;
  }
  mobileDrawerOpen = false;
  if (view !== "reader") mobileReadProgress.textContent = "0%";
  mobileTab = view === "home" ? "insight" : "bookshelf";
  main.dataset.mobileView = view;
  main.classList.remove("mobile-drawer-open");
  document.body.classList.remove("mobile-drawer-open");
  mobileMenuButton.classList.add("hidden");
  mobileBackButton.classList.add("hidden");
  mobileDrawerOverlay.classList.add("hidden");
  applyMobileFont();
  syncMobileChrome(view);
}

function switchMobileTab(tab: "insight" | "bookshelf" | "settings"): void {
  if (!isMobileLayout()) return;
  mobileTab = tab;
  if (tab === "settings") {
    openSettingsDialog();
    syncMobileChrome(mobileView);
    return;
  }
  if (tab === "insight") {
    state.selectedId = null;
    state.selectedMessageIndex = null;
    renderList();
    renderDetail();
    applyMobileView("home");
    return;
  }
  if (state.query.trim()) {
    state.query = "";
    state.search = null;
    state.searchLimit = 100;
    searchInput.value = "";
    searchClear.classList.add("hidden");
    updateSearchChip();
    renderList();
  }
  applyMobileView("list");
  if (state.selectedId) {
    state.selectedId = null;
    state.selectedMessageIndex = null;
    renderDetail();
  }
}

function renderMobileToc(): void {
  const conversation = selectedConversation();
  mobileTocList.innerHTML = "";
  if (!conversation) {
    mobileTocCount.textContent = "";
    mobileTocList.innerHTML = '<p class="mobile-toc-empty">当前没有可定位的对话。</p>';
    return;
  }
  const entries = conversation.messages
    .map((message, index) => ({ message, index }))
    .filter((entry) => entry.message.role === "user" && entry.message.content.trim());
  mobileTocCount.textContent = `${entries.length} 个提问`;
  if (entries.length === 0) {
    mobileTocList.innerHTML = '<p class="mobile-toc-empty">这条对话没有用户提问，无法生成目录。</p>';
    return;
  }
  mobileTocList.innerHTML = entries
    .map(
      (entry, order) =>
        `<button type="button" class="mobile-toc-item" data-mobile-toc-index="${entry.index}"><span class="toc-index">${String(order + 1).padStart(2, "0")}</span><span class="toc-text">${escapeHtml(
          truncate(entry.message.content.replace(/\s+/g, " ").trim(), 90),
        )}</span></button>`,
    )
    .join("");
}

function openMobileToc(): void {
  renderMobileToc();
  mobileReaderMenu.classList.add("hidden");
  if (!mobileTocDialog.open) mobileTocDialog.showModal();
}

function closeMobileToc(): void {
  if (mobileTocDialog.open) mobileTocDialog.close();
}

function jumpToMessage(index: number): void {
  const scroll = detailPane.querySelector<HTMLElement>(".detail-scroll");
  const target = detailPane.querySelector<HTMLElement>(`#msg-${index}`);
  if (!scroll || !target) return;
  const top =
    target.getBoundingClientRect().top -
    scroll.getBoundingClientRect().top +
    scroll.scrollTop -
    58;
  scroll.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
}

function showMobileScanError(message: string): void {
  mobileScanErrorText.textContent = message;
  if (!mobileScanError.open) mobileScanError.showModal();
}

function cycleMobileFont(): void {
  mobileFontSize = mobileFontSize === "sm" ? "md" : mobileFontSize === "md" ? "lg" : "sm";
  localStorage.setItem("ai-memory-mobile-font", mobileFontSize);
  applyMobileFont();
}

function openMobileDrawer(): void {
  if (!isMobileLayout()) return;
  mobileDrawerOpen = true;
  main.classList.add("mobile-drawer-open");
  document.body.classList.add("mobile-drawer-open");
  mobileDrawerOverlay.classList.remove("hidden");
}

function closeMobileDrawer(): void {
  mobileDrawerOpen = false;
  main.classList.remove("mobile-drawer-open");
  document.body.classList.remove("mobile-drawer-open");
  mobileDrawerOverlay.classList.add("hidden");
}

function enterMobileList(): void {
  if (!isMobileLayout()) return;
  mobileDrawerOpen = false;
  applyMobileView("list");
}

function mobileBack(): void {
  if (mobileDrawerOpen) {
    closeMobileDrawer();
    return;
  }
  if (!isMobileLayout()) return;
  if (mobileView === "reader") {
    applyMobileView("list");
    return;
  }
  // 列表 → 首页洞察
  state.selectedId = null;
  state.selectedMessageIndex = null;
  renderList();
  renderDetail();
  applyMobileView("home");
}

async function loadStoredMobileDataset(): Promise<boolean> {
  const text = await readStoredSync();
  if (!text) return false;
  updateOverlay("正在解析手机本地数据…", 0.35);
  const raw = await parseJsonOffMainThread(text);
  updateOverlay("正在整理对话与索引…", 0.75);
  const source = importDatasetValue(raw, "data.json", text.length);
  await whenIdle(() => {
    installDataset(makeDataset([source]));
  });
  void persistDataset(state.dataset);
  applyMobileView("home");
  toast(`已加载手机本地数据：${state.dataset?.conversations.length.toLocaleString() ?? 0} 条对话。`);
  return true;
}

async function handleMobileScan(): Promise<void> {
  if (mobileSyncBusy) return;
  if (!isMobileRuntime()) {
    toast("扫码同步仅在 Android 客户端中可用。", "error");
    return;
  }
  mobileSyncBusy = true;
  try {
    showOverlay("正在打开相机…", 0.05);
    const url = await scanSyncUrl();
    const text = await downloadSyncPayload(url, (message, ratio) => updateOverlay(message, ratio));
    updateOverlay("正在解析同步数据…", 0.94);
    const raw = await parseJsonOffMainThread(text);
    const source = importDatasetValue(raw, "手机同步.json", text.length);
    const sources = [...(state.dataset?.sources ?? []), source];
    const next = makeDataset(sources);
    await whenIdle(() => {
      applyLibraryToDataset(next);
      installDataset(next);
    });
    await persistDataset(next);
    toast(`同步完成：${next.conversations.length.toLocaleString()} 条对话。`);
    applyMobileView("home");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    toast(`扫码同步失败：${message}`, "error");
    showMobileScanError(message);
  } finally {
    mobileSyncBusy = false;
    hideOverlay();
    renderAll();
  }
}


/* ------------------------------------------------------------------ */
/* 设置面板                                                            */
/* ------------------------------------------------------------------ */

const SETTINGS_COPY: Record<SettingsSection, { title: string; subtitle: string }> = {
  security: { title: "数据安全", subtitle: "本地存储位置、自动备份与恢复" },
  preferences: { title: "偏好与平台", subtitle: "主题、词云词表与平台启用管理" },
};

function currentStoragePath(): string {
  if (state.storagePath) return state.storagePath;
  if (isMobileRuntime()) return "Android 应用沙盒 · AppData/data.json";
  return isTauriRuntime()
    ? "%LOCALAPPDATA%\\com.deepseek.organizer\\EBWebView"
    : "浏览器 IndexedDB · deepseek-organizer-web";
}

function settingsWordChips(kind: "protected" | "blocked"): string {
  const words = kind === "protected"
    ? state.library.settings.protectedWords
    : state.library.settings.blockedWords;
  if (words.length === 0) return `<p class="muted settings-empty-note">暂未添加。</p>`;
  return `<div class="settings-word-chips">${words
    .map(
      (word) => `<span class="settings-word-chip ${kind === "blocked" ? "blocked" : ""}">${escapeHtml(
        word,
      )}<button type="button" data-settings-remove-word="${kind}" data-word="${escapeHtml(
        word,
      )}" aria-label="移除 ${escapeHtml(word)}">×</button></span>`,
    )
    .join("")}</div>`;
}

function platformSettingsGridHtml(): string {
  return `<div class="settings-platform-grid">${allPlatforms()
    .map((platform) => {
      const meta = PLATFORM_META.find((item) => item.id === platform);
      const enabled = state.enabledPlatforms.includes(platform);
      return `<label class="settings-platform ${enabled ? "enabled" : ""}" style="--platform-color:${
        meta?.color ?? "#4d6bfe"
      }">
        <img src="${PLATFORM_ICONS[platform]}" alt="" />
        <span><strong>${escapeHtml(meta?.label ?? platform)}</strong><small>${
          enabled ? "已启用" : "未启用"
        }</small></span>
        <input type="checkbox" data-enable-platform="${platform}" ${enabled ? "checked" : ""} />
      </label>`;
    })
    .join("")}</div>`;
}

function themeChoiceHtml(): string {
  const choices: Array<{ id: ThemePreference; label: string }> = [
    { id: "light", label: "亮色" },
    { id: "dark", label: "暗色" },
    { id: "system", label: "跟随系统" },
  ];
  return `<div class="settings-segmented" role="group" aria-label="主题">${choices
    .map(
      (choice) => `<button type="button" class="${
        state.themePreference === choice.id ? "active" : ""
      }" data-theme-choice="${choice.id}">${choice.label}</button>`,
    )
    .join("")}</div>`;
}

function settingsSecurityHtml(): string {
  return `
    <section class="settings-section">
      <h3>本地存储</h3>
      <div class="settings-copy-row"><code id="storage-path-label">${escapeHtml(currentStoragePath())}</code><span class="settings-inline-actions">${
        isMobileRuntime()
          ? ""
          : `<button type="button" class="button small secondary" data-settings-action="open-path">在文件夹中打开</button><button type="button" class="button small secondary" data-settings-action="change-path">更换路径</button>`
      }</span></div>
      <p class="settings-note">${
        isMobileRuntime()
          ? "数据 100% 存储于手机本地应用沙盒，不经过云端；同步文件为 data.json，备份为 ZIP 文件。"
          : "数据 100% 存储于您的本地电脑中，绝不上传云端。桌面端主数据保存为 data.json，备份为 ZIP 文件。"
      }</p>
      <div class="settings-divider"></div>
      <label class="settings-switch-row"><span><strong>每日自动备份</strong><small>启动时每天生成一次备份，自动保留最近 7 份</small></span><input id="settings-auto-backup" type="checkbox" ${
        state.autoBackup ? "checked" : ""
      } /><span class="settings-switch"></span></label>
      <div class="settings-copy-row"><code id="auto-backup-folder" style="font-size:12px">${escapeHtml(
        isMobileRuntime() ? "应用专属备份目录 · auto-backups" : state.autoBackupFolder || "尚未选择自动备份文件夹",
      )}</code>${
        isMobileRuntime()
          ? ""
          : `<button type="button" class="button small secondary" data-settings-action="choose-backup-folder">选择文件夹</button>`
      }</div>
      <div class="settings-inline">
        <button type="button" class="button secondary" data-settings-action="backup-now">立即导出备份</button>
        <button type="button" class="button secondary" data-settings-action="restore-backup">从备份恢复</button>
        <button type="button" class="button secondary" data-settings-action="copy-diagnostics">复制诊断信息</button>
        <span class="muted settings-inline-note">${
        isMobileRuntime() ? "备份写入应用专属 auto-backups 目录；恢复会替换当前资料库。" : "备份写入 output 文件夹；恢复会替换当前资料库。"
      }</span>
      </div>
    </section>`;
}

function settingsPreferencesHtml(): string {
  return `
    <section class="settings-section">
      <h3>外观</h3>
      ${themeChoiceHtml()}
      <div class="settings-divider"></div>
      <h3>词云词表</h3>
      <label class="settings-switch-row"><span><strong>只统计我的提问</strong><small>不扫描 DeepSeek 回复，词云更贴近你的关注点</small></span><input id="settings-only-user" type="checkbox" ${
        state.library.settings.onlyUserMessages ? "checked" : ""
      } /><span class="settings-switch"></span></label>
      <div class="settings-word-block">
        <div class="settings-label">自定义保护词</div>
        ${settingsWordChips("protected")}
        <div class="settings-inline"><input id="settings-protected-input" class="settings-input" type="text" placeholder="例如 openclaw，回车添加" /><button type="button" class="button small secondary" data-settings-action="add-protected">添加</button></div>
      </div>
      <div class="settings-word-block">
        <div class="settings-label">强制屏蔽词</div>
        ${settingsWordChips("blocked")}
        <div class="settings-inline"><input id="settings-blocked-input" class="settings-input" type="text" placeholder="例如 users、root，回车添加" /><button type="button" class="button small secondary" data-settings-action="add-blocked">添加</button></div>
      </div>
      <div class="settings-divider"></div>
      <div class="settings-label-row"><h3>平台管理</h3><span class="muted">默认只启用 DeepSeek</span></div>
      ${platformSettingsGridHtml()}
      <p class="settings-note">未启用的平台不会出现在列表、搜索结果、统计与词云中。若全部关闭，主界面会提示前往设置启用平台。</p>
    </section>`;
}

function renderSettings(): void {
  const mobile = isMobileLayout();
  const copy = SETTINGS_COPY[state.settingsSection] ?? SETTINGS_COPY.preferences;
  const nav = settingsDialog.querySelector<HTMLElement>(".settings-nav");
  nav?.classList.toggle("hidden", mobile);
  if (mobile) {
    // 手机端只保留两页内容，不再用顶部横向导航；设置是一张可滚动的单页。
    settingsTitle.textContent = "设置";
    settingsSubtitle.textContent = "数据安全 · 偏好与平台";
    settingsBody.innerHTML = `
      <h2 class="settings-mobile-group">数据安全</h2>
      ${settingsSecurityHtml()}
      <h2 class="settings-mobile-group">偏好与平台</h2>
      ${settingsPreferencesHtml()}`;
    return;
  }
  settingsTitle.textContent = copy.title;
  settingsSubtitle.textContent = copy.subtitle;
  for (const button of settingsDialog.querySelectorAll<HTMLElement>("[data-settings-section]")) {
    button.classList.toggle("active", button.dataset.settingsSection === state.settingsSection);
  }
  settingsBody.innerHTML =
    state.settingsSection === "security" ? settingsSecurityHtml() : settingsPreferencesHtml();
}

function openSettingsDialog(section: SettingsSection = state.settingsSection): void {
  state.settingsSection = section;
  renderSettings();
  settingsDialog.showModal();
  if (isMobileLayout()) {
    mobileTab = "settings";
    syncMobileChrome(mobileView);
  }
}

function setPlatformEnabled(platform: ChatPlatform, enabled: boolean): void {
  const next = new Set(state.enabledPlatforms);
  if (enabled) next.add(platform);
  else next.delete(platform);
  state.enabledPlatforms = allPlatforms().filter((item) => next.has(item));
  if (state.platformFilter !== "all" && !state.enabledPlatforms.includes(state.platformFilter)) {
    state.platformFilter = "all";
  }
  if (state.pendingPlatform && !state.enabledPlatforms.includes(state.pendingPlatform)) {
    state.pendingPlatform = null;
  }
  state.selectedId = null;
  state.selectedMessageIndex = null;
  state.batchSelected.clear();
  persistAppSettings();
  runSearch();
  renderAll();
  renderSettings();
}

function selectPlatform(platform: ChatPlatform | "all"): void {
  if (platform !== "all" && !state.enabledPlatforms.includes(platform)) return;
  if (state.platformFilter === platform) return;
  state.platformFilter = platform;
  state.sourceFilter = "all";
  state.categoryFilter.clear();
  state.timeFilter = "all";
  state.roleFilter = "all";
  state.tagFilter = "";
  state.starOnly = false;
  state.batchMode = false;
  state.batchSelected.clear();
  state.selectedId = null;
  state.selectedMessageIndex = null;
  runSearch();
  renderAll();
}

async function copyText(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    toast("已复制到剪贴板。");
  } catch {
    toast("复制失败，请手动选择复制。", "error");
  }
}

function localDateStamp(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

async function chooseAutoBackupFolder(): Promise<void> {
  if (!isTauriRuntime()) {
    toast("自动备份需要桌面客户端。", "error");
    return;
  }
  try {
    const folder = await pickDirectory();
    if (!folder) return;
    state.autoBackupFolder = folder;
    localStorage.setItem("ai-memory-auto-backup-folder", folder);
    renderSettings();
    toast("自动备份文件夹已更新。");
  } catch (error) {
    if (isMobileRuntime()) {
      state.autoBackupFolder = "";
      localStorage.removeItem("ai-memory-auto-backup-folder");
      renderSettings();
      toast("已使用应用专属备份目录 auto-backups。");
      return;
    }
    toast(error instanceof Error ? error.message : "选择文件夹失败。", "error");
  }
}

async function changeStoragePathFlow(): Promise<void> {
  if (!isTauriRuntime()) {
    toast("网页版由浏览器管理存储，无法更换系统路径。");
    return;
  }
  try {
    const folder = await pickDirectory();
    if (!folder) return;
    showOverlay("正在迁移数据到新目录…", 0.15);
    const info = await changeStoragePath(folder);
    if (!info) throw new Error("切换目录失败。");
    state.storagePath = info.path;
    state.storageDefaultPath = info.defaultPath;
    if (state.dataset) await writeNativeDataset(state.dataset);
    renderSettings();
    toast("数据目录已切换，旧目录文件已迁移。");
  } catch (error) {
    toast(error instanceof Error ? error.message : "切换目录失败。", "error");
  } finally {
    hideOverlay();
  }
}

async function maybeAutoBackup(force = false): Promise<void> {
  if (!isTauriRuntime() || !state.autoBackup || !state.dataset) return;
  const folder = state.autoBackupFolder.trim();
  if (!folder && !isMobileRuntime()) return;
  const today = localDateStamp();
  if (!force && localStorage.getItem("ai-memory-last-backup") === today) return;
  try {
    await writeNativeDataset(state.dataset);
    const saved = await backupDaily(folder, today);
    if (saved) {
      localStorage.setItem("ai-memory-last-backup", today);
      toast(`自动备份完成：${saved.split(/[\\/]/).pop() ?? saved}`);
    }
  } catch (error) {
    // 自动备份失败不能影响启动。
    console.warn("自动备份失败：", error);
    toast("自动备份失败，请检查备份文件夹是否可写。", "error");
  }
}

function normalizeRestoredLibrary(raw: unknown): void {
  if (!raw || typeof raw !== "object") return;
  const value = raw as Partial<LibraryState>;
  const next: LibraryState = { ...state.library };
  if (value.meta && typeof value.meta === "object" && !Array.isArray(value.meta)) {
    next.meta = value.meta as LibraryState["meta"];
  }
  if (Array.isArray(value.customCategories)) {
    next.customCategories = value.customCategories.filter(
      (item): item is string => typeof item === "string" && Boolean(item.trim()),
    );
  }
  if (value.settings && typeof value.settings === "object") {
    next.settings = { ...next.settings, ...(value.settings as LibraryState["settings"]) };
  }
  if (value.preferredSources && typeof value.preferredSources === "object") {
    next.preferredSources = Object.fromEntries(
      Object.entries(value.preferredSources).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string" && Boolean(entry[1]),
      ),
    );
  }
  state.library = next;
  saveLibrary(next);
}

async function restoreBackupData(data: BackupRestoreData, fileName: string): Promise<boolean> {
  const confirmed = window.confirm(
    `将从「${fileName}」恢复 ${data.conversations.length.toLocaleString()} 条对话，并替换当前资料库。\n\n当前未导出的分类/星标修改会丢失，建议先导出备份。继续吗？`,
  );
  if (!confirmed) return false;
  showOverlay("正在恢复备份…", 0.55);
  try {
    normalizeRestoredLibrary(data.library);
    const source = sourceFromLegacy({
      fileName: `备份恢复 ${new Date().toLocaleString("zh-CN")}`,
      importedAt: Date.now(),
      conversations: data.conversations,
    });
    const next = makeDataset([source]);
    installDataset(next);
    const saved = await persistDataset(next);
    renderAll();
    applyMobileView("home");
    toast(
      saved
        ? `备份已恢复：${next.conversations.length.toLocaleString()} 条对话`
        : "备份已载入内存，但本地写入失败；退出前请勿关闭应用。",
      saved ? "info" : "error",
    );
    if (settingsDialog.open) settingsDialog.close();
    return true;
  } catch (error) {
    toast(error instanceof Error ? error.message : "恢复备份失败。", "error");
    return false;
  } finally {
    hideOverlay();
  }
}

function pickBackupFile(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".zip,application/zip,application/x-zip-compressed";
  input.hidden = true;
  document.body.append(input);
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) {
      void readFullBackup(file)
        .then((data) => restoreBackupData(data, file.name))
        .catch((error) => toast(error instanceof Error ? error.message : "备份文件无法读取。", "error"))
        .finally(() => input.remove());
    } else {
      input.remove();
    }
  });
  input.click();
}

async function copyDiagnostics(): Promise<void> {
  const dataset = state.dataset;
  const lines = [
    `AI 记忆中枢 v${APP_VERSION}`,
    `运行环境：${isMobileRuntime() ? "Android 客户端" : isTauriRuntime() ? "Tauri 桌面端" : "浏览器"}`,
    `主题：${state.themePreference} / 解析后 ${document.documentElement.dataset.theme ?? "light"}`,
    `数据：${dataset?.conversations.length ?? 0} 对话 / ${dataset?.sources.length ?? 0} 来源`,
    `平台过滤：${state.platformFilter} / 启用平台：${state.enabledPlatforms.join(",") || "none"}`,
    `本地存储：${currentStoragePath()}`,
    `当前视图：${mobileView} / 设置分组：${state.settingsSection}`,
    `文件协议：${location.protocol}`,
  ];
  const text = lines.join("\n");
  try {
    await navigator.clipboard.writeText(text);
    toast("诊断信息已复制，可直接粘贴给开发者。");
  } catch {
    window.prompt("复制诊断信息：", text);
  }
}

async function backupNow(): Promise<void> {
  await exportFullBackup();
}

function openSourceFilesDialog(): void {
  const dataset = state.dataset;
  if (!dataset) return;
  let dialog = document.getElementById("source-files-dialog") as HTMLDialogElement | null;
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "source-files-dialog";
    dialog.className = "export-dialog";
    document.body.append(dialog);
  }
  dialog.innerHTML = `
    <div class="dialog-head"><div><h2>物理文件</h2><p class="muted">${dataset.sources.length} 个来源；全部来源已按 sessionId 合并覆盖，不重复计入。</p></div><button type="button" class="icon-button" data-source-files-close aria-label="关闭">×</button></div>
    <div class="source-files-list">${dataset.sources
      .map(
        (source) => `<div class="source-files-row"><div><strong>${escapeHtml(source.fileName)}</strong><small>${source.conversations.length.toLocaleString()} 条 · ${formatDateTime(source.importedAt)}</small></div>${
          dataset.sources.length > 1
            ? `<button type="button" class="button small danger" data-remove-source="${escapeHtml(source.id)}">移除</button>`
            : ""
        }</div>`,
      )
      .join("")}</div>
    <div class="dialog-actions"><button type="button" class="button secondary" data-source-files-close>关闭</button></div>`;
  dialog.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-source-files-close]")) dialog!.close();
    const remove = target.closest<HTMLElement>("[data-remove-source]");
    if (remove?.dataset.removeSource) {
      dialog!.close();
      void handleRemoveSource(remove.dataset.removeSource);
    }
  });
  dialog.showModal();
}

function bindEvents(): void {
  main.addEventListener("click", (event) => {
    const toggle = (event.target as HTMLElement).closest<HTMLElement>("[data-pane-toggle]");
    if (!toggle) return;
    togglePane(toggle.dataset.paneToggle === "sidebar" ? "sidebar" : "list");
  });
  applyPaneState();

  // 空状态里的“选择文件导入”按钮走同一个文件选择器；顶栏不再放全局导入。
  emptyState.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest('[data-action="import"]')) {
      state.pendingPlatform = null;
      fileInput.click();
    }
  });
  exportButton.addEventListener("click", openExportDialog);
  syncButton.addEventListener("click", () => void syncFromCompanion());
  lanSyncButton.addEventListener("click", () => void openLanSyncDialog());
  lanSyncStopButton.addEventListener("click", () => void closeLanSyncDialog());
  lanSyncDialog.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("[data-lan-sync]")) void closeLanSyncDialog();
  });
  lanSyncDialog.addEventListener("close", () => void stopLanSyncSession());
  lanSyncDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    void closeLanSyncDialog();
  });
  themeToggle.addEventListener("click", () => {
    setThemePreference(state.theme === "dark" ? "light" : "dark");
  });
  settingsButton.addEventListener("click", () => openSettingsDialog());
  settingsDialog.addEventListener("close", () => {
    if (isMobileLayout()) {
      mobileTab = mobileView === "list" || mobileView === "reader" ? "bookshelf" : "insight";
      applyMobileView();
    }
  });

  settingsDialog.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-settings-close]")) {
      settingsDialog.close();
      return;
    }
    const sectionButton = target.closest<HTMLElement>("[data-settings-section]");
    if (sectionButton?.dataset.settingsSection) {
      state.settingsSection = sectionButton.dataset.settingsSection as SettingsSection;
      renderSettings();
      return;
    }
    const themeButton = target.closest<HTMLElement>("[data-theme-choice]");
    if (themeButton?.dataset.themeChoice) {
      setThemePreference(themeButton.dataset.themeChoice as ThemePreference);
      return;
    }
    const removeWord = target.closest<HTMLElement>("[data-settings-remove-word]");
    if (removeWord?.dataset.word) {
      if (removeWord.dataset.settingsRemoveWord === "protected") removeProtectedWord(removeWord.dataset.word);
      else removeBlockedWord(removeWord.dataset.word);
      renderSettings();
      return;
    }
    const action = target.closest<HTMLElement>("[data-settings-action]")?.dataset.settingsAction;
    if (!action) return;
    if (action === "change-path") {
      void changeStoragePathFlow();
    } else if (action === "open-path") {
      if (isTauriRuntime()) void openLocalPath(state.storagePath).catch(() => toast("无法打开文件夹。", "error"));
      else toast("网页版由浏览器管理存储，无法打开系统文件夹。");
    } else if (action === "choose-backup-folder") {
      void chooseAutoBackupFolder();
    } else if (action === "backup-now") {
      void backupNow();
    } else if (action === "restore-backup") {
      pickBackupFile();
    } else if (action === "copy-diagnostics") {
      void copyDiagnostics();
    } else if (action === "add-protected") {
      const input = document.getElementById("settings-protected-input") as HTMLInputElement | null;
      if (input && addProtectedWord(input.value)) renderSettings();
    } else if (action === "add-blocked") {
      const input = document.getElementById("settings-blocked-input") as HTMLInputElement | null;
      if (input && addBlockedWord(input.value)) renderSettings();
    }
  });
  settingsDialog.addEventListener("change", (event) => {
    const target = event.target as HTMLInputElement;
    const platform = target.dataset.enablePlatform as ChatPlatform | undefined;
    if (platform) {
      setPlatformEnabled(platform, target.checked);
      return;
    }
    if (target.id === "settings-auto-backup") {
      state.autoBackup = target.checked;
      persistAppSettings();
      if (target.checked && !state.autoBackupFolder && isTauriRuntime() && !isMobileRuntime()) {
        void chooseAutoBackupFolder();
      } else {
        toast(target.checked ? "已开启每日自动备份。" : "已关闭每日自动备份。");
        if (target.checked && isMobileRuntime()) void maybeAutoBackup(true);
      }
      return;
    }
    if (target.id === "settings-only-user") {
      setOnlyUserMessages(target.checked);
      renderSettings();
    }
  });
  settingsBody.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    const target = event.target as HTMLInputElement;
    target.closest(".settings-section");
    if (target.id === "settings-protected-input") {
      event.preventDefault();
      if (addProtectedWord(target.value)) renderSettings();
    } else if (target.id === "settings-blocked-input") {
      event.preventDefault();
      if (addBlockedWord(target.value)) renderSettings();
    }
  });
  const themeMedia = window.matchMedia?.("(prefers-color-scheme: dark)");
  themeMedia?.addEventListener("change", () => {
    if (state.themePreference === "system") applyTheme();
  });
  window.addEventListener("resize", () => {
    for (const chart of insightCharts) chart.resize();
  });

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (file) void handleFile(file, state.pendingPlatform ?? undefined);
  });

  searchInput.addEventListener("input", () => scheduleSearch());
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") scheduleSearch(true);
    if (event.key === "Escape") clearSearch();
  });
  searchClear.addEventListener("click", clearSearch);
  searchChipBar.addEventListener("click", clearSearch);

  sidebar.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const platformButton = target.closest<HTMLElement>("[data-platform]");
    if (platformButton) {
      selectPlatform((platformButton.dataset.platform ?? "all") as ChatPlatform | "all");
      return;
    }

    if (target.closest('[data-action="import-platform"]')) {
      state.pendingPlatform =
        state.platformFilter === "all" ? null : state.platformFilter;
      fileInput.value = "";
      fileInput.click();
      return;
    }

    if (target.closest("#clear-filters")) {
      resetFilters();
      return;
    }

    if (target.closest('[data-action="new-category"]')) {
      void askText({ title: "新建分类", hint: "分类名称会同时用于导出目录。", maxLength: 20 }).then((name) => {
        const category = name?.trim();
        if (!category) return;
        addCustomCategory(state.library, category);
        saveLibrary(state.library);
        renderSidebar();
        toast(`已新建分类「${category}」，可在详情里给对话设置`);
      });
      return;
    }

    if (target.closest('[data-action="clear-advanced"]')) {
      state.filterImage = false;
      state.filterSources = false;
      state.filterThinking = false;
      state.dateFrom = "";
      state.dateTo = "";
      state.matchScope = "all";
      state.searchLimit = 100;
      runSearch();
      renderSidebar();
      renderList();
      return;
    }

    if (target.closest('[data-filter="starred"]')) {
      state.starOnly = !state.starOnly;
      state.searchLimit = 100;
      runSearch();
      renderSidebar();
      renderList();
      return;
    }


    const tagButton = target.closest<HTMLElement>("[data-tag]");
    if (tagButton) {
      const tag = tagButton.dataset.tag ?? "";
      state.tagFilter = state.tagFilter === tag ? "" : tag;
      state.searchLimit = 100;
      runSearch();
      renderSidebar();
      renderList();
      return;
    }

    if (target.closest('[data-action="source-files"]')) {
      openSourceFilesDialog();
      return;
    }

    const removeButton = target.closest<HTMLElement>("[data-remove-source]");
    if (removeButton) {
      const sourceId = removeButton.dataset.removeSource;
      if (sourceId) void handleRemoveSource(sourceId);
      return;
    }

    const sourceButton = target.closest<HTMLElement>("[data-source]");
    if (sourceButton) {
      const sourceId = sourceButton.dataset.source ?? "all";
      if (sourceId !== state.sourceFilter) {
        state.sourceFilter = sourceId;
        state.categoryFilter.clear();
        state.timeFilter = "all";
        state.roleFilter = "all";
        state.selectedId = null;
        state.selectedMessageIndex = null;
        runSearch();
        renderSidebar();
        renderList();
        renderDetail();
      }
      return;
    }

    const timeButton = target.closest<HTMLElement>("[data-time]");
    if (timeButton) {
      state.timeFilter = (timeButton.dataset.time as TimeFilterValue) ?? "all";
      runSearch();
      renderSidebar();
      renderList();
      return;
    }

    const categoryButton = target.closest<HTMLElement>("[data-cat]");
    if (categoryButton) {
      const category = categoryButton.dataset.cat ?? "";
      if (!category) state.categoryFilter.clear();
      else if (state.categoryFilter.has(category)) state.categoryFilter.delete(category);
      else state.categoryFilter.add(category);
      runSearch();
      renderSidebar();
      renderList();
      if (isMobileLayout()) enterMobileList();
      return;
    }

  });


  sidebar.addEventListener("change", (event) => {
    const target = event.target as HTMLInputElement | HTMLSelectElement;

    if (target.dataset.filterFlag) {
      const flag = target.dataset.filterFlag;
      const checked = (target as HTMLInputElement).checked;
      if (flag === "image") state.filterImage = checked;
      if (flag === "sources") state.filterSources = checked;
      if (flag === "thinking") state.filterThinking = checked;
      state.searchLimit = 100;
      runSearch();
      renderSidebar();
      renderList();
      return;
    }
    if (target.id === "date-from" || target.id === "date-to") {
      if (target.id === "date-from") state.dateFrom = target.value;
      else state.dateTo = target.value;
      state.searchLimit = 100;
      runSearch();
      renderSidebar();
      renderList();
      return;
    }
    if (target.id === "date-field") {
      state.dateField = target.value === "created" ? "created" : "updated";
      runSearch();
      renderList();
      return;
    }
    if (target.id === "match-scope") {
      state.matchScope = (target.value as MatchScope) ?? "all";
      state.searchLimit = 100;
      runSearch();
      renderList();
    }
  });

  listPane.addEventListener("pointerdown", (event) => {
    if (!isMobileLayout()) return;
    const item = (event.target as HTMLElement).closest<HTMLElement>(".conv-item[data-conv-id]");
    if (!item) return;
    const id = item.dataset.convId;
    if (!id) return;
    mobileLongPressStart = { x: event.clientX, y: event.clientY };
    window.clearTimeout(mobileLongPressTimer);
    mobileLongPressTimer = window.setTimeout(() => {
      suppressConversationClickUntil = Date.now() + 1200;
      openCategoryDialog(id);
      navigator.vibrate?.(12);
    }, 520);
  });
  listPane.addEventListener("pointermove", (event) => {
    if (!mobileLongPressTimer) return;
    const distance = Math.hypot(event.clientX - mobileLongPressStart.x, event.clientY - mobileLongPressStart.y);
    if (distance > 10) window.clearTimeout(mobileLongPressTimer);
  });
  listPane.addEventListener("pointerup", () => window.clearTimeout(mobileLongPressTimer));
  listPane.addEventListener("pointercancel", () => window.clearTimeout(mobileLongPressTimer));
  listPane.addEventListener("contextmenu", (event) => {
    if (!isMobileLayout()) return;
    if ((event.target as HTMLElement).closest(".conv-item")) event.preventDefault();
  });

  listPane.addEventListener("click", (event) => {
    if (suppressConversationClickUntil && Date.now() < suppressConversationClickUntil) {
      suppressConversationClickUntil = 0;
      event.preventDefault();
      return;
    }
    const target = event.target as HTMLElement;
    const pill = target.closest<HTMLElement>("[data-pill-platform]");
    if (pill) {
      selectPlatform((pill.dataset.pillPlatform ?? "all") as ChatPlatform | "all");
      return;
    }
    if (target.closest('[data-action="open-settings"]')) {
      openSettingsDialog("preferences");
      return;
    }
    if (target.closest('[data-action="import-platform"]')) {
      state.pendingPlatform =
        state.platformFilter === "all" ? null : state.platformFilter;
      fileInput.value = "";
      fileInput.click();
      return;
    }
    if (target.closest('[data-action="clear-search"]')) {
      clearSearch();
      return;
    }
    if (target.closest('[data-action="clear-filters"]')) {
      resetFilters();
      return;
    }
    if (target.closest('[data-action="load-more"]')) {
      growConversationList();
      return;
    }
    if (target.closest('[data-action="toggle-batch"]')) {
      state.batchMode = !state.batchMode;
      if (!state.batchMode) state.batchSelected.clear();
      renderList();
      return;
    }
    if (target.closest('[data-action="sync-companion"]')) {
      void syncFromCompanion();
      return;
    }
    if (target.closest('[data-action="search-more"]')) {
      state.searchLimit += 100;
      runSearch();
      renderList();
      return;
    }
    const batchAction = target.closest<HTMLElement>("[data-batch]")?.dataset.batch;
    if (batchAction) {
      if (batchAction === "exit") {
        state.batchMode = false;
        state.batchSelected.clear();
        renderList();
      } else if (batchAction === "category") {
        const select = listPane.querySelector<HTMLSelectElement>("#batch-category");
        batchApplyCategory(select?.value ?? "");
      } else if (batchAction === "export") {
        openBatchExportDialog();
      } else if (batchAction === "select-all") {
        for (const conversation of filteredConversations()) state.batchSelected.add(conversation.sessionId);
        renderList();
      } else if (batchAction === "clear-selection") {
        state.batchSelected.clear();
        renderList();
      } else if (batchAction === "delete") {
        batchDelete();
      }
      return;
    }
    if (target.closest(".conv-check")) return;
    const item =
      target.closest<HTMLElement>("[data-conv-id]") ??
      target.closest<HTMLElement>(".conv-row")?.querySelector<HTMLElement>("[data-conv-id]");
    if (!item) return;
    const sessionId = item.dataset.convId;
    if (!sessionId) return;
    const messageIndex = item.dataset.msgIndex;
    selectConversation(sessionId, messageIndex != null ? Number(messageIndex) : null);
  });

  // 移动端书架触底自动加载；桌面仍保留“加载更多”按钮作为显式入口。
  listPane.addEventListener(
    "scroll",
    (event) => {
      if (!isMobileLayout()) return;
      const scroller = event.target;
      if (!(scroller instanceof HTMLElement)) return;
      if (!scroller.matches(".pane-body, .list-scroll")) return;
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 240) {
        growConversationList();
      }
    },
    true,
  );

  listPane.addEventListener("change", (event) => {
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    if (target.id === "sort-select") {
      state.sort = (target.value as SortMode) ?? "updated";
      renderList();
      return;
    }
    if (target.id === "batch-all") {
      if ((target as HTMLInputElement).checked) {
        for (const conversation of filteredConversations()) state.batchSelected.add(conversation.sessionId);
      } else {
        state.batchSelected.clear();
      }
      renderList();
      return;
    }
    const batchId = (target as HTMLInputElement).dataset?.batchId;
    if (batchId) {
      if ((target as HTMLInputElement).checked) state.batchSelected.add(batchId);
      else state.batchSelected.delete(batchId);
      renderList();
      return;
    }
    if (target.id === "batch-category" && target.value === "__new__") {
      void askText({ title: "新建分类", hint: "最多 20 个字。", maxLength: 20 }).then((name) => {
        const value = name?.trim().slice(0, 20) ?? "";
        if (value) {
          addCustomCategory(state.library, value);
          target.value = value;
        } else {
          target.value = "";
        }
      });
    }
  });

  detailPane.addEventListener("change", (event) => {
    const target = event.target as HTMLSelectElement;
    if (target.id !== "category-select") return;
    const conversation = selectedConversation();
    if (!conversation) return;
    let category = target.value.trim() || "未分类";
    if (category === "__new__") {
      void askText({ title: "新建分类", hint: "最多 20 个字。", maxLength: 20 }).then((name) => {
        const value = name?.trim().slice(0, 20);
        if (!value) {
          renderDetail();
          return;
        }
        addCustomCategory(state.library, value);
        setCategoryEverywhere(conversation.sessionId, value);
        if (state.query.trim()) runSearch();
        refreshAfterMetaChange();
      });
      return;
    }
    setCategoryEverywhere(conversation.sessionId, category);
    if (state.query.trim()) runSearch();
    renderSidebar();
    renderList();
    renderDetail();
    toast(`已把「${conversation.title}」改为 ${category}`);
  });

  detailPane.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;

    const outlineIndex = target.closest<HTMLElement>("[data-outline-index]")?.dataset.outlineIndex;
    if (outlineIndex != null) {
      const message = detailPane.querySelector<HTMLElement>(`#msg-${Number(outlineIndex)}`);
      if (!message) return;
      message.scrollIntoView({ behavior: "smooth", block: "start" });
      message.classList.add("flash");
      window.setTimeout(() => message.classList.remove("flash"), 1600);
      detailPane.querySelector(".outline-pane")?.classList.remove("open");
      return;
    }

    if (target.closest("#copy-markdown")) {
      const conversation = selectedConversation();
      if (!conversation) return;
      const markdown = formatAsMarkdown(conversation, categoryOf(conversation));
      navigator.clipboard
        .writeText(markdown)
        .then(() => toast("已复制当前对话的 Markdown。"))
        .catch(() => toast("复制失败；浏览器可能禁止了剪贴板访问。", "error"));
      return;
    }
    const action = target.closest<HTMLElement>("[data-action]")?.dataset.action;
    if (action === "open-stats") {
      openStatsDialog();
      return;
    }
    const insightWord = target.closest<HTMLElement>("[data-insight-word]")?.dataset.insightWord;
    if (insightWord) {
      applyKeywordSearch(insightWord);
      return;
    }
    if (action === "toggle-star") {
      toggleStar();
      return;
    }
    if (action === "export-conversation") {
      const raw = target.closest<HTMLElement>("[data-format]")?.dataset.format;
      const format = raw === "json" || raw === "doc" ? raw : "md";
      exportCurrentConversation(format);
      return;
    }
    if (action === "delete-conversation") {
      deleteCurrentConversation();
      return;
    }
    const removeTag = target.closest<HTMLElement>("[data-remove-tag]")?.dataset.removeTag;
    if (removeTag) removeTagFromConversation(removeTag);
  });

  detailPane.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement;
    if (target.id !== "tag-input" || event.key !== "Enter") return;
    event.preventDefault();
    const input = target as HTMLInputElement;
    addTagToConversation(input.value);
    input.value = "";
  });

  metaBar.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest('[data-action="versions"]')) openVersionsDialog();
  });

  exportDialog.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const button = target.closest<HTMLButtonElement>("button[data-export]");
    if (!button) return;
    const action = button.dataset.export ?? "";
    if (action === "cancel") {
      exportDialog.close();
      return;
    }
    if (action === "open-output") {
      void openOutputFolder();
      return;
    }
    if (action === "backup-full") {
      exportDialog.close();
      void exportFullBackup();
      return;
    }
    if (action === "category-markdown") {
      exportDialog.close();
      void exportCategoryMarkdown();
    }
  });

  batchExportDialog.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest('[data-batch-export="cancel"]')) {
      closeBatchExportDialog();
      return;
    }
    const formatCard = target.closest<HTMLElement>("[data-batch-format]");
    if (formatCard) {
      const raw = formatCard.dataset.batchFormat;
      state.batchExportFormat = raw === "doc" ? raw : "zip";
      syncBatchExportDialog();
      return;
    }
    if (target.closest("#batch-export-confirm")) void runBatchExport();
  });
  batchExportDialog.addEventListener("change", (event) => {
    const target = event.target as HTMLInputElement;
    if (target.id === "batch-include-thinking") state.batchIncludeThinking = target.checked;
    if (target.id === "batch-include-timestamps") state.batchIncludeTimestamps = target.checked;
    syncBatchExportDialog();
  });
  batchExportDialog.addEventListener("close", resetBatchExportDialog);
  batchExportDialog.addEventListener("cancel", () => {
    // Esc 关闭时也恢复默认选项。
    resetBatchExportDialog();
  });

  statsButton.addEventListener("click", openStatsDialog);

  versionsDialog.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest('[data-versions="cancel"]')) {
      versionsDialog.close();
      return;
    }
    const button = target.closest<HTMLElement>("[data-preferred-source]");
    if (!button) return;
    const sourceId = button.dataset.preferredSource;
    const convId = button.dataset.convId;
    if (!sourceId || !convId) return;
    state.library.preferredSources[convId] = sourceId;
    saveLibrary(state.library);
    rebuildDataset();
    renderVersions();
    toast("已切换该对话的优先来源。");
  });

  textPromptDialog.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-prompt-cancel]")) finishTextPrompt(null);
  });
  textPromptDialog.addEventListener("close", () => {
    const resolve = textPromptResolve;
    textPromptResolve = null;
    resolve?.(null);
  });
  textPromptInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      finishTextPrompt(textPromptInput.value.trim() || null);
    }
  });
  byId<HTMLButtonElement>("text-prompt-confirm").addEventListener("click", () => {
    finishTextPrompt(textPromptInput.value.trim() || null);
  });

  categoryDialog.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-category-close]") || target.closest("[data-category-cancel]")) {
      categoryDialogSession = "";
      suppressConversationClickUntil = 0;
      categoryDialog.close();
    }
  });
  byId<HTMLButtonElement>("category-dialog-save").addEventListener("click", saveCategoryDialog);
  mobileReaderStar.addEventListener("click", () => toggleStar());

  statsDialog.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest('[data-stats="cancel"]')) {
      statsDialog.close();
      return;
    }

    const heatCell = target.closest<HTMLElement>("[data-date]");
    if (heatCell?.dataset.date) {
      const day = heatCell.dataset.date;
      applyDateRange(day, day, {
        closeStats: true,
        message: `已筛选 ${day} 的对话。`,
      });
      return;
    }

    const scopeButton = target.closest<HTMLElement>("[data-stats-scope]");
    if (scopeButton) {
      state.statsKeywordScope =
        scopeButton.dataset.statsScope === "filtered" ? "filtered" : "all";
      renderStats();
      return;
    }

    const keywordButton = target.closest<HTMLElement>("[data-keyword]");
    if (keywordButton?.dataset.keyword) {
      statsDialog.close();
      searchInput.value = keywordButton.dataset.keyword;
      scheduleSearch(true);
      return;
    }

    const action = target.closest<HTMLElement>("[data-stats]")?.dataset.stats;
    if (action === "add-protected") {
      const input = document.getElementById("protected-word-input") as HTMLInputElement | null;
      if (addProtectedWord(input?.value ?? "")) input!.value = "";
      return;
    }
    if (action === "add-blocked") {
      const input = document.getElementById("blocked-word-input") as HTMLInputElement | null;
      if (addBlockedWord(input?.value ?? "")) input!.value = "";
      return;
    }
    if (action === "remove-protected") {
      const word = target.closest<HTMLElement>("[data-word]")?.dataset.word;
      if (word) removeProtectedWord(word);
      return;
    }
    if (action === "remove-blocked") {
      const word = target.closest<HTMLElement>("[data-word]")?.dataset.word;
      if (word) removeBlockedWord(word);
      return;
    }
    if (action === "apply-date") {
      const from = (document.getElementById("stats-date-from") as HTMLInputElement | null)?.value ?? "";
      const to = (document.getElementById("stats-date-to") as HTMLInputElement | null)?.value ?? "";
      if (!from && !to) {
        toast("请先选择日期，或直接点击热力图里的某一天。", "error");
        return;
      }
      applyDateRange(from, to, {
        closeStats: true,
        message: `已按 ${from || "最早"} → ${to || "最新"} 筛选对话。`,
      });
      return;
    }
    if (action === "clear-date") {
      state.dateFrom = "";
      state.dateTo = "";
      runSearch();
      renderAll();
      renderStats();
      toast("已清除日期筛选。");
    }
  });

  statsBody.addEventListener("change", (event) => {
    const target = event.target as HTMLInputElement;
    if (target.id !== "only-user-messages") return;
    setOnlyUserMessages(target.checked);
  });

  statsBody.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement;
    if (target.id === "protected-word-input" && event.key === "Enter") {
      event.preventDefault();
      const input = target as HTMLInputElement;
      if (addProtectedWord(input.value)) input.value = "";
      return;
    }
    if (target.id !== "blocked-word-input") return;
    const input = target as HTMLInputElement;
    if (event.key === "Enter" || event.key === "," || event.key === "，") {
      event.preventDefault();
      if (addBlockedWord(input.value)) input.value = "";
    }
  });

  window.addEventListener("dragenter", (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    dragDepth += 1;
    dropOverlay.classList.remove("hidden");
  });
  window.addEventListener("dragover", (event) => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
  });
  window.addEventListener("dragleave", (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.classList.add("hidden");
  });
  window.addEventListener("drop", (event) => {
    event.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.add("hidden");
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void handleFile(
        file,
        state.platformFilter === "all" ? undefined : state.platformFilter,
      );
    }
  });

  window.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement;
    const editable =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      target.isContentEditable;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      searchInput.focus();
      searchInput.select();
      return;
    }
    if (event.key === "/" && !editable) {
      event.preventDefault();
      searchInput.focus();
      return;
    }
    if (event.key === "Escape" && document.activeElement === searchInput) {
      clearSearch();
    }
  });

  mobileMenuButton.addEventListener("click", openMobileDrawer);
  mobileBackButton.addEventListener("click", mobileBack);
  mobileScanButton.addEventListener("click", () => void handleMobileScan());
  mobileDrawerOverlay.addEventListener("click", closeMobileDrawer);
  mobileBottomNav.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-mobile-tab]");
    if (!button) return;
    const tab = button.dataset.mobileTab;
    if (tab === "insight" || tab === "bookshelf" || tab === "settings") switchMobileTab(tab);
  });
  mobileSyncFab.addEventListener("click", () => void handleMobileScan());
  mobileReaderBack.addEventListener("click", mobileBack);
  mobileReaderToc.addEventListener("click", openMobileToc);
  mobileTocDialog.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-mobile-toc-close]") || target === mobileTocDialog) {
      closeMobileToc();
      return;
    }
    const item = target.closest<HTMLElement>("[data-mobile-toc-index]");
    if (!item?.dataset.mobileTocIndex) return;
    const index = Number(item.dataset.mobileTocIndex);
    closeMobileToc();
    jumpToMessage(index);
  });
  mobileFontSizeButton.addEventListener("click", cycleMobileFont);
  mobileReaderMore.addEventListener("click", () => mobileReaderMenu.classList.toggle("hidden"));
  mobileReaderMenu.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-mobile-reader-action]");
    if (!button) return;
    const action = button.dataset.mobileReaderAction;
    mobileReaderMenu.classList.add("hidden");
    if (action === "md" || action === "doc") void exportCurrentConversation(action);
    else if (action === "star") toggleStar();
    else if (action === "delete") deleteCurrentConversation();
  });
  mobilePills.addEventListener("click", (event) => {
    const pill = (event.target as HTMLElement).closest<HTMLElement>("[data-pill-platform]");
    if (!pill) return;
    selectPlatform((pill.dataset.pillPlatform ?? "all") as ChatPlatform | "all");
  });
  mobileScanError.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("[data-scan-error-close]")) mobileScanError.close();
  });
  emptyState.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest('[data-action="mobile-scan"]')) void handleMobileScan();
  });
  // 移动端无数据状态复用桌面空态，但只保留扫码/导入入口。
  sidebar.addEventListener("click", () => {
    if (isMobileLayout()) enterMobileList();
  });
  searchInput.addEventListener("input", () => {
    if (isMobileLayout() && searchInput.value.trim()) enterMobileList();
  });
  window.addEventListener("resize", () => applyMobileView());
}

function renderAll(): void {
  const hasData = Boolean(state.dataset);
  document.body.classList.toggle("no-data", !hasData);
  emptyState.classList.toggle("hidden", hasData);
  main.classList.toggle("hidden", !hasData);
  renderMeta();
  if (!hasData) {
    sidebar.innerHTML = "";
    listPane.innerHTML = "";
    detailPane.innerHTML = "";
    if (isMobileLayout()) {
      mobileTab = "insight";
      applyMobileView("home");
    } else {
      applyMobileView();
    }
    return;
  }
  renderSidebar();
  renderList();
  renderDetail();
  applyMobileView();
}

void boot();
