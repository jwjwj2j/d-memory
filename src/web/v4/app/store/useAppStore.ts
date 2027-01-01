import { create } from "zustand";
import type { ChatPlatform } from "../../../../types";
import { renderMarkdown } from "../../../markdown";
import { localDateKey } from "../../../stats";
import { isTauriRuntime, tauriInvoke } from "../../../tauri";
import {
  ApiError,
  apiErrorText,
  completeOnce,
  isDeepSeekEndpoint,
  modelSupportsThinking,
  modelSupportsVision,
  streamChat,
  type ChatMessage,
} from "../../api";
import {
  AsrError,
  asrErrorText,
  transcribeAudio,
} from "../../asr";
import {
  MAX_PENDING_FILES,
  MAX_TOTAL_FILE_CHARS,
  clipFileText,
  composePromptWithFiles,
} from "../../attached-files";
import {
  collectBookmarkedMessages,
  exportBookmarksMarkdown,
  toggleMessageStar,
} from "../../bookmarks";
import type { CommandPaletteItem } from "../../command-palette";
import {
  deleteConversation as deleteConversationDb,
  deletePromptTemplate,
  listConversations,
  listConversationSummaries,
  listDeletedConversations,
  listPromptTemplates,
  loadLegacyNativeSnapshot,
  loadNativeSettings,
  loadUsageStats,
  markInterruptedStreams,
  purgeConversation,
  purgeExpiredDeleted,
  putConversation,
  putConversations,
  putPromptTemplate,
  removeLegacyNativeSnapshot,
  restoreConversation,
  saveNativeSettings,
  saveUsageStats,
  softDeleteConversation as softDeleteConversationDb,
  type ConversationSummaryRow,
} from "../../data";
import { putAttachment } from "../../db";
import {
  exportConversations,
  exportStamp,
  saveExportFile,
  summarizeExportResult,
  type ExportFormatChoice,
} from "../../export";
import { extractFileText } from "../../file-extract";
import { buildBranchConversation, type BranchMode } from "../../fork";
import { MAX_MESSAGE_IMAGES, imageGateReason, imageGateText } from "../../image-gating";
import {
  MobileImportTooLargeError,
  importHistoryFile,
  mergeImportedConversations,
} from "../../import";
import type { InsightsRange } from "../../components/insights-data";
import {
  isEncryptedVaultAvailable,
  loadEncryptedApiKeyVault,
} from "../../key-vault";
import {
  activateLicense,
  activationFailureText,
  describeActivateError,
  verifyLicense,
} from "../../license";
import {
  buildMemorySystemPrompt,
  resetMemoryIndexCache,
  retrieveMemory,
} from "../../memory";
import {
  buildMemoryEntriesAfter,
  buildMemoryEntriesBefore,
  selectMemoryEntries,
} from "../../memory-entries";
import { messagePairRange, removeMessages } from "../../message-ops";
import { buildOcrContent } from "../../ocr-layout";
import {
  OcrError,
  inspectOcrFile,
  ocrDocument,
  ocrErrorText,
  ocrPreflightText,
} from "../../ocr";
import { resolveInitialShell, type ShellKind } from "../../platform";
import {
  dequeueSend,
  enqueueSend,
  promoteQueuedSend,
  removeQueuedSend,
} from "../../queue";
import { buildQuoteBlock } from "../../quote";
import { composeRequestMessages } from "../../request-context";
import { searchWeb } from "../../search";
import {
  DEFAULT_SEARCH_FILTERS,
  filterConversations,
  searchFilterSignature,
  type SearchFilterState,
} from "../../search-filters";
import {
  SEARCH_SUMMARY_SYSTEM_PROMPT,
  buildSearchSummaryContext,
  conversationRevision,
} from "../../search-summary";
import {
  resolveConversationStatus,
  type SessionStatusInfo,
} from "../../session-status";
import { mergeApiKeysFromVault } from "../../settings-security";
import {
  buildPortableSettings,
  mergePortableSettings,
  parsePortableSettings,
} from "../../settings-transfer";
import {
  applySummary,
  buildSummaryInsertion,
  buildSummaryPrompt,
  isSummaryContextStale,
  latestValidSummary,
  planSummary,
  summaryContextSnapshot,
} from "../../summary";
import { runScanSync } from "../../sync-import";
import { pickConversations } from "../../sync-format";
import {
  formatSyncDiffSummary,
  mergeIncrementalConversations,
} from "../../sync-merge";
import type { SpeechPlaybackState, SpeechPlayer } from "../../tts";
import {
  DEFAULT_APPEARANCE_SETTINGS,
  DEFAULT_WALLPAPER_SETTINGS,
  emptyUsageStats,
  resolveModelParameters,
  type AccentTone,
  type AppSettings,
  type MemoryEntry,
  type ModelParameters,
  type PendingFile,
  type PendingImage,
  type PromptTemplate,
  type ProviderConfig,
  type TabState,
  type ThemeMode,
  type TokenUsage,
  type UniversalConversation,
  type UniversalMessage,
  type UsageStats,
  type WallpaperSettings,
} from "../../types";
import { accumulateUsage } from "../../usage";
import {
  applyWallpaper,
  normalizeWallpaperSettings,
  refreshWallpaperTone,
} from "../../wallpaper";
import { compressWallpaper, makeWallpaperThumb } from "../../wallpaper-image";
import {
  addQueueItem,
  clampQueueIndex,
  nextQueueIndex,
  removeQueueItem,
} from "../../wallpaper-queue";
import {
  deleteWallpaper,
  listWallpaperRecords,
  listWallpaperThumbs,
  writeWallpaper,
  writeWallpaperThumb,
} from "../../wallpaper-store";
import {
  LEGACY_MOCK_PURGE_KEY,
  applyVisualDomAttributes,
  buildUserContentParts,
  conversationTitle,
  encodeImageFile,
  formatShortDate,
  isLegacyMockConversation,
  loadInitialSettings,
  loadInitialSidebarCollapsed,
  newId,
  normalizeSettings,
  persistSettings,
  resolveThemeValue,
  saveSidebarCollapsed,
} from "./helpers";
import {
  appendMessageAlternative,
  appendTranscriptToDraft,
  prepareEditAndResend,
  seedMessageAlternatives,
  selectConversationStatus,
} from "./slices/polish-helpers";

export const DASHBOARD_TAB_ID = "dashboard";
export const SETTINGS_TAB_ID = "settings";

export type SettingsGroup = "account" | "model" | "data" | "appearance";
export type MobileSubView = "chats" | "conversation" | "dashboard" | "settings";
export type ToastTone = "info" | "success" | "error";

export interface ToastState {
  id: number;
  message: string;
  tone: ToastTone;
  undoLabel?: string;
  onUndo?: () => void;
}

export interface WallpaperThumbItem {
  id: string;
  name: string;
  url: string;
  width: number;
  height: number;
}

export type ModalState =
  | { kind: "provider"; providerId?: string }
  | { kind: "conversation-params"; conversationId: string }
  | { kind: "memory-entry"; entryId?: string }
  | { kind: "fork"; conversationId: string; messageIndex: number }
  | { kind: "trash" }
  | { kind: "lan-sync" }
  | {
      kind: "confirm";
      title: string;
      message: string;
      confirmLabel?: string;
      danger?: boolean;
      onConfirm: () => void | Promise<void>;
    }
  | { kind: "image-lightbox"; src: string; name?: string };

export interface RevealRequest {
  conversationId: string;
  messageIndex: number;
  nonce: number;
}

export interface AppStoreState {
  booted: boolean;
  licensed: boolean;
  licenseGateOpen: boolean;
  licenseGateError: string;
  licenseSubmitting: boolean;

  conversations: UniversalConversation[];
  conversationSummaries: ConversationSummaryRow[];
  deletedConversations: UniversalConversation[];
  templates: PromptTemplate[];
  settings: AppSettings;
  usageStats: UsageStats;
  wallpaperThumbs: WallpaperThumbItem[];

  shell: ShellKind;
  resolvedTheme: "light" | "dark";
  sidebarCollapsed: boolean;
  drawerOpen: boolean;
  sidebarSearch: string;
  selectionMode: boolean;
  selectedConversationIds: string[];
  expandedBranchParents: string[];

  tabs: TabState[];
  activeTabId: string;
  mobileSubView: MobileSubView;
  settingsGroup: SettingsGroup;
  insightsPlatform: ChatPlatform | "all";
  insightsRange: InsightsRange;
  searchFilters: SearchFilterState;
  revealRequest: RevealRequest | null;

  streamingTabId: string | null;
  streamingConversationId: string | null;
  errorConversationIds: string[];
  regeneratingKeys: string[];
  speechActive: { tabId: string; index: number } | null;
  speechState: SpeechPlaybackState;

  commandPaletteOpen: boolean;
  activeModal: ModalState | null;
  toast: ToastState | null;
}

export interface AppStoreActions {
  boot(): Promise<void>;
  setShell(shell: ShellKind): void;
  syncTheme(): void;
  reloadConversations(): Promise<void>;
  reloadTrash(): Promise<void>;

  submitLicenseCode(code: string): Promise<boolean>;
  scanSyncForLicense(): Promise<boolean>;

  openView(kind: TabState["kind"]): void;
  openConversation(conversationId: string, revealMessageIndex?: number): void;
  createDraftTab(): TabState;
  activateTab(tabId: string): void;
  closeTab(tabId: string): void;
  reorderTabs(fromId: string, toId: string): void;
  updateTab(tabId: string, patch: Partial<TabState>): void;
  openSearchTab(query?: string, autoSummary?: boolean): void;
  clearRevealRequest(): void;
  setMobileSubView(view: MobileSubView): void;

  toggleSidebarCollapsed(): void;
  setDrawerOpen(open: boolean): void;
  setSidebarSearch(query: string): void;
  setSelectionMode(force?: boolean): void;
  toggleSelectConversation(id: string): void;
  selectAllVisibleConversations(ids: string[]): void;
  toggleBranchExpanded(parentId: string): void;
  expandBranch(parentId: string): void;

  togglePinConversation(id: string): Promise<void>;
  renameConversation(id: string, title: string): Promise<void>;
  softDeleteConversation(id: string): Promise<void>;
  batchSoftDeleteSelected(): Promise<void>;
  restoreFromTrash(id: string): Promise<void>;
  purgeFromTrash(id: string): Promise<void>;
  emptyTrash(): Promise<void>;
  updateConversationParams(
    id: string,
    patch: { params?: Partial<ModelParameters>; systemPrompt?: string },
  ): Promise<void>;
  forkConversation(sourceId: string, messageIndex: number, mode: BranchMode): Promise<void>;
  toggleStarMessage(conversationId: string, messageIndex: number): Promise<void>;
  deleteMessagePair(conversationId: string, messageIndex: number): Promise<void>;
  deleteMessagesExact(conversationId: string, indexes: number[]): Promise<void>;
  switchMessageVariant(conversationId: string, messageIndex: number, delta: -1 | 1): Promise<void>;

  sendMessage(tabId: string, overrideText?: string): Promise<void>;
  stopStreaming(): void;
  continueGeneration(tabId: string, messageIndex: number): Promise<void>;
  regenerateMessage(tabId: string, messageIndex: number): Promise<void>;
  editAndResendMessage(tabId: string, messageIndex: number, newContent: string): Promise<void>;
  regenerateWithInstruction(tabId: string, messageIndex: number, instruction: string): Promise<void>;
  transcribeVoiceBlob(
    tabId: string,
    wavBlob: Blob,
  ): Promise<{ ok: boolean; text?: string; error?: string }>;
  organizeTranscript(tabId: string, text: string): Promise<void>;
  savePromptTemplateFromText(title: string, content: string): Promise<void>;
  enqueueMessage(tabId: string, text: string): void;
  removeQueuedMessage(tabId: string, id: string): void;
  promoteQueuedMessage(tabId: string, id: string): void;
  setTabQuote(tabId: string, quote: TabState["quote"]): void;
  addPendingImages(tabId: string, files: FileList | File[]): Promise<void>;
  removePendingImage(tabId: string, key: string): void;
  addPendingFiles(tabId: string, files: FileList | File[]): Promise<void>;
  removePendingFile(tabId: string, key: string): void;
  runOcrOnFile(tabId: string, file: File): Promise<void>;
  summarizeConversationNow(conversationId: string): Promise<void>;
  speakMessage(tabId: string, conversationId: string, messageIndex: number): Promise<void>;
  stopSpeech(): void;

  setSearchFilters(patch: Partial<SearchFilterState>): void;
  resetSearchFilters(): void;
  runSearchSummary(tabId: string, query: string): Promise<void>;
  runSearchWeb(tabId: string, query: string): Promise<void>;

  setInsightsPlatform(platform: ChatPlatform | "all"): void;
  setInsightsRange(range: InsightsRange): void;

  setSettingsGroup(group: SettingsGroup): void;
  updateSettings(updater: (prev: AppSettings) => AppSettings): Promise<void>;
  setTheme(theme: ThemeMode): Promise<void>;
  setAccent(accent: AccentTone): Promise<void>;
  updateWallpaper(patch: Partial<WallpaperSettings>): Promise<void>;
  toggleNativeWallpaperQuick(): Promise<void>;
  uploadWallpapers(files: FileList | File[]): Promise<void>;
  deleteCustomWallpaper(id: string): Promise<void>;
  refreshWallpaperLibrary(): Promise<void>;
  resetAppearance(): Promise<void>;
  setActiveProvider(providerId: string): Promise<void>;
  saveProvider(provider: ProviderConfig): Promise<void>;
  deleteProvider(providerId: string): Promise<void>;
  toggleProviderEnabled(providerId: string): Promise<void>;
  saveMemoryEntry(entry: MemoryEntry): Promise<void>;
  deleteMemoryEntry(entryId: string): Promise<void>;
  toggleMemoryEntry(entryId: string): Promise<void>;
  importHistoryFiles(files: FileList | File[]): Promise<void>;
  exportSingleConversation(id: string, format: ExportFormatChoice): Promise<void>;
  exportSelectedConversations(format: ExportFormatChoice): Promise<void>;
  exportAllBookmarks(): Promise<void>;
  exportPortableSettingsFile(): Promise<void>;
  importPortableSettingsFile(file: File): Promise<void>;
  runMobileScanSync(): Promise<void>;
  mergeIncomingLanSync(incoming: unknown): Promise<void>;
  savePromptTemplate(template: PromptTemplate): Promise<void>;
  deletePromptTemplateById(id: string): Promise<void>;

  setCommandPaletteOpen(open: boolean): void;
  toggleCommandPalette(): void;
  executePaletteItem(item: CommandPaletteItem): void;
  openModal(modal: ModalState): void;
  closeModal(): void;
  showToast(
    message: string,
    tone?: ToastTone,
    undo?: { label: string; onUndo: () => void },
  ): void;
  dismissToast(): void;

  getActiveTab(): TabState;
  getActiveProvider(): ProviderConfig | null;
  getConversationById(id: string | undefined): UniversalConversation | undefined;
  getConversationStatus(conversation: UniversalConversation | undefined): SessionStatusInfo;
}

export type AppStore = AppStoreState & AppStoreActions;

/* ------------------------------------------------------------------ */
/* Module-scoped runtime handles (non-serializable)                    */
/* ------------------------------------------------------------------ */
let activeAbort: AbortController | null = null;
let speechPlayer: SpeechPlayer | null = null;
let speechToken = 0;
let toastTimer = 0;
let autoBackupTimer = 0;
let wallpaperQueueTimer = 0;
let wallpaperThumbUrls: string[] = [];
let toastSeq = 0;
let revealSeq = 0;

function createDashboardTab(): TabState {
  return { id: DASHBOARD_TAB_ID, kind: "dashboard", title: "洞察" };
}

function createSettingsTab(): TabState {
  return { id: SETTINGS_TAB_ID, kind: "settings", title: "设置" };
}

function syncAutoBackupTimer(settings: AppSettings): void {
  if (autoBackupTimer) {
    window.clearInterval(autoBackupTimer);
    autoBackupTimer = 0;
  }
  const minutes = Number(settings.autoBackupIntervalMin ?? 0);
  if (!isTauriRuntime() || !Number.isFinite(minutes) || minutes <= 0) return;
  autoBackupTimer = window.setInterval(() => {
    void tauriInvoke("auto_backup").catch(() => undefined);
  }, minutes * 60 * 1000);
}

function syncWallpaperQueueTimer(get: () => AppStore): void {
  if (wallpaperQueueTimer) {
    window.clearInterval(wallpaperQueueTimer);
    wallpaperQueueTimer = 0;
  }
  const wp = get().settings.appearance.wallpaper;
  if (wp.mode === "off" || wp.source !== "upload" || !wp.queueEnabled || wp.queue.length < 2) {
    return;
  }
  const ms = Math.max(1, wp.queueDurationMin) * 60 * 1000;
  wallpaperQueueTimer = window.setInterval(() => {
    const current = get().settings.appearance.wallpaper;
    if (!current.queueEnabled || current.queue.length < 2) return;
    const nextIdx = nextQueueIndex(current.queueIndex, current.queue.length);
    const nextId = current.queue[nextIdx];
    if (!nextId) return;
    void get().updateWallpaper({ queueIndex: nextIdx, imageId: nextId, source: "upload" });
  }, ms);
}

function buildHistoryChatMessages(
  conversation: UniversalConversation,
  upToIndex: number,
  inheritMode?: UniversalConversation["inheritMode"],
): ChatMessage[] {
  const slice = conversation.messages.slice(0, upToIndex);
  const relevant = slice.filter(
    (m) => (m.role === "user" || m.role === "assistant") && m.content.trim().length > 0,
  );
  const limited = inheritMode === "recent10" ? relevant.slice(-10) : relevant;
  return limited.map((m) => ({
    role: m.role === "assistant" ? "assistant" : "user",
    content: m.content,
  }));
}

async function bootStep(name: string, fn: () => Promise<void> | void): Promise<void> {
  let timer = 0;
  const timeout = new Promise<void>((resolve) => {
    timer = window.setTimeout(() => {
      console.warn(`[boot] ${name} 超时（8000ms），跳过`);
      resolve();
    }, 8000);
  });
  try {
    await Promise.race([Promise.resolve().then(fn), timeout]);
  } catch (error) {
    console.error(`[boot] ${name} 失败：`, error);
  } finally {
    window.clearTimeout(timer);
  }
}

const initialSettings = loadInitialSettings();
const initialShell = resolveInitialShell();
const initialTheme = resolveThemeValue(initialSettings.theme);
const initialTab = createDashboardTab();

export const useAppStore = create<AppStore>((set, get) => ({
  booted: false,
  licensed: !isTauriRuntime(),
  licenseGateOpen: false,
  licenseGateError: "",
  licenseSubmitting: false,

  conversations: [],
  conversationSummaries: [],
  deletedConversations: [],
  templates: [],
  settings: initialSettings,
  usageStats: emptyUsageStats(),
  wallpaperThumbs: [],

  shell: initialShell,
  resolvedTheme: initialTheme,
  sidebarCollapsed: loadInitialSidebarCollapsed(),
  drawerOpen: false,
  sidebarSearch: "",
  selectionMode: false,
  selectedConversationIds: [],
  expandedBranchParents: [],

  tabs: [initialTab],
  activeTabId: initialTab.id,
  mobileSubView: "chats",
  settingsGroup: "appearance",
  insightsPlatform: "all",
  insightsRange: "all",
  searchFilters: { ...DEFAULT_SEARCH_FILTERS },
  revealRequest: null,

  streamingTabId: null,
  streamingConversationId: null,
  errorConversationIds: [],
  regeneratingKeys: [],
  speechActive: null,
  speechState: "idle",

  commandPaletteOpen: false,
  activeModal: null,
  toast: null,

  /* ------------------------------------------------------------------ */
  /* Boot & Lifecycle                                                    */
  /* ------------------------------------------------------------------ */
  async boot() {
    applyVisualDomAttributes(get().settings, get().resolvedTheme, get().shell);

    if (isTauriRuntime()) {
      try {
        const verdict = await verifyLicense();
        if (!verdict.ok) {
          set({
            licensed: false,
            licenseGateOpen: true,
            licenseGateError: verdict.reason === "no_license" ? "尚未激活，请输入激活码" : "授权校验未通过，请重新输入激活码",
            booted: true,
          });
          return;
        }
        set({ licensed: true, licenseGateOpen: false, licenseGateError: "" });
      } catch {
        set({
          licensed: false,
          licenseGateOpen: true,
          licenseGateError: "授权校验失败，请检查网络后重试",
          booted: true,
        });
        return;
      }
    }

    await bootStep("读取设置", async () => {
      const nativeSettings = await loadNativeSettings().catch(() => null);
      if (nativeSettings) {
        const normalized = normalizeSettings(nativeSettings);
        const resolved = resolveThemeValue(normalized.theme);
        set({ settings: normalized, resolvedTheme: resolved });
        applyVisualDomAttributes(normalized, resolved, get().shell);
      }
    });

    await bootStep("读取密钥仓", async () => {
      if (isTauriRuntime()) return;
      const vault = await loadEncryptedApiKeyVault();
      const merged = mergeApiKeysFromVault(get().settings, vault);
      set({ settings: merged });
      if (!isEncryptedVaultAvailable()) {
        get().showToast("当前浏览器不支持加密存储：API Key 只在本次打开期间有效，刷新后需重新填写。", "info");
      }
    });

    await bootStep("读取模板与用量", async () => {
      const [templates, usageStats] = await Promise.all([
        listPromptTemplates().catch(() => []),
        loadUsageStats().catch(() => emptyUsageStats()),
      ]);
      set({ templates, usageStats });
    });

    await bootStep("应用壁纸", async () => {
      await applyWallpaper(get().settings.appearance.wallpaper).catch(() => undefined);
      await get().refreshWallpaperLibrary();
      syncWallpaperQueueTimer(get);
    });

    await bootStep("清理回收站与恢复中断流", async () => {
      await purgeExpiredDeleted().catch(() => 0);
      const interrupted = await markInterruptedStreams().catch(() => 0);
      await get().reloadConversations();
      await get().reloadTrash();
      if (interrupted > 0) {
        get().showToast(`上次有 ${interrupted} 条回答生成到一半，已保留写出的部分`, "info");
      }
    });

    await bootStep("迁移旧桌面数据与清理模拟数据", async () => {
      if (isTauriRuntime()) {
        const legacy = await loadLegacyNativeSnapshot().catch(() => null);
        if (legacy && legacy.conversations.length > 0 && get().conversations.length === 0) {
          await putConversations(legacy.conversations).catch(() => undefined);
          await removeLegacyNativeSnapshot().catch(() => undefined);
          await get().reloadConversations();
        }
      }
      try {
        if (localStorage.getItem(LEGACY_MOCK_PURGE_KEY) !== "1") {
          const mocks = get().conversations.filter(isLegacyMockConversation);
          if (mocks.length > 0) {
            for (const mock of mocks) {
              await deleteConversationDb(mock.id).catch(() => undefined);
            }
            await get().reloadConversations();
          }
          localStorage.setItem(LEGACY_MOCK_PURGE_KEY, "1");
        }
      } catch {
        /* ignore */
      }
      if (isTauriRuntime()) {
        await saveNativeSettings(get().settings).catch(() => undefined);
      }
    });

    syncAutoBackupTimer(get().settings);
    set({ booted: true });
  },

  setShell(shell) {
    set({ shell, drawerOpen: false });
    applyVisualDomAttributes(get().settings, get().resolvedTheme, shell);
    refreshWallpaperTone();
  },

  syncTheme() {
    const resolved = resolveThemeValue(get().settings.theme);
    set({ resolvedTheme: resolved });
    applyVisualDomAttributes(get().settings, resolved, get().shell);
    refreshWallpaperTone();
  },

  async reloadConversations() {
    resetMemoryIndexCache();
    const [list, summaries] = await Promise.all([
      listConversations().catch(() => []),
      listConversationSummaries().catch(() => []),
    ]);
    set({
      conversations: list,
      conversationSummaries: summaries,
    });
  },

  async reloadTrash() {
    const deleted = await listDeletedConversations().catch(() => []);
    set({ deletedConversations: deleted });
  },

  /* ------------------------------------------------------------------ */
  /* License                                                             */
  /* ------------------------------------------------------------------ */
  async submitLicenseCode(code) {
    const trimmed = code.trim();
    if (!trimmed) {
      set({ licenseGateError: "请输入激活码" });
      return false;
    }
    set({ licenseSubmitting: true, licenseGateError: "" });
    try {
      const res = await activateLicense(trimmed);
      if (res.ok) {
        set({ licensed: true, licenseGateOpen: false, licenseSubmitting: false, licenseGateError: "" });
        await get().boot();
        return true;
      }
      set({ licenseGateError: activationFailureText(res.error), licenseSubmitting: false });
      return false;
    } catch (error) {
      set({ licenseGateError: describeActivateError(error), licenseSubmitting: false });
      return false;
    }
  },

  async scanSyncForLicense() {
    set({ licenseSubmitting: true, licenseGateError: "正在打开扫码…" });
    try {
      const res = await runScanSync();
      if (!res) {
        set({ licenseSubmitting: false, licenseGateError: "已取消扫码" });
        return false;
      }
      set({ licensed: true, licenseGateOpen: false, licenseSubmitting: false, licenseGateError: "" });
      await get().boot();
      return true;
    } catch (error) {
      set({
        licenseSubmitting: false,
        licenseGateError: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  },

  /* ------------------------------------------------------------------ */
  /* Navigation & Tabs                                                   */
  /* ------------------------------------------------------------------ */
  openView(kind) {
    const { tabs, shell } = get();
    if (kind === "dashboard") {
      const existing = tabs.find((t) => t.kind === "dashboard");
      if (existing) {
        set({ activeTabId: existing.id, mobileSubView: "dashboard" });
      } else {
        const dash = createDashboardTab();
        set({ tabs: [dash, ...tabs], activeTabId: dash.id, mobileSubView: "dashboard" });
      }
      return;
    }
    if (kind === "settings") {
      const existing = tabs.find((t) => t.kind === "settings");
      if (existing) {
        set({ activeTabId: existing.id, mobileSubView: "settings" });
      } else {
        const tab = createSettingsTab();
        set({ tabs: [...tabs, tab], activeTabId: tab.id, mobileSubView: "settings" });
      }
      return;
    }
    if (kind === "search") {
      get().openSearchTab();
      return;
    }
    // kind === "conversation"
    if (shell === "mobile") {
      const existingConv = tabs.find((t) => t.kind === "conversation");
      if (existingConv) {
        set({ activeTabId: existingConv.id, mobileSubView: "chats" });
      } else {
        set({ mobileSubView: "chats" });
      }
      return;
    }
    const existingConv = tabs.find((t) => t.kind === "conversation");
    if (existingConv) {
      set({ activeTabId: existingConv.id });
    } else {
      get().createDraftTab();
    }
  },

  openConversation(conversationId, revealMessageIndex) {
    const conv = get().conversations.find((c) => c.id === conversationId);
    if (!conv) return;
    const { tabs } = get();
    const existing = tabs.find((t) => t.conversationId === conversationId);
    const revealRequest =
      typeof revealMessageIndex === "number"
        ? { conversationId, messageIndex: revealMessageIndex, nonce: ++revealSeq }
        : get().revealRequest;
    if (existing) {
      set({
        activeTabId: existing.id,
        mobileSubView: "conversation",
        drawerOpen: false,
        revealRequest,
      });
      return;
    }
    const tab: TabState = {
      id: `conv-${conversationId}`,
      kind: "conversation",
      title: conversationTitle(conv),
      conversationId,
      memoryMounted: true,
    };
    set({
      tabs: [...tabs, tab],
      activeTabId: tab.id,
      mobileSubView: "conversation",
      drawerOpen: false,
      revealRequest,
    });
  },

  createDraftTab() {
    const { tabs } = get();
    const existingDraft = tabs.find((t) => t.kind === "conversation" && t.draft && !t.conversationId);
    if (existingDraft) {
      set({ activeTabId: existingDraft.id, mobileSubView: "conversation", drawerOpen: false });
      return existingDraft;
    }
    const draft: TabState = {
      id: newId("draft"),
      kind: "conversation",
      title: "新对话",
      draft: true,
      memoryMounted: true,
    };
    set({
      tabs: [...tabs, draft],
      activeTabId: draft.id,
      mobileSubView: "conversation",
      drawerOpen: false,
    });
    return draft;
  },

  activateTab(tabId) {
    const target = get().tabs.find((t) => t.id === tabId);
    if (!target) return;
    const mobileSubView: MobileSubView =
      target.kind === "dashboard"
        ? "dashboard"
        : target.kind === "settings"
          ? "settings"
          : "conversation";
    set({ activeTabId: tabId, mobileSubView });
  },

  closeTab(tabId) {
    const { tabs, activeTabId, streamingTabId } = get();
    if (tabs.length <= 1) return;
    if (streamingTabId === tabId) get().stopStreaming();
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) return;
    const nextTabs = tabs.filter((t) => t.id !== tabId);
    let nextActive = activeTabId;
    if (activeTabId === tabId) {
      const fallback = nextTabs[Math.max(0, idx - 1)] ?? nextTabs[0];
      nextActive = fallback.id;
    }
    set({ tabs: nextTabs, activeTabId: nextActive });
  },

  reorderTabs(fromId, toId) {
    if (fromId === toId) return;
    const { tabs } = get();
    const fromIdx = tabs.findIndex((t) => t.id === fromId);
    const toIdx = tabs.findIndex((t) => t.id === toId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...tabs];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    set({ tabs: next });
  },

  updateTab(tabId, patch) {
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, ...patch } : t)),
    }));
  },

  openSearchTab(query = "", autoSummary = false) {
    const trimmed = query.trim();
    const { tabs } = get();
    const existing = tabs.find((t) => t.kind === "search");
    let targetId: string;
    if (existing) {
      targetId = existing.id;
      set({
        tabs: tabs.map((t) =>
          t.id === existing.id
            ? {
                ...t,
                searchQuery: trimmed || t.searchQuery || "",
                title: trimmed ? `搜索：${trimmed.slice(0, 14)}` : "检索",
              }
            : t,
        ),
        activeTabId: existing.id,
        drawerOpen: false,
      });
    } else {
      const tab: TabState = {
        id: newId("search"),
        kind: "search",
        title: trimmed ? `搜索：${trimmed.slice(0, 14)}` : "检索",
        searchQuery: trimmed,
      };
      targetId = tab.id;
      set({
        tabs: [...tabs, tab],
        activeTabId: tab.id,
        drawerOpen: false,
      });
    }
    if (autoSummary && trimmed) {
      void get().runSearchSummary(targetId, trimmed);
    }
  },

  clearRevealRequest() {
    set({ revealRequest: null });
  },

  setMobileSubView(view) {
    if (view === "dashboard") {
      get().openView("dashboard");
      return;
    }
    if (view === "settings") {
      get().openView("settings");
      return;
    }
    set({ mobileSubView: view });
  },

  /* ------------------------------------------------------------------ */
  /* Sidebar & Selection                                                 */
  /* ------------------------------------------------------------------ */
  toggleSidebarCollapsed() {
    const next = !get().sidebarCollapsed;
    saveSidebarCollapsed(next);
    set({ sidebarCollapsed: next });
  },

  setDrawerOpen(open) {
    set({ drawerOpen: open });
  },

  setSidebarSearch(query) {
    set({ sidebarSearch: query });
  },

  setSelectionMode(force) {
    const next = force ?? !get().selectionMode;
    set({
      selectionMode: next,
      selectedConversationIds: next ? get().selectedConversationIds : [],
    });
  },

  toggleSelectConversation(id) {
    set((state) => {
      const exists = state.selectedConversationIds.includes(id);
      return {
        selectedConversationIds: exists
          ? state.selectedConversationIds.filter((item) => item !== id)
          : [...state.selectedConversationIds, id],
      };
    });
  },

  selectAllVisibleConversations(ids) {
    set((state) => {
      const allSelected =
        ids.length > 0 && ids.every((id) => state.selectedConversationIds.includes(id));
      return {
        selectedConversationIds: allSelected
          ? state.selectedConversationIds.filter((id) => !ids.includes(id))
          : [...new Set([...state.selectedConversationIds, ...ids])],
      };
    });
  },

  toggleBranchExpanded(parentId) {
    set((state) => {
      const exists = state.expandedBranchParents.includes(parentId);
      return {
        expandedBranchParents: exists
          ? state.expandedBranchParents.filter((id) => id !== parentId)
          : [...state.expandedBranchParents, parentId],
      };
    });
  },

  expandBranch(parentId) {
    if (!parentId) return;
    set((state) =>
      state.expandedBranchParents.includes(parentId)
        ? state
        : { expandedBranchParents: [...state.expandedBranchParents, parentId] },
    );
  },

  /* ------------------------------------------------------------------ */
  /* Conversation CRUD / Trash / Fork / Bookmarks                        */
  /* ------------------------------------------------------------------ */
  async togglePinConversation(id) {
    const conv = get().conversations.find((c) => c.id === id);
    if (!conv) return;
    const updated: UniversalConversation = { ...conv, pinned: !conv.pinned };
    await putConversation(updated);
    set((state) => ({
      conversations: state.conversations.map((c) => (c.id === id ? updated : c)),
    }));
    get().showToast(updated.pinned ? "已置顶对话" : "已取消置顶", "success");
  },

  async renameConversation(id, title) {
    const trimmed = title.trim();
    const conv = get().conversations.find((c) => c.id === id);
    if (!conv || !trimmed) return;
    const updated: UniversalConversation = { ...conv, title: trimmed, updatedAt: Date.now() };
    await putConversation(updated);
    set((state) => ({
      conversations: state.conversations.map((c) => (c.id === id ? updated : c)),
      tabs: state.tabs.map((t) => (t.conversationId === id ? { ...t, title: trimmed } : t)),
    }));
  },

  async softDeleteConversation(id) {
    await softDeleteConversationDb(id);
    const openTab = get().tabs.find((t) => t.conversationId === id);
    if (openTab && get().tabs.length > 1) {
      get().closeTab(openTab.id);
    }
    await get().reloadConversations();
    await get().reloadTrash();
    get().showToast("已移入回收站（保留 3 天）", "info", {
      label: "撤销",
      onUndo: () => {
        void get().restoreFromTrash(id);
      },
    });
  },

  async batchSoftDeleteSelected() {
    const ids = [...get().selectedConversationIds];
    if (ids.length === 0) return;
    for (const id of ids) {
      await softDeleteConversationDb(id);
      const openTab = get().tabs.find((t) => t.conversationId === id);
      if (openTab && get().tabs.length > 1) get().closeTab(openTab.id);
    }
    set({ selectionMode: false, selectedConversationIds: [] });
    await get().reloadConversations();
    await get().reloadTrash();
    get().showToast(`已将 ${ids.length} 条对话移入回收站`, "info", {
      label: "撤销",
      onUndo: () => {
        void (async () => {
          for (const id of ids) await restoreConversation(id);
          await get().reloadConversations();
          await get().reloadTrash();
          get().showToast(`已恢复 ${ids.length} 条对话`, "success");
        })();
      },
    });
  },

  async restoreFromTrash(id) {
    await restoreConversation(id);
    await get().reloadConversations();
    await get().reloadTrash();
    get().showToast("已恢复对话", "success");
  },

  async purgeFromTrash(id) {
    await purgeConversation(id);
    await get().reloadTrash();
    get().showToast("已永久删除", "info");
  },

  async emptyTrash() {
    const items = [...get().deletedConversations];
    for (const item of items) {
      await purgeConversation(item.id);
    }
    await get().reloadTrash();
    get().showToast("已清空回收站", "success");
  },

  async updateConversationParams(id, patch) {
    const conv = get().conversations.find((c) => c.id === id);
    if (!conv) return;
    const updated: UniversalConversation = {
      ...conv,
      params: patch.params,
      systemPrompt: patch.systemPrompt?.trim() || undefined,
      updatedAt: Date.now(),
    };
    await putConversation(updated);
    set((state) => ({
      conversations: state.conversations.map((c) => (c.id === id ? updated : c)),
    }));
    get().showToast("已保存本对话参数", "success");
  },

  async forkConversation(sourceId, messageIndex, mode) {
    const source = get().conversations.find((c) => c.id === sourceId);
    if (!source) return;
    const branch = buildBranchConversation(source, messageIndex, mode, Date.now());
    await putConversation(branch);
    await get().reloadConversations();
    get().expandBranch(sourceId);
    get().openConversation(branch.id);
    get().showToast("已创建新分支对话", "success");
  },

  async toggleStarMessage(conversationId, messageIndex) {
    const conv = get().conversations.find((c) => c.id === conversationId);
    if (!conv) return;
    const res = toggleMessageStar(conv, messageIndex);
    if (!res) return;
    await putConversation(res.conversation);
    set((state) => ({
      conversations: state.conversations.map((c) =>
        c.id === conversationId ? res.conversation : c,
      ),
    }));
    get().showToast(res.starred ? "已加入精选摘录" : "已取消星标", "success");
  },

  async deleteMessagePair(conversationId, messageIndex) {
    const conv = get().conversations.find((c) => c.id === conversationId);
    if (!conv) return;
    const range = messagePairRange(conv.messages, messageIndex);
    if (!range) return;
    const nextMessages = removeMessages(conv.messages, { kind: "range", range });
    const updated: UniversalConversation = {
      ...conv,
      messages: nextMessages,
      updatedAt: Date.now(),
    };
    await putConversation(updated);
    set((state) => ({
      conversations: state.conversations.map((c) => (c.id === conversationId ? updated : c)),
    }));
    get().showToast("已删除消息", "info");
  },

  async deleteMessagesExact(conversationId, indexes) {
    const conv = get().conversations.find((c) => c.id === conversationId);
    if (!conv || indexes.length === 0) return;
    const nextMessages = removeMessages(conv.messages, { kind: "exact", indexes });
    const updated: UniversalConversation = {
      ...conv,
      messages: nextMessages,
      updatedAt: Date.now(),
    };
    await putConversation(updated);
    set((state) => ({
      conversations: state.conversations.map((c) => (c.id === conversationId ? updated : c)),
    }));
    get().showToast(`已删除 ${indexes.length} 条消息`, "info");
  },

  async switchMessageVariant(conversationId, messageIndex, delta) {
    const conv = get().conversations.find((c) => c.id === conversationId);
    if (!conv) return;
    const target = conv.messages[messageIndex];
    if (!target?.alternatives || target.alternatives.length < 2) return;
    const total = target.alternatives.length;
    const current = target.activeVariant ?? total - 1;
    const nextIndex = (current + delta + total) % total;
    const chosen = target.alternatives[nextIndex];
    if (!chosen) return;
    const nextMessages = conv.messages.map((m, idx) =>
      idx === messageIndex
        ? { ...m, content: chosen.content, model: chosen.model ?? m.model, activeVariant: nextIndex }
        : m,
    );
    const updated: UniversalConversation = { ...conv, messages: nextMessages, updatedAt: Date.now() };
    await putConversation(updated);
    set((state) => ({
      conversations: state.conversations.map((c) => (c.id === conversationId ? updated : c)),
    }));
  },

  /* ------------------------------------------------------------------ */
  /* Chat / Streaming / Composer / Queue / Attachments / OCR / TTS       */
  /* ------------------------------------------------------------------ */
  async sendMessage(tabId, overrideText) {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;

    const rawText = (overrideText ?? tab.inputDraft ?? "").trim();
    const pendingImages = tab.pendingImages ?? [];
    const pendingFiles = tab.pendingFiles ?? [];
    if (!rawText && pendingImages.length === 0 && pendingFiles.length === 0) return;

    if (get().streamingTabId) {
      if (get().streamingTabId === tabId && rawText) {
        get().enqueueMessage(tabId, rawText);
        get().updateTab(tabId, { inputDraft: "" });
      } else {
        get().showToast("当前已有对话正在生成，请稍候或先停止生成", "info");
      }
      return;
    }

    const provider = get().getActiveProvider();
    if (!provider || !provider.apiKey.trim()) {
      get().showToast("请先在设置中配置并启用模型 API Key", "error");
      get().openView("settings");
      get().setSettingsGroup("model");
      return;
    }

    const quotePrefix = tab.quote ? buildQuoteBlock(tab.quote.text) : "";
    const composedText = composePromptWithFiles(`${quotePrefix}${rawText}`, pendingFiles);
    const now = Date.now();

    // Persist pending images into attachment IDB
    for (const img of pendingImages) {
      const resp = await fetch(img.dataUrl).catch(() => null);
      if (resp) {
        const blob = await resp.blob();
        await putAttachment({
          key: img.key,
          name: img.name,
          size: img.size,
          mime: img.mime,
          createdAt: now,
          blob,
        }).catch(() => undefined);
      }
    }

    const userMessage: UniversalMessage = {
      id: newId("msg"),
      role: "user",
      content: composedText || (pendingImages.length ? "[图片]" : ""),
      createdAt: now,
      source: "api",
      ...(pendingImages.length > 0
        ? {
            attachments: pendingImages.map((img) => ({
              name: img.name,
              size: img.size,
              key: img.key,
              mime: img.mime,
              kind: "image" as const,
            })),
          }
        : {}),
      ...(pendingFiles.length > 0
        ? {
            files: pendingFiles.map((f) => ({
              name: f.name,
              size: f.size,
              chars: f.chars,
              clipped: f.clipped,
            })),
          }
        : {}),
    };

    const assistantMessageId = newId("msg");
    const assistantMessage: UniversalMessage = {
      id: assistantMessageId,
      role: "assistant",
      content: "",
      createdAt: now + 1,
      source: "api",
      model: provider.model,
      providerName: provider.alias,
      streamState: "streaming",
    };

    let conv = tab.conversationId
      ? get().conversations.find((c) => c.id === tab.conversationId)
      : undefined;

    if (!conv) {
      const titleSource = rawText || pendingFiles[0]?.name || pendingImages[0]?.name || "新对话";
      conv = {
        id: newId("chat"),
        title: titleSource.replace(/\s+/g, " ").trim().slice(0, 42) || "新对话",
        platform: provider.preset === "kimi" ? "kimi" : "deepseek",
        source: "api",
        model: provider.model,
        messages: [userMessage, assistantMessage],
        createdAt: now,
        updatedAt: now,
      };
    } else {
      conv = {
        ...conv,
        model: provider.model,
        messages: [...conv.messages, userMessage, assistantMessage],
        updatedAt: now,
      };
    }

    const convId = conv.id;
    // Clear composer draft & attach conv to tab
    set((state) => {
      const exists = state.conversations.some((c) => c.id === convId);
      const nextConvs = exists
        ? state.conversations.map((c) => (c.id === convId ? conv! : c))
        : [conv!, ...state.conversations];
      return {
        conversations: nextConvs,
        tabs: state.tabs.map((t) =>
          t.id === tabId
            ? {
                ...t,
                conversationId: convId,
                draft: false,
                title: conversationTitle(conv!),
                inputDraft: "",
                quote: undefined,
                pendingImages: [],
                pendingFiles: [],
              }
            : t,
        ),
        streamingTabId: tabId,
        streamingConversationId: convId,
        errorConversationIds: state.errorConversationIds.filter((id) => id !== convId),
      };
    });

    await putConversation(conv).catch(() => undefined);

    // Build request context
    const settings = get().settings;
    const memoryMounted = tab.memoryMounted !== false;
    const memoryRefs = memoryMounted
      ? retrieveMemory(rawText || composedText, get().conversations, convId)
      : [];
    const memoryPrompt = memoryRefs.length > 0 ? buildMemorySystemPrompt(memoryRefs) : "";
    const selectedEntries = selectMemoryEntries(settings.memoryEntries, rawText || composedText);
    const beforeEntries = buildMemoryEntriesBefore(selectedEntries.before);
    const afterEntries = buildMemoryEntriesAfter(selectedEntries.after);
    const combinedMemoryBefore = [beforeEntries, memoryPrompt].filter(Boolean).join("\n\n");
    const summaryPrompt = buildSummaryInsertion(
      conv.messages.slice(0, -2),
      conv.summaries,
    );
    const effectiveParams = resolveModelParameters(provider, conv.params);
    const historyMessages = buildHistoryChatMessages(conv, conv.messages.length - 2, conv.inheritMode);
    const userContent = buildUserContentParts(composedText, pendingImages);
    const composed = composeRequestMessages({
      history: historyMessages,
      userContent,
      memoryPrompt: combinedMemoryBefore,
      memoryAfterPrompt: afterEntries,
      summaryPrompt,
      systemPrompt: conv.systemPrompt,
      contextTokens: effectiveParams.contextTokens,
    });

    const controller = new AbortController();
    activeAbort = controller;

    const official = isDeepSeekEndpoint(provider.baseUrl);
    const webSearchEnabled =
      official && (tab.webSearch ?? settings.capabilities.webSearch);
    const thinkingEnabled =
      official && modelSupportsThinking(provider.model) && tab.thinking !== false;

    const patchAssistant = (patch: Partial<UniversalMessage>) => {
      set((state) => ({
        conversations: state.conversations.map((c) => {
          if (c.id !== convId) return c;
          return {
            ...c,
            messages: c.messages.map((m) =>
              m.id === assistantMessageId ? { ...m, ...patch } : m,
            ),
            updatedAt: Date.now(),
          };
        }),
      }));
    };

    if (memoryRefs.length > 0) {
      patchAssistant({ memoryRefs });
    }

    let lastUsage: TokenUsage | undefined;
    try {
      const result = await streamChat(
        {
          baseUrl: provider.baseUrl,
          apiKey: provider.apiKey,
          model: provider.model,
          ...effectiveParams,
        },
        composed.messages,
        { webSearch: webSearchEnabled, thinking: thinkingEnabled },
        {
          onDelta(full) {
            patchAssistant({ content: full });
          },
          onThinking(thinking) {
            patchAssistant({ thinking });
          },
          onSources(sources) {
            patchAssistant({ sources });
          },
          onSteps(toolSteps) {
            patchAssistant({ toolSteps });
          },
          onUsage(usage) {
            lastUsage = usage;
          },
        },
        controller.signal,
      );

      const terminal =
        result.finishReason === "length"
          ? "length"
          : result.finishReason === "content_filter"
            ? "content_filter"
            : !result.content.trim()
              ? "empty"
              : undefined;

      patchAssistant({
        content: result.content,
        thinking: result.thinking || undefined,
        sources: result.sources.length > 0 ? result.sources : undefined,
        toolSteps: result.toolSteps.length > 0 ? result.toolSteps : undefined,
        usage: result.usage ?? lastUsage,
        terminal,
        streamState: undefined,
      });

      const finalUsage = result.usage ?? lastUsage;
      if (finalUsage) {
        const nextUsage = accumulateUsage(
          get().usageStats,
          finalUsage,
          provider.model,
          localDateKey(Date.now()),
        );
        set({ usageStats: nextUsage });
        void saveUsageStats(nextUsage).catch(() => undefined);
      }
    } catch (error) {
      const aborted = controller.signal.aborted;
      const currentConv = get().conversations.find((c) => c.id === convId);
      const currentMsg = currentConv?.messages.find((m) => m.id === assistantMessageId);
      const partial = currentMsg?.content ?? "";
      if (aborted) {
        patchAssistant({
          content: partial,
          streamState: undefined,
        });
      } else {
        const errMsg = apiErrorText(error);
        patchAssistant({
          content: partial || `（请求失败：${errMsg}）`,
          streamState: undefined,
        });
        set((state) => ({
          errorConversationIds: [...new Set([...state.errorConversationIds, convId])],
        }));
        get().showToast(errMsg, "error");
      }
    } finally {
      activeAbort = null;
      set({ streamingTabId: null, streamingConversationId: null });
      const latestConv = get().conversations.find((c) => c.id === convId);
      if (latestConv) {
        await putConversation(latestConv).catch(() => undefined);
        // Auto-read latest assistant response if enabled
        if (
          get().settings.capabilities.autoRead &&
          get().activeTabId === tabId &&
          latestConv.messages.at(-1)?.content.trim()
        ) {
          void get().speakMessage(tabId, convId, latestConv.messages.length - 1);
        }
        // Auto-summary if enabled and not frozen
        if (
          get().settings.capabilities.autoSummary &&
          !get().settings.capabilities.summaryFrozen &&
          planSummary(latestConv.messages, latestConv.summaries)
        ) {
          void get().summarizeConversationNow(convId);
        }
      }
      // Drain queued messages if any
      const currentTab = get().tabs.find((t) => t.id === tabId);
      if (currentTab?.queue?.length) {
        const { next, rest } = dequeueSend(currentTab.queue);
        get().updateTab(tabId, { queue: rest });
        if (next) {
          window.setTimeout(() => {
            void get().sendMessage(tabId, next.text);
          }, 60);
        }
      }
    }
  },

  stopStreaming() {
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
  },

  async continueGeneration(tabId, messageIndex) {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab?.conversationId) return;
    if (get().streamingTabId) {
      get().showToast("当前已有对话正在生成", "info");
      return;
    }
    const conv = get().conversations.find((c) => c.id === tab.conversationId);
    const target = conv?.messages[messageIndex];
    if (!conv || !target || target.role !== "assistant") return;
    const provider = get().getActiveProvider();
    if (!provider || !provider.apiKey.trim()) {
      get().showToast("请先配置并启用模型 API Key", "error");
      return;
    }

    const baseContent = target.content;
    const effectiveParams = resolveModelParameters(provider, conv.params);
    const history = buildHistoryChatMessages(conv, messageIndex, conv.inheritMode);
    const composed = composeRequestMessages({
      history: [...history, { role: "assistant", content: baseContent }],
      userContent: "请接着上面未说完的内容继续输出，不要重复已写过的部分。",
      systemPrompt: conv.systemPrompt,
      contextTokens: effectiveParams.contextTokens,
    });

    const controller = new AbortController();
    activeAbort = controller;
    set({ streamingTabId: tabId, streamingConversationId: conv.id });

    const patchTarget = (patch: Partial<UniversalMessage>) => {
      set((state) => ({
        conversations: state.conversations.map((c) =>
          c.id === conv.id
            ? {
                ...c,
                messages: c.messages.map((m, idx) =>
                  idx === messageIndex ? { ...m, ...patch } : m,
                ),
                updatedAt: Date.now(),
              }
            : c,
        ),
      }));
    };

    patchTarget({ streamState: "streaming", terminal: undefined });
    try {
      const result = await streamChat(
        {
          baseUrl: provider.baseUrl,
          apiKey: provider.apiKey,
          model: provider.model,
          ...effectiveParams,
        },
        composed.messages,
        { thinking: false },
        {
          onDelta(full) {
            patchTarget({ content: `${baseContent}${full}` });
          },
        },
        controller.signal,
      );
      patchTarget({
        content: `${baseContent}${result.content}`,
        streamState: undefined,
        terminal: result.finishReason === "length" ? "length" : undefined,
      });
    } catch (error) {
      patchTarget({ streamState: undefined });
      if (!controller.signal.aborted) {
        get().showToast(apiErrorText(error), "error");
      }
    } finally {
      activeAbort = null;
      set({ streamingTabId: null, streamingConversationId: null });
      const latest = get().conversations.find((c) => c.id === conv.id);
      if (latest) await putConversation(latest).catch(() => undefined);
    }
  },

  async regenerateMessage(tabId, messageIndex) {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab?.conversationId) return;
    const key = `${tabId}:${messageIndex}`;
    if (get().streamingTabId || get().regeneratingKeys.includes(key)) return;
    const conv = get().conversations.find((c) => c.id === tab.conversationId);
    const target = conv?.messages[messageIndex];
    if (!conv || !target || target.role !== "assistant") return;
    const provider = get().getActiveProvider();
    if (!provider || !provider.apiKey.trim()) {
      get().showToast("请先配置并启用模型 API Key", "error");
      return;
    }

    const existingAlts =
      target.alternatives && target.alternatives.length > 0
        ? [...target.alternatives]
        : [
            {
              id: target.id,
              content: target.content,
              createdAt: target.createdAt,
              model: target.model,
            },
          ];

    const prevUserIndex = (() => {
      for (let i = messageIndex - 1; i >= 0; i -= 1) {
        if (conv.messages[i].role === "user") return i;
      }
      return -1;
    })();
    if (prevUserIndex < 0) return;

    const history = buildHistoryChatMessages(conv, prevUserIndex, conv.inheritMode);
    const userPrompt = conv.messages[prevUserIndex].content;
    const effectiveParams = resolveModelParameters(provider, conv.params);
    const composed = composeRequestMessages({
      history,
      userContent: userPrompt,
      systemPrompt: conv.systemPrompt,
      contextTokens: effectiveParams.contextTokens,
    });

    const controller = new AbortController();
    activeAbort = controller;
    set((state) => ({
      streamingTabId: tabId,
      streamingConversationId: conv.id,
      regeneratingKeys: [...state.regeneratingKeys, key],
    }));

    const patchTarget = (patch: Partial<UniversalMessage>) => {
      set((state) => ({
        conversations: state.conversations.map((c) =>
          c.id === conv.id
            ? {
                ...c,
                messages: c.messages.map((m, idx) =>
                  idx === messageIndex ? { ...m, ...patch } : m,
                ),
                updatedAt: Date.now(),
              }
            : c,
        ),
      }));
    };

    patchTarget({ content: "", thinking: undefined, streamState: "streaming", terminal: undefined });
    try {
      const official = isDeepSeekEndpoint(provider.baseUrl);
      const result = await streamChat(
        {
          baseUrl: provider.baseUrl,
          apiKey: provider.apiKey,
          model: provider.model,
          ...effectiveParams,
        },
        composed.messages,
        {
          webSearch: official && (tab.webSearch ?? get().settings.capabilities.webSearch),
          thinking: official && modelSupportsThinking(provider.model) && tab.thinking !== false,
        },
        {
          onDelta(full) {
            patchTarget({ content: full });
          },
          onThinking(thinking) {
            patchTarget({ thinking });
          },
        },
        controller.signal,
      );
      const nextAlts = [
        ...existingAlts,
        {
          id: newId("alt"),
          content: result.content,
          createdAt: Date.now(),
          model: provider.model,
        },
      ];
      patchTarget({
        content: result.content,
        thinking: result.thinking || undefined,
        alternatives: nextAlts,
        activeVariant: nextAlts.length - 1,
        model: provider.model,
        providerName: provider.alias,
        streamState: undefined,
      });
    } catch (error) {
      patchTarget({
        content: existingAlts[existingAlts.length - 1]?.content ?? target.content,
        streamState: undefined,
      });
      if (!controller.signal.aborted) {
        get().showToast(apiErrorText(error), "error");
      }
    } finally {
      activeAbort = null;
      set((state) => ({
        streamingTabId: null,
        streamingConversationId: null,
        regeneratingKeys: state.regeneratingKeys.filter((k) => k !== key),
      }));
      const latest = get().conversations.find((c) => c.id === conv.id);
      if (latest) await putConversation(latest).catch(() => undefined);
    }
  },

  async editAndResendMessage(tabId, messageIndex, newContent) {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab?.conversationId) return;
    if (get().streamingTabId) {
      get().showToast("当前已有对话正在生成，请稍候或先停止生成", "info");
      return;
    }
    const conv = get().conversations.find((c) => c.id === tab.conversationId);
    if (!conv) return;

    const provider = get().getActiveProvider();
    if (!provider || !provider.apiKey.trim()) {
      get().showToast("请先在设置中配置并启用模型 API Key", "error");
      return;
    }

    const now = Date.now();
    const assistantMessageId = newId("msg");
    const prepared = prepareEditAndResend(conv, messageIndex, newContent, {
      now,
      assistantMessageId,
      model: provider.model,
      providerName: provider.alias,
    });
    if (!prepared.ok) {
      get().showToast(prepared.error, "error");
      return;
    }

    const convId = conv.id;
    const nextConv = prepared.nextConversation;

    set((state) => ({
      conversations: state.conversations.map((c) => (c.id === convId ? nextConv : c)),
      streamingTabId: tabId,
      streamingConversationId: convId,
      errorConversationIds: state.errorConversationIds.filter((id) => id !== convId),
    }));
    await putConversation(nextConv).catch(() => undefined);

    const settings = get().settings;
    const memoryMounted = tab.memoryMounted !== false;
    const trimmedPrompt = prepared.updatedUserMessage.content;
    const memoryRefs = memoryMounted
      ? retrieveMemory(trimmedPrompt, get().conversations, convId)
      : [];
    const memoryPrompt = memoryRefs.length > 0 ? buildMemorySystemPrompt(memoryRefs) : "";
    const selectedEntries = selectMemoryEntries(settings.memoryEntries, trimmedPrompt);
    const beforeEntries = buildMemoryEntriesBefore(selectedEntries.before);
    const afterEntries = buildMemoryEntriesAfter(selectedEntries.after);
    const combinedMemoryBefore = [beforeEntries, memoryPrompt].filter(Boolean).join("\n\n");
    const summaryPrompt = buildSummaryInsertion(
      nextConv.messages.slice(0, messageIndex),
      nextConv.summaries,
    );
    const effectiveParams = resolveModelParameters(provider, nextConv.params);
    const historyMessages = buildHistoryChatMessages(
      nextConv,
      messageIndex,
      nextConv.inheritMode,
    );
    const composed = composeRequestMessages({
      history: historyMessages,
      userContent: trimmedPrompt,
      memoryPrompt: combinedMemoryBefore,
      memoryAfterPrompt: afterEntries,
      summaryPrompt,
      systemPrompt: nextConv.systemPrompt,
      contextTokens: effectiveParams.contextTokens,
    });

    const controller = new AbortController();
    activeAbort = controller;

    const official = isDeepSeekEndpoint(provider.baseUrl);
    const webSearchEnabled =
      official && (tab.webSearch ?? settings.capabilities.webSearch);
    const thinkingEnabled =
      official && modelSupportsThinking(provider.model) && tab.thinking !== false;

    const patchAssistant = (patch: Partial<UniversalMessage>) => {
      set((state) => ({
        conversations: state.conversations.map((c) =>
          c.id === convId
            ? {
                ...c,
                messages: c.messages.map((m) =>
                  m.id === assistantMessageId ? { ...m, ...patch } : m,
                ),
                updatedAt: Date.now(),
              }
            : c,
        ),
      }));
    };

    if (memoryRefs.length > 0) {
      patchAssistant({ memoryRefs });
    }

    let lastUsage: TokenUsage | undefined;
    try {
      const result = await streamChat(
        {
          baseUrl: provider.baseUrl,
          apiKey: provider.apiKey,
          model: provider.model,
          ...effectiveParams,
        },
        composed.messages,
        { webSearch: webSearchEnabled, thinking: thinkingEnabled },
        {
          onDelta(full) {
            patchAssistant({ content: full });
          },
          onThinking(thinking) {
            patchAssistant({ thinking });
          },
          onSources(sources) {
            patchAssistant({ sources });
          },
          onSteps(toolSteps) {
            patchAssistant({ toolSteps });
          },
          onUsage(usage) {
            lastUsage = usage;
          },
        },
        controller.signal,
      );

      const terminal =
        result.finishReason === "length"
          ? "length"
          : result.finishReason === "content_filter"
            ? "content_filter"
            : !result.content.trim()
              ? "empty"
              : undefined;

      patchAssistant({
        content: result.content,
        thinking: result.thinking || undefined,
        sources: result.sources.length > 0 ? result.sources : undefined,
        toolSteps: result.toolSteps.length > 0 ? result.toolSteps : undefined,
        usage: result.usage ?? lastUsage,
        terminal,
        streamState: undefined,
      });

      const finalUsage = result.usage ?? lastUsage;
      if (finalUsage) {
        const nextUsage = accumulateUsage(
          get().usageStats,
          finalUsage,
          provider.model,
          localDateKey(Date.now()),
        );
        set({ usageStats: nextUsage });
        void saveUsageStats(nextUsage).catch(() => undefined);
      }
    } catch (error) {
      const aborted = controller.signal.aborted;
      const currentConv = get().conversations.find((c) => c.id === convId);
      const currentMsg = currentConv?.messages.find((m) => m.id === assistantMessageId);
      const partial = currentMsg?.content ?? "";
      if (aborted) {
        patchAssistant({ content: partial, streamState: undefined });
      } else {
        const errMsg = apiErrorText(error);
        patchAssistant({
          content: partial || `（请求失败：${errMsg}）`,
          streamState: undefined,
        });
        set((state) => ({
          errorConversationIds: [...new Set([...state.errorConversationIds, convId])],
        }));
        get().showToast(errMsg, "error");
      }
    } finally {
      activeAbort = null;
      set({ streamingTabId: null, streamingConversationId: null });
      const latestConv = get().conversations.find((c) => c.id === convId);
      if (latestConv) await putConversation(latestConv).catch(() => undefined);
    }
  },

  async regenerateWithInstruction(tabId, messageIndex, instruction) {
    const cleanInstruction = instruction.trim();
    if (!cleanInstruction) {
      await get().regenerateMessage(tabId, messageIndex);
      return;
    }
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab?.conversationId) return;
    const key = `${tabId}:${messageIndex}`;
    if (get().streamingTabId || get().regeneratingKeys.includes(key)) return;
    const conv = get().conversations.find((c) => c.id === tab.conversationId);
    const target = conv?.messages[messageIndex];
    if (!conv || !target || target.role !== "assistant") return;
    const provider = get().getActiveProvider();
    if (!provider || !provider.apiKey.trim()) {
      get().showToast("请先配置并启用模型 API Key", "error");
      return;
    }

    const existingAlts = seedMessageAlternatives(target);
    const prevUserIndex = (() => {
      for (let i = messageIndex - 1; i >= 0; i -= 1) {
        if (conv.messages[i].role === "user") return i;
      }
      return -1;
    })();
    if (prevUserIndex < 0) return;

    const history = buildHistoryChatMessages(conv, prevUserIndex, conv.inheritMode);
    const previousAnswer = target.content;
    const userPrompt = conv.messages[prevUserIndex].content;
    const effectiveParams = resolveModelParameters(provider, conv.params);
    const composed = composeRequestMessages({
      history: [
        ...history,
        { role: "user", content: userPrompt },
        { role: "assistant", content: previousAnswer },
      ],
      userContent: cleanInstruction,
      systemPrompt: conv.systemPrompt,
      contextTokens: effectiveParams.contextTokens,
    });

    const controller = new AbortController();
    activeAbort = controller;
    set((state) => ({
      streamingTabId: tabId,
      streamingConversationId: conv.id,
      regeneratingKeys: [...state.regeneratingKeys, key],
    }));

    const patchTarget = (patch: Partial<UniversalMessage>) => {
      set((state) => ({
        conversations: state.conversations.map((c) =>
          c.id === conv.id
            ? {
                ...c,
                messages: c.messages.map((m, idx) =>
                  idx === messageIndex ? { ...m, ...patch } : m,
                ),
                updatedAt: Date.now(),
              }
            : c,
        ),
      }));
    };

    patchTarget({ content: "", thinking: undefined, streamState: "streaming", terminal: undefined });
    let lastUsage: TokenUsage | undefined;
    try {
      const official = isDeepSeekEndpoint(provider.baseUrl);
      const result = await streamChat(
        {
          baseUrl: provider.baseUrl,
          apiKey: provider.apiKey,
          model: provider.model,
          ...effectiveParams,
        },
        composed.messages,
        {
          webSearch: official && (tab.webSearch ?? get().settings.capabilities.webSearch),
          thinking: official && modelSupportsThinking(provider.model) && tab.thinking !== false,
        },
        {
          onDelta(full) {
            patchTarget({ content: full });
          },
          onThinking(thinking) {
            patchTarget({ thinking });
          },
          onUsage(usage) {
            lastUsage = usage;
          },
        },
        controller.signal,
      );
      const { alternatives, activeVariant } = appendMessageAlternative(existingAlts, {
        id: newId("alt"),
        content: result.content,
        createdAt: Date.now(),
        model: provider.model,
      });
      patchTarget({
        content: result.content,
        thinking: result.thinking || undefined,
        alternatives,
        activeVariant,
        model: provider.model,
        providerName: provider.alias,
        usage: result.usage ?? lastUsage,
        streamState: undefined,
      });
      const finalUsage = result.usage ?? lastUsage;
      if (finalUsage) {
        const nextUsage = accumulateUsage(
          get().usageStats,
          finalUsage,
          provider.model,
          localDateKey(Date.now()),
        );
        set({ usageStats: nextUsage });
        void saveUsageStats(nextUsage).catch(() => undefined);
      }
    } catch (error) {
      patchTarget({
        content: existingAlts[existingAlts.length - 1]?.content ?? target.content,
        streamState: undefined,
      });
      if (!controller.signal.aborted) {
        get().showToast(apiErrorText(error), "error");
      }
    } finally {
      activeAbort = null;
      set((state) => ({
        streamingTabId: null,
        streamingConversationId: null,
        regeneratingKeys: state.regeneratingKeys.filter((k) => k !== key),
      }));
      const latest = get().conversations.find((c) => c.id === conv.id);
      if (latest) await putConversation(latest).catch(() => undefined);
    }
  },

  async transcribeVoiceBlob(tabId, wavBlob) {
    const provider = get().getActiveProvider();
    if (!provider || !provider.apiKey.trim()) {
      const error = "请先在设置中配置并启用模型 API Key";
      get().showToast(error, "error");
      return { ok: false, error };
    }
    if (!isDeepSeekEndpoint(provider.baseUrl)) {
      const error = "语音转写仅支持 DeepSeek 官方接口";
      get().showToast(error, "info");
      return { ok: false, error };
    }
    try {
      const result = await transcribeAudio(
        {
          baseUrl: provider.baseUrl,
          apiKey: provider.apiKey,
          model: provider.model,
        },
        wavBlob,
      );
      const tab = get().tabs.find((t) => t.id === tabId);
      if (tab) {
        const nextDraft = appendTranscriptToDraft(tab.inputDraft, result.text);
        get().updateTab(tabId, { inputDraft: nextDraft });
      }
      get().showToast("已完成语音转写", "success");
      return { ok: true, text: result.text };
    } catch (error) {
      const message =
        error instanceof AsrError
          ? asrErrorText(error.reason)
          : error instanceof Error
            ? error.message
            : String(error);
      get().showToast(message, "error");
      return { ok: false, error: message };
    }
  },

  async organizeTranscript(tabId, text) {
    const clean = text.trim();
    if (!clean) {
      get().showToast("没有可整理的转写文本", "info");
      return;
    }
    const provider = get().getActiveProvider();
    if (!provider || !provider.apiKey.trim()) {
      get().showToast("请先配置并启用模型 API Key", "error");
      return;
    }
    get().showToast("正在整理语音要点与待办…", "info");
    try {
      const organized = await completeOnce(
        {
          baseUrl: provider.baseUrl,
          apiKey: provider.apiKey,
          model: provider.model,
        },
        [
          {
            role: "system",
            content:
              "你是一个精炼的会议与语音速记助手。请将用户的口语转写整理为结构化的 Markdown，包含：## 核心要点、## 待办事项（如无则省略）、## 关键决策或结论（如无则省略）。保持忠实原文，不编造信息。",
          },
          { role: "user", content: clean },
        ],
      );
      const tab = get().tabs.find((t) => t.id === tabId);
      const now = Date.now();
      const userMsg: UniversalMessage = {
        id: newId("msg"),
        role: "user",
        content: clean,
        createdAt: now,
        source: "api",
        origin: "asr",
      };
      const assistantMsg: UniversalMessage = {
        id: newId("msg"),
        role: "assistant",
        content: organized.trim() || "（未能整理出有效要点）",
        createdAt: now + 1,
        source: "api",
        origin: "asr",
        model: provider.model,
        providerName: provider.alias,
      };
      let conv = tab?.conversationId
        ? get().conversations.find((c) => c.id === tab.conversationId)
        : undefined;
      if (!conv) {
        const preview = clean.replace(/\s+/g, " ").slice(0, 28);
        conv = {
          id: newId("asr"),
          title: `语音速记：${preview}`,
          platform: provider.preset === "kimi" ? "kimi" : "deepseek",
          source: "api",
          model: provider.model,
          messages: [userMsg, assistantMsg],
          createdAt: now,
          updatedAt: now,
        };
      } else {
        conv = {
          ...conv,
          messages: [...conv.messages, userMsg, assistantMsg],
          updatedAt: now,
        };
      }
      await putConversation(conv);
      await get().reloadConversations();
      if (tab) {
        get().updateTab(tab.id, {
          conversationId: conv.id,
          draft: false,
          title: conversationTitle(conv),
          inputDraft: "",
        });
      }
      get().showToast("已整理成要点并写入对话", "success");
    } catch (error) {
      get().showToast(`整理失败：${apiErrorText(error)}`, "error");
    }
  },

  async savePromptTemplateFromText(title, content) {
    const cleanContent = content.trim();
    if (!cleanContent) {
      get().showToast("模板内容不能为空", "error");
      return;
    }
    const cleanTitle = title.trim() || cleanContent.replace(/\s+/g, " ").slice(0, 24);
    const template: PromptTemplate = {
      id: newId("tpl"),
      title: cleanTitle,
      content: cleanContent,
      createdAt: Date.now(),
    };
    await get().savePromptTemplate(template);
  },

  enqueueMessage(tabId, text) {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const res = enqueueSend(tab.queue, text, newId("q"), Date.now());
    if (!res.ok) {
      if (res.reason === "full") get().showToast("排队消息已达上限（10 条）", "info");
      return;
    }
    get().updateTab(tabId, { queue: res.queue });
    get().showToast(`已加入发送队列（共 ${res.queue.length} 条）`, "info");
  },

  removeQueuedMessage(tabId, id) {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    get().updateTab(tabId, { queue: removeQueuedSend(tab.queue, id) });
  },

  promoteQueuedMessage(tabId, id) {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    get().updateTab(tabId, { queue: promoteQueuedSend(tab.queue, id) });
  },

  setTabQuote(tabId, quote) {
    get().updateTab(tabId, { quote });
  },

  async addPendingImages(tabId, files) {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const provider = get().getActiveProvider();
    const reason = imageGateReason({
      providerSupports: Boolean(provider && isDeepSeekEndpoint(provider.baseUrl)),
      modelSupports: Boolean(provider && modelSupportsVision(provider.model)),
    });
    if (reason !== "ok") {
      get().showToast(imageGateText(reason), "info");
      return;
    }
    const existing = tab.pendingImages ?? [];
    const list = Array.from(files);
    const added: PendingImage[] = [];
    for (const file of list) {
      if (existing.length + added.length >= MAX_MESSAGE_IMAGES) {
        get().showToast(`单条消息最多附加 ${MAX_MESSAGE_IMAGES} 张图片`, "info");
        break;
      }
      try {
        const { pending } = await encodeImageFile(file);
        added.push(pending);
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : String(error), "error");
      }
    }
    if (added.length > 0) {
      get().updateTab(tabId, { pendingImages: [...existing, ...added] });
    }
  },

  removePendingImage(tabId, key) {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    get().updateTab(tabId, {
      pendingImages: (tab.pendingImages ?? []).filter((img) => img.key !== key),
    });
  },

  async addPendingFiles(tabId, files) {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const existing = tab.pendingFiles ?? [];
    const added: PendingFile[] = [];
    let totalChars = existing.reduce((sum, f) => sum + f.text.length, 0);
    for (const file of Array.from(files)) {
      if (existing.length + added.length >= MAX_PENDING_FILES) {
        get().showToast(`单条消息最多附加 ${MAX_PENDING_FILES} 个文件`, "info");
        break;
      }
      try {
        const res = await extractFileText(file);
        if (res.kind === "image") {
          await get().addPendingImages(tabId, [file]);
          continue;
        }
        if (!res.text) {
          get().showToast(`${file.name} 未提取到文字，如为扫描件请使用文档 OCR`, "info");
          continue;
        }
        const remaining = MAX_TOTAL_FILE_CHARS - totalChars;
        if (remaining <= 200) {
          get().showToast("待发送文件总字数已达上限", "info");
          break;
        }
        const clipped = clipFileText(res.text, Math.min(20_000, remaining));
        totalChars += clipped.text.length;
        added.push({
          key: newId("file"),
          name: file.name,
          size: file.size,
          text: clipped.text,
          clipped: clipped.clipped,
          chars: clipped.chars,
        });
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : String(error), "error");
      }
    }
    if (added.length > 0) {
      get().updateTab(tabId, { pendingFiles: [...existing, ...added] });
    }
  },

  removePendingFile(tabId, key) {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    get().updateTab(tabId, {
      pendingFiles: (tab.pendingFiles ?? []).filter((f) => f.key !== key),
    });
  },

  async runOcrOnFile(tabId, file) {
    const provider = get().getActiveProvider();
    if (!provider || !isDeepSeekEndpoint(provider.baseUrl) || !get().settings.capabilities.ocr) {
      get().showToast("请先在设置中启用 DeepSeek 官方「文档 OCR」开关", "info");
      return;
    }
    const { pages, encrypted } = await inspectOcrFile(file);
    const err = ocrPreflightText(file, pages, encrypted);
    if (err) {
      get().showToast(err, "error");
      return;
    }
    get().showToast(`正在识别 ${file.name}…`, "info");
    try {
      const result = await ocrDocument(
        { baseUrl: provider.baseUrl, apiKey: provider.apiKey, model: provider.model },
        file,
      );
      const text = buildOcrContent(result.pages);
      if (!text) {
        get().showToast("未识别到有效文字", "info");
        return;
      }
      const tab = get().tabs.find((t) => t.id === tabId);
      const now = Date.now();
      const userMsg: UniversalMessage = {
        id: newId("msg"),
        role: "user",
        content: `文档 OCR 识别：${file.name}`,
        createdAt: now,
        origin: "ocr",
        attachments: [{ name: file.name, size: file.size, kind: "document", pages: result.pageCount }],
      };
      const assistantMsg: UniversalMessage = {
        id: newId("msg"),
        role: "assistant",
        content: text,
        createdAt: now + 1,
        origin: "ocr",
        ocr: { pages: result.pageCount, chars: result.chars },
      };
      let conv = tab?.conversationId
        ? get().conversations.find((c) => c.id === tab.conversationId)
        : undefined;
      if (!conv) {
        conv = {
          id: newId("ocr"),
          title: `OCR：${file.name}`,
          platform: "deepseek",
          source: "api",
          model: provider.model,
          messages: [userMsg, assistantMsg],
          createdAt: now,
          updatedAt: now,
        };
      } else {
        conv = { ...conv, messages: [...conv.messages, userMsg, assistantMsg], updatedAt: now };
      }
      await putConversation(conv);
      await get().reloadConversations();
      if (tab) {
        get().updateTab(tab.id, { conversationId: conv.id, draft: false, title: conv.title });
      }
      get().showToast(`OCR 完成：${result.pageCount} 页，${result.chars} 字`, "success");
    } catch (error) {
      const msg = error instanceof OcrError ? ocrErrorText(error.reason) : String(error);
      get().showToast(msg, "error");
    }
  },

  async summarizeConversationNow(conversationId) {
    const conv = get().conversations.find((c) => c.id === conversationId);
    if (!conv) return;
    const provider = get().getActiveProvider();
    if (!provider || !provider.apiKey.trim()) {
      get().showToast("请先配置模型 API Key", "error");
      return;
    }
    const plan = planSummary(conv.messages, conv.summaries, { force: true });
    if (!plan) {
      get().showToast("较早消息不足，暂无需摘要（最近 6 条始终保留原文）", "info");
      return;
    }
    const snapshot = summaryContextSnapshot(conv);
    const prev = latestValidSummary(conv.messages, conv.summaries);
    const prompt = buildSummaryPrompt(conv.messages, plan, prev?.summary.text);
    try {
      const summaryText = await completeOnce(
        { baseUrl: provider.baseUrl, apiKey: provider.apiKey, model: provider.model },
        prompt,
      );
      const latestConv = get().conversations.find((c) => c.id === conversationId);
      if (!latestConv || isSummaryContextStale(snapshot, latestConv)) return;
      const summaries = applySummary(latestConv, plan, summaryText, Date.now(), provider.model);
      const updated: UniversalConversation = { ...latestConv, summaries, updatedAt: Date.now() };
      await putConversation(updated);
      set((state) => ({
        conversations: state.conversations.map((c) => (c.id === conversationId ? updated : c)),
      }));
      get().showToast("已更新滚动摘要", "success");
    } catch (error) {
      get().showToast(`摘要失败：${apiErrorText(error)}`, "error");
    }
  },

  async speakMessage(tabId, conversationId, messageIndex) {
    const active = get().speechActive;
    if (active && active.tabId === tabId && active.index === messageIndex) {
      get().stopSpeech();
      return;
    }
    get().stopSpeech();
    const conv = get().conversations.find((c) => c.id === conversationId);
    const msg = conv?.messages[messageIndex];
    const provider = get().getActiveProvider();
    if (!msg?.content.trim() || !provider?.apiKey.trim()) {
      get().showToast("朗读需要配置 DeepSeek API Key", "info");
      return;
    }
    const token = ++speechToken;
    set({ speechActive: { tabId, index: messageIndex }, speechState: "playing" });
    try {
      const tts = await import("../../tts");
      if (token !== speechToken) return;
      const voiceId = get().settings.capabilities.voiceId;
      const apiConfig = {
        baseUrl: provider.baseUrl,
        apiKey: provider.apiKey,
        model: provider.model,
      };
      const segments = tts.splitSpeechForPlayback(msg.content);
      if (segments.length === 0) {
        set({ speechActive: null, speechState: "idle" });
        return;
      }
      const player = new tts.SpeechPlayer((text, signal) =>
        tts.synthesizeSpeech(apiConfig, text, voiceId, signal),
      );
      speechPlayer = player;
      await player.play(segments, `${conversationId}:${messageIndex}:${voiceId}`, {
        onState(state) {
          if (token !== speechToken) return;
          set({ speechState: state });
          if (state === "idle") set({ speechActive: null });
        },
        onError(error) {
          if (token !== speechToken) return;
          set({ speechActive: null, speechState: "idle" });
          get().showToast(
            `朗读失败：${error instanceof Error ? error.message : String(error)}`,
            "error",
          );
        },
      });
    } catch (error) {
      if (token === speechToken) {
        set({ speechActive: null, speechState: "idle" });
        get().showToast(`朗读失败：${error instanceof Error ? error.message : String(error)}`, "error");
      }
    }
  },

  stopSpeech() {
    speechToken += 1;
    speechPlayer?.stop();
    speechPlayer = null;
    set({ speechActive: null, speechState: "idle" });
  },

  /* ------------------------------------------------------------------ */
  /* Search                                                              */
  /* ------------------------------------------------------------------ */
  setSearchFilters(patch) {
    set((state) => {
      const nextFilters = { ...state.searchFilters, ...patch };
      const sig = searchFilterSignature(nextFilters);
      return {
        searchFilters: nextFilters,
        tabs: state.tabs.map((t) =>
          t.kind === "search" && t.searchCachedKey && t.searchCachedKey !== `${t.searchQuery ?? ""}::${sig}`
            ? { ...t, searchSummaryDirty: true }
            : t,
        ),
      };
    });
  },

  resetSearchFilters() {
    get().setSearchFilters({ ...DEFAULT_SEARCH_FILTERS });
  },

  async runSearchSummary(tabId, query) {
    const trimmed = query.trim();
    if (!trimmed) return;
    const provider = get().getActiveProvider();
    if (!provider || !provider.apiKey.trim()) {
      get().showToast("AI 摘要需要配置并启用模型 API Key", "info");
      return;
    }
    const { conversations, searchFilters } = get();
    const filtered = filterConversations(conversations, searchFilters);
    const refs = retrieveMemory(trimmed, filtered, undefined, 10);
    const sig = searchFilterSignature(searchFilters);
    const cacheKey = `${trimmed}::${sig}`;
    const rev = conversationRevision(conversations);
    try {
      const answer = await completeOnce(
        { baseUrl: provider.baseUrl, apiKey: provider.apiKey, model: provider.model },
        [
          { role: "system", content: SEARCH_SUMMARY_SYSTEM_PROMPT },
          { role: "user", content: buildSearchSummaryContext(trimmed, refs) },
        ],
      );
      const html = renderMarkdown(answer || "未在本地记忆中找到直接相关的记录。");
      get().updateTab(tabId, {
        searchQuery: trimmed,
        searchCachedQuery: trimmed,
        searchCachedKey: cacheKey,
        searchCachedHtml: html,
        searchSummaryDirty: false,
        searchCachedRevision: rev,
      });
    } catch (error) {
      get().showToast(`AI 摘要失败：${apiErrorText(error)}`, "error");
    }
  },

  async runSearchWeb(tabId, query) {
    const trimmed = query.trim();
    if (!trimmed) return;
    const provider = get().getActiveProvider();
    if (!provider || !isDeepSeekEndpoint(provider.baseUrl) || !get().settings.capabilities.webSearch) {
      get().showToast("联网检索需要 DeepSeek 官方地址并开启「官方网页检索」开关", "info");
      return;
    }
    try {
      const hits = await searchWeb(
        { baseUrl: provider.baseUrl, apiKey: provider.apiKey, model: provider.model },
        trimmed,
      );
      get().updateTab(tabId, { searchWebQuery: trimmed, searchWebHits: hits });
    } catch (error) {
      get().showToast(error instanceof Error ? error.message : String(error), "error");
    }
  },

  /* ------------------------------------------------------------------ */
  /* Insights                                                            */
  /* ------------------------------------------------------------------ */
  setInsightsPlatform(platform) {
    set({ insightsPlatform: platform });
  },

  setInsightsRange(range) {
    set({ insightsRange: range });
  },

  /* ------------------------------------------------------------------ */
  /* Settings / Providers / Memory / Wallpaper / Import-Export           */
  /* ------------------------------------------------------------------ */
  setSettingsGroup(group) {
    set({ settingsGroup: group });
  },

  async updateSettings(updater) {
    const next = normalizeSettings(updater(get().settings));
    const resolved = resolveThemeValue(next.theme);
    set({ settings: next, resolvedTheme: resolved });
    applyVisualDomAttributes(next, resolved, get().shell);
    syncAutoBackupTimer(next);
    syncWallpaperQueueTimer(get);
    await persistSettings(next).catch(() => undefined);
  },

  async setTheme(theme) {
    await get().updateSettings((prev) => ({ ...prev, theme }));
    refreshWallpaperTone();
  },

  async setAccent(accent) {
    await get().updateSettings((prev) => ({
      ...prev,
      appearance: { ...prev.appearance, accent },
    }));
  },

  async updateWallpaper(patch) {
    const merged = normalizeWallpaperSettings({
      ...get().settings.appearance.wallpaper,
      ...patch,
    });
    await get().updateSettings((prev) => ({
      ...prev,
      appearance: { ...prev.appearance, wallpaper: merged },
    }));
    await applyWallpaper(merged).catch(() => undefined);
  },

  async toggleNativeWallpaperQuick() {
    const current = get().settings.appearance.wallpaper;
    const nextMode = current.mode === "native" ? "soft" : "native";
    await get().updateWallpaper({ mode: nextMode });
    get().showToast(nextMode === "native" ? "已切换原生壁纸模式" : "已切换柔和玻璃模式", "info");
  },

  async uploadWallpapers(files) {
    const list = Array.from(files);
    if (list.length === 0) return;
    let lastId: string | undefined;
    let queue = [...get().settings.appearance.wallpaper.queue];
    for (const file of list) {
      try {
        const compressed = await compressWallpaper(file);
        await writeWallpaper({
          id: compressed.id,
          name: compressed.name,
          mime: compressed.mime,
          width: compressed.width,
          height: compressed.height,
          createdAt: Date.now(),
          blob: compressed.blob,
          thumb: compressed.thumbBlob,
        });
        await writeWallpaperThumb({
          id: compressed.id,
          name: compressed.name,
          width: compressed.width,
          height: compressed.height,
          createdAt: Date.now(),
          blob: compressed.thumbBlob,
        });
        queue = addQueueItem(queue, compressed.id);
        lastId = compressed.id;
      } catch (error) {
        get().showToast(error instanceof Error ? error.message : String(error), "error");
      }
    }
    await get().refreshWallpaperLibrary();
    if (lastId) {
      await get().updateWallpaper({
        mode: get().settings.appearance.wallpaper.mode === "off" ? "soft" : get().settings.appearance.wallpaper.mode,
        source: "upload",
        imageId: lastId,
        queue,
        queueIndex: clampQueueIndex(queue.indexOf(lastId), queue.length),
      });
      get().showToast("已添加自定义壁纸", "success");
    }
  },

  async deleteCustomWallpaper(id) {
    await deleteWallpaper(id).catch(() => undefined);
    const wp = get().settings.appearance.wallpaper;
    const idx = wp.queue.indexOf(id);
    const removed = idx >= 0 ? removeQueueItem(wp.queue, idx, wp.queueIndex) : null;
    const nextQueue = removed ? removed.queue : wp.queue;
    const nextIndex = removed ? removed.index : wp.queueIndex;
    const nextImageId = wp.imageId === id ? nextQueue[nextIndex] : wp.imageId;
    await get().refreshWallpaperLibrary();
    await get().updateWallpaper({
      queue: nextQueue,
      queueIndex: nextIndex,
      imageId: nextImageId,
      source: nextImageId ? "upload" : "builtin",
    });
  },

  async refreshWallpaperLibrary() {
    try {
      let thumbs = await listWallpaperThumbs();
      if (thumbs.length === 0) {
        const records = await listWallpaperRecords();
        for (const rec of records) {
          const thumbBlob = rec.thumb ?? (await makeWallpaperThumb(rec.blob).catch(() => rec.blob));
          await writeWallpaperThumb({
            id: rec.id,
            name: rec.name,
            width: rec.width,
            height: rec.height,
            createdAt: rec.createdAt,
            blob: thumbBlob,
          }).catch(() => undefined);
        }
        thumbs = await listWallpaperThumbs();
      }
      const oldUrls = wallpaperThumbUrls;
      const items: WallpaperThumbItem[] = thumbs.map((t) => ({
        id: t.id,
        name: t.name,
        url: URL.createObjectURL(t.blob),
        width: t.width,
        height: t.height,
      }));
      wallpaperThumbUrls = items.map((i) => i.url);
      set({ wallpaperThumbs: items });
      window.setTimeout(() => {
        for (const url of oldUrls) URL.revokeObjectURL(url);
      }, 300);
    } catch {
      /* ignore */
    }
  },

  async resetAppearance() {
    await get().updateSettings((prev) => ({
      ...prev,
      theme: "system",
      appearance: {
        ...DEFAULT_APPEARANCE_SETTINGS,
        wallpaper: { ...DEFAULT_WALLPAPER_SETTINGS },
      },
    }));
    await applyWallpaper(DEFAULT_WALLPAPER_SETTINGS).catch(() => undefined);
    get().showToast("已恢复默认外观", "success");
  },

  async setActiveProvider(providerId) {
    await get().updateSettings((prev) => ({
      ...prev,
      activeProviderId: providerId,
    }));
  },

  async saveProvider(provider) {
    await get().updateSettings((prev) => {
      const exists = prev.providers.some((p) => p.id === provider.id);
      const providers = exists
        ? prev.providers.map((p) => (p.id === provider.id ? provider : p))
        : [...prev.providers, provider];
      const activeProviderId =
        prev.activeProviderId ?? (provider.enabled ? provider.id : null);
      return { ...prev, providers, activeProviderId };
    });
    get().showToast("已保存模型配置", "success");
  },

  async deleteProvider(providerId) {
    await get().updateSettings((prev) => ({
      ...prev,
      providers: prev.providers.filter((p) => p.id !== providerId),
    }));
    get().showToast("已删除模型配置", "info");
  },

  async toggleProviderEnabled(providerId) {
    await get().updateSettings((prev) => ({
      ...prev,
      providers: prev.providers.map((p) =>
        p.id === providerId ? { ...p, enabled: !p.enabled } : p,
      ),
    }));
  },

  async saveMemoryEntry(entry) {
    await get().updateSettings((prev) => {
      const exists = prev.memoryEntries.some((m) => m.id === entry.id);
      const memoryEntries = exists
        ? prev.memoryEntries.map((m) => (m.id === entry.id ? entry : m))
        : [entry, ...prev.memoryEntries];
      return { ...prev, memoryEntries };
    });
    get().showToast("已保存长期记忆条目", "success");
  },

  async deleteMemoryEntry(entryId) {
    await get().updateSettings((prev) => ({
      ...prev,
      memoryEntries: prev.memoryEntries.filter((m) => m.id !== entryId),
    }));
    get().showToast("已删除记忆条目", "info");
  },

  async toggleMemoryEntry(entryId) {
    await get().updateSettings((prev) => ({
      ...prev,
      memoryEntries: prev.memoryEntries.map((m) =>
        m.id === entryId ? { ...m, enabled: !m.enabled } : m,
      ),
    }));
  },

  async importHistoryFiles(files) {
    const list = Array.from(files);
    if (list.length === 0) return;
    let totalAdded = 0;
    let totalUpdated = 0;
    for (const file of list) {
      try {
        get().showToast(`正在导入 ${file.name}…`, "info");
        const parsed = await importHistoryFile(file);
        const existing = get().conversations;
        const { toWrite, added, updated } = mergeImportedConversations(
          existing,
          parsed.conversations,
        );
        if (toWrite.length > 0) {
          await putConversations(toWrite);
          await get().reloadConversations();
        }
        totalAdded += added;
        totalUpdated += updated;
      } catch (error) {
        if (error instanceof MobileImportTooLargeError) {
          get().showToast(error.message, "error");
        } else {
          get().showToast(error instanceof Error ? error.message : String(error), "error");
        }
      }
    }
    if (totalAdded > 0 || totalUpdated > 0) {
      get().showToast(`导入完成：新增 ${totalAdded} 条，更新 ${totalUpdated} 条`, "success");
    }
  },

  async exportSingleConversation(id, format) {
    const conv = get().conversations.find((c) => c.id === id);
    if (!conv) return;
    const res = await exportConversations([conv], format, conv.title);
    get().showToast(`导出完成：${summarizeExportResult(res)}`, res.failures.length ? "error" : "success");
  },

  async exportSelectedConversations(format) {
    const ids = new Set(get().selectedConversationIds);
    const items = get().conversations.filter((c) => ids.has(c.id));
    if (items.length === 0) return;
    const res = await exportConversations(items, format, "批量导出");
    get().showToast(`批量导出：${summarizeExportResult(res)}`, res.failures.length ? "error" : "success");
    set({ selectionMode: false, selectedConversationIds: [] });
  },

  async exportAllBookmarks() {
    const items = collectBookmarkedMessages(get().conversations, 0);
    const md = exportBookmarksMarkdown(items);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    await saveExportFile(`精选摘录_${exportStamp()}.md`, blob);
    get().showToast(`已导出 ${items.length} 条精选摘录`, "success");
  },

  async exportPortableSettingsFile() {
    const portable = buildPortableSettings(get().settings);
    const blob = new Blob([`${JSON.stringify(portable, null, 2)}\n`], {
      type: "application/json;charset=utf-8",
    });
    await saveExportFile(`ai-memory-settings_${exportStamp()}.json`, blob);
    get().showToast("已导出设置（不含 API Key）", "success");
  },

  async importPortableSettingsFile(file) {
    try {
      const raw = await file.text();
      const parsed = parsePortableSettings(raw);
      await get().updateSettings((prev) => mergePortableSettings(prev, parsed));
      get().showToast("设置已导入合并（已保留本机 API Key）", "success");
    } catch (error) {
      get().showToast(error instanceof Error ? error.message : String(error), "error");
    }
  },

  async runMobileScanSync() {
    get().showToast("正在打开扫码…", "info");
    try {
      const result = await runScanSync();
      if (!result) {
        get().showToast("已取消扫码", "info");
        return;
      }
      await get().reloadConversations();
      get().showToast(`同步完成：${result.summary}`, "success");
    } catch (error) {
      get().showToast(`同步失败：${error instanceof Error ? error.message : String(error)}`, "error");
    }
  },

  async mergeIncomingLanSync(incoming) {
    try {
      const rawPayload =
        incoming && typeof incoming === "object" && "payload" in incoming
          ? (incoming as { payload?: unknown }).payload
          : incoming;
      const remote = pickConversations(rawPayload) as UniversalConversation[];
      if (remote.length === 0) return;
      const local = get().conversations;
      const { diff } = mergeIncrementalConversations(local, remote);
      const toPersist = [...diff.added, ...diff.updated];
      if (toPersist.length > 0) {
        await putConversations(toPersist);
        await get().reloadConversations();
      }
      get().showToast(`已合并手机端同步：${formatSyncDiffSummary(diff)}`, "success");
    } catch (error) {
      get().showToast(
        `合并局域网同步失败：${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
    }
  },

  async savePromptTemplate(template) {
    await putPromptTemplate(template);
    const templates = await listPromptTemplates().catch(() => get().templates);
    set({ templates });
    get().showToast("已保存提示词模板", "success");
  },

  async deletePromptTemplateById(id) {
    await deletePromptTemplate(id);
    set((state) => ({ templates: state.templates.filter((t) => t.id !== id) }));
    get().showToast("已删除提示词模板", "info");
  },

  /* ------------------------------------------------------------------ */
  /* Modals, Spotlight Palette, Toast                                    */
  /* ------------------------------------------------------------------ */
  setCommandPaletteOpen(open) {
    set({ commandPaletteOpen: open });
  },

  toggleCommandPalette() {
    set((state) => ({ commandPaletteOpen: !state.commandPaletteOpen }));
  },

  executePaletteItem(item) {
    set({ commandPaletteOpen: false });
    if (item.id === "action:new-chat") {
      get().createDraftTab();
      return;
    }
    if (item.id === "action:dashboard") {
      get().openView("dashboard");
      return;
    }
    if (item.id === "action:search") {
      get().openSearchTab();
      return;
    }
    if (item.id === "action:settings") {
      get().openView("settings");
      return;
    }
    if (item.id === "action:theme-light") {
      void get().setTheme("light");
      return;
    }
    if (item.id === "action:theme-dark") {
      void get().setTheme("dark");
      return;
    }
    if (item.id === "action:theme-system") {
      void get().setTheme("system");
      return;
    }
    if (item.id === "action:import") {
      document.getElementById("global-import-file-input")?.click();
      return;
    }
    if (item.id === "action:export-md") {
      const tab = get().getActiveTab();
      if (tab.conversationId) {
        void get().exportSingleConversation(tab.conversationId, "markdown");
      } else {
        get().showToast("当前未打开对话，请先打开一条对话", "info");
      }
      return;
    }
    if (item.id === "action:export-bookmarks") {
      void get().exportAllBookmarks();
      return;
    }
    if (item.id === "action:lan-sync") {
      get().openModal({ kind: "lan-sync" });
      return;
    }
    if (item.id === "action:toggle-sidebar") {
      get().toggleSidebarCollapsed();
      return;
    }
    if (item.group === "provider" && item.payload) {
      void get().setActiveProvider(item.payload);
      get().showToast(`已切换模型：${item.title}`, "success");
      return;
    }
    if (item.group === "conversation" && item.payload) {
      get().openConversation(item.payload);
      return;
    }
    if (item.group === "bookmark" && item.payload) {
      const [convId, rawIdx] = item.payload.split("::");
      const idx = Number(rawIdx);
      if (convId) get().openConversation(convId, Number.isFinite(idx) ? idx : undefined);
      return;
    }
    if (item.group === "memory" && item.payload) {
      get().openModal({ kind: "memory-entry", entryId: item.payload });
    }
  },

  openModal(modal) {
    set({ activeModal: modal });
  },

  closeModal() {
    set({ activeModal: null });
  },

  showToast(message, tone = "info", undo) {
    if (toastTimer) {
      window.clearTimeout(toastTimer);
      toastTimer = 0;
    }
    const id = ++toastSeq;
    set({
      toast: {
        id,
        message,
        tone,
        undoLabel: undo?.label,
        onUndo: undo?.onUndo,
      },
    });
    toastTimer = window.setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
      toastTimer = 0;
    }, undo ? 5200 : 3200);
  },

  dismissToast() {
    if (toastTimer) {
      window.clearTimeout(toastTimer);
      toastTimer = 0;
    }
    set({ toast: null });
  },

  /* ------------------------------------------------------------------ */
  /* Selectors / Helpers                                                 */
  /* ------------------------------------------------------------------ */
  getActiveTab() {
    const { tabs, activeTabId } = get();
    return tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? createDashboardTab();
  },

  getActiveProvider() {
    const { providers, activeProviderId } = get().settings;
    return (
      providers.find((p) => p.id === activeProviderId && p.enabled) ??
      providers.find((p) => p.enabled) ??
      null
    );
  },

  getConversationById(id) {
    if (!id) return undefined;
    return get().conversations.find((c) => c.id === id);
  },

  getConversationStatus(conversation) {
    return selectConversationStatus(get(), conversation);
  },
}));

export { conversationTitle, formatShortDate, selectConversationStatus };
