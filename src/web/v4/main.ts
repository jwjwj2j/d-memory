import { escapeHtml } from "../html";
import { icon, type IconName } from "../icons";
import { setupWindowChrome, listenTauriEvent, tauriInvoke } from "../tauri";
import { hardenCodeBlocks, renderMarkdown } from "../markdown";
import { PLATFORM_ICONS } from "../platform-icons";
import { localDateKey } from "../stats";
import { PLATFORM_META, type ChatPlatform } from "../../types";
import { ApiError, apiErrorText, testConnection, completeOnce, isDeepSeekEndpoint, modelSupportsThinking, modelSupportsVision, streamChat, type ChatMessage } from "./api";
import { createChatArea } from "./components/chat-area";
import { createComposer } from "./components/composer";
import { createInsightsView, type InsightsRange } from "./components/insights-view";
import { formatCompactNumber } from "./components/insights-data";
import { createSidebar } from "./components/sidebar";
import { messagePairRange, removeMessages } from "./message-ops";
import { stripBracketCitations } from "./citations";
import { stripPromptFileBlocks } from "./attached-files";
import { normalizeMemoryEntries } from "./memory-entries";
import { codePointLength, sliceByCodePoints } from "./text-boundary";
import { scrollTopButtonHidden } from "./scroll-affordance";
import { shouldShowMobileEmptyState } from "./mobile-empty";
import { conversationRevision, buildSearchSummaryContext, SEARCH_SUMMARY_SYSTEM_PROMPT } from "./search-summary";
import {
  MODEL_PARAMETER_HINTS,
  MODEL_PARAMETER_INTRO,
  hintFor,
  rangeLabel,
  type ModelParameterKey,
} from "./model-param-hints";
import { openExternalUrl } from "./external";
import { clipQuoteText, buildQuoteBlock } from "./quote";
import { imageGateReason, imageGateText } from "./image-gating";
import { FetchPageError, fetchFallbackText, fetchPage, summarizePage } from "./fetch-page";
import { mergeSearchHits, searchWeb, type MergedSearchHit, type SearchHit } from "./search";
import { isTauri, resolveInitialShell, watchShell, type ShellKind } from "./platform";
import { applyShell, carryChromeState, renderChrome } from "./shells";
import { extractApiKeyVault, mergeApiKeysFromVault, stripApiKeysFromSettings, type ApiKeyVault } from "./settings-security";
import {
  buildPortableSettings,
  formatPortableSettingsPreview,
  mergePortableSettings,
  parsePortableSettings,
  previewPortableSettings,
} from "./settings-transfer";
import {
  DEFAULT_SEARCH_FILTERS,
  UNLABELED_MODEL,
  UNCATEGORIZED_LABEL,
  categoryOptions,
  conversationCategory,
  conversationModel,
  filterConversations,
  highlightSnippet,
  modelOptions,
  searchFilterCount,
  searchFilterSignature,
  type SearchFilterState,
} from "./search-filters";
import {
  getCachedApiKeyVault,
  isEncryptedVaultAvailable,
  loadEncryptedApiKeyVault,
  saveEncryptedApiKeyVault,
} from "./key-vault";
import type { SpeechPlayer } from "./tts";
import {
  deleteConversation as deleteConversationDb,
  listConversations,
  listDeletedConversations,
  softDeleteConversation,
  restoreConversation,
  purgeConversation,
  purgeExpiredDeleted,
  conversationAttachmentBytes,
  formatBytes,
  listUnreferencedAttachmentKeys,
  inspectUnreferencedAttachments,
  inspectAttachmentHealth,
  markInterruptedStreams,
  inventoryListText,
  inventorySummaryText,
  purgeUnreferencedAttachments,
  listPromptTemplates,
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
} from "./data";
import { importHistoryFile, mergeImportedConversations, MobileImportTooLargeError } from "./import";
import {
  ensureLicenseGate,
  verifyLicense,
  activateLicense,
  getMachineId,
  activationFailureText,
  describeActivateError,
} from "./license";
import { runScanSync } from "./sync-import";
import {
  hasAndroidBackupBridge,
  navigationBarHeightCss,
  pickBackupFile,
  saveBackupToDownloads,
  setStatusBarLight,
  shareBackupFile,
  statusBarHeightCss,
} from "./android-bridge";
import { retrieveMemory } from "./memory";
import { accumulateUsage, cacheHitRate, equivalentSavedTokens } from "./usage";
import { isSettingsGroup, searchSettings, settingsGroupLabel } from "./settings-index";
import { auditListText, auditSummaryText, type AttachmentAudit } from "./attachment-audit";
import {
  buildBranchConversation,
  type BranchMode,
} from "./fork";
import {
  exportConversations,
  openOutputFolder,
  summarizeExportResult,
  type ExportFormat,
  type ExportFormatChoice,
} from "./export";
import {
  DEFAULT_API_CONFIG,
  DEFAULT_SETTINGS,
  DEFAULT_APPEARANCE_SETTINGS,
  DEFAULT_WALLPAPER_SETTINGS,
  DEFAULT_MODEL_PARAMETERS,
  LEGACY_DEEPSEEK_MODELS,
  PROVIDER_PRESETS,
  type AppSettings,
  type ApiConfig,
  type AccentTone,
  type AppearanceSettings,
  type CornerStyle,
  type DensityMode,
  type ModelParameters,
  type MemoryEntry,
  type MotionMode,
  type PaperTexture,
  type PromptTemplate,
  type ProviderConfig,
  type ProviderPreset,
  type ProviderStatus,
  type TabState,
  type UniversalConversation,
  type UniversalMessage,
  type WebSource,
  type ToolStep,
  type TokenUsage,
  type UsageStats,
  type VisualSystem,
  type WallpaperSettings,
  emptyUsageStats,
  normalizeCapabilitySettings,
  normalizeModelParameters,
  resolveModelParameters,
} from "./types";
import { applyNativeSurfaceAlpha, applyWallpaper, clearWallpaper, normalizeAppearanceSettings, normalizeWallpaperSettings, refreshWallpaperDialogTone, refreshWallpaperTone, setWallpaperEffects, setWallpaperVeil } from "./wallpaper";
import { wallpaperSettingsHtml, type WallpaperThumbView } from "./components/wallpaper-settings";
import { compressWallpaper, makeWallpaperThumb, WallpaperImageError } from "./wallpaper-image";
import {
  deleteWallpaper,
  listWallpaperRecords,
  listWallpaperThumbs,
  writeWallpaper,
  writeWallpaperThumb,
} from "./wallpaper-store";
import {
  addQueueItem,
  clampQueueIndex,
  moveItem,
  nextQueueIndex,
  reindexAfterMove,
  removeQueueItem,
} from "./wallpaper-queue";

const SETTINGS_KEY = "ai-memory-v4-settings";
const SIDEBAR_COLLAPSED_KEY = "ai-memory-v4-sidebar-collapsed";
const DASHBOARD_TAB = "dashboard";

const app = document.getElementById("app") as HTMLElement;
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
const providerTemperature = document.getElementById("provider-temperature") as HTMLInputElement;
const providerTopP = document.getElementById("provider-top-p") as HTMLInputElement;
const providerMaxTokens = document.getElementById("provider-max-tokens") as HTMLInputElement;
const providerContextTokens = document.getElementById("provider-context-tokens") as HTMLInputElement;
const providerTestStatus = document.getElementById("provider-test-status") as HTMLElement;
const settingsStorage = document.getElementById("settings-storage") as HTMLElement;
const storagePath = document.getElementById("storage-path") as HTMLElement;
const storagePathHint = document.getElementById("storage-path-hint") as HTMLElement;
const changeStoragePath = document.getElementById("change-storage-path") as HTMLButtonElement;
const sidebarToggle = document.getElementById("sidebar-toggle") as HTMLButtonElement;
const toastEl = document.getElementById("toast") as HTMLElement;

/**
 * 当前平台 shell：启动时判定一次。Tauri 恒为 desktop，
 * 非 Tauri 才由 watchShell 在断点变化时切换。
 */
let currentShell: ShellKind = resolveInitialShell();
applyShell(currentShell);

let conversations: UniversalConversation[] = [];
let templates: PromptTemplate[] = [];
let settings = loadSettings();
let usageStats: UsageStats = emptyUsageStats();
let settingsSaveTimer = 0;
let tabs: TabState[] = [];
let activeTabId = "";
let activeAbort: AbortController | null = null;
let streamingTabId: string | null = null;
let speechPlayer: SpeechPlayer | null = null;
let speechActive: { tabId: string; index: number } | null = null;
let speechModulePromise: Promise<typeof import("./tts")> | null = null;
let speechToken = 0;
let speechAutoScroll = true;
let speechScrollCleanup: (() => void) | null = null;
type SpeechFailure = {
  tabId: string;
  index: number;
  segments: string[];
  cachePrefix: string;
  failedIndex: number;
};
let speechFailure: SpeechFailure | null = null;
let dragTabId: string | null = null;
let toastTimer = 0;
let undoTimer = 0;
let editingProviderId: string | null = null;
let providerDraftStatus: ProviderStatus = "unknown";
/** 点某条 AI 回复后待确认的分支来源。 */
let pendingFork: { messageIndex: number } | null = null;
/** 正在重新生成的消息（`tabId:index`），防止重复点击。 */
const regeneratingMessages = new Set<string>();

interface PanelState {
  element: HTMLElement;
}
const panelState = new Map<string, PanelState>();

function normalizeProvider(raw: Partial<ProviderConfig>, index: number): ProviderConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const preset: ProviderPreset = raw.preset === "kimi" || raw.preset === "custom" ? raw.preset : "deepseek";
  const fallback = PROVIDER_PRESETS[preset];
  const baseUrl = (raw.baseUrl ?? "").trim() || fallback.baseUrl;
  // 旧名迁移：deepseek-chat / deepseek-reasoner 已停用，统一指向现役 deepseek-flash。
  // 仅对 DeepSeek 预设生效，自定义 baseUrl 的模型名保持原样，避免误改第三方部署。
  const rawModel = (raw.model ?? "").trim();
  const model = preset === "deepseek" && LEGACY_DEEPSEEK_MODELS[rawModel]
    ? LEGACY_DEEPSEEK_MODELS[rawModel]
    : (rawModel || fallback.model);
  const apiKey = raw.apiKey ?? "";
  const modelParameters = normalizeModelParameters(raw);
  return {
    id: raw.id?.trim() || `provider-${Date.now()}-${index}`,
    preset,
    alias: (raw.alias ?? "").trim() || `${fallback.label} ${index + 1}`,
    baseUrl,
    apiKey,
    model,
    ...modelParameters,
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
      ...DEFAULT_MODEL_PARAMETERS,
      status: "unknown",
      enabled: true,
    };
    providers = [migrated];
  }
  providers = providers.filter((provider) => !isLegacyMockProvider(provider));
  // activeProviderId 只指向启用中的模型；否则会把已停用的模型记成“当前”，
  // 而运行时的 activeProvider() 又会偷偷回退到第一个启用模型，状态不一致。
  const active = providers.find((provider) => provider.id === raw.activeProviderId && provider.enabled)?.id
    ?? providers.find((provider) => provider.enabled)?.id
    ?? null;
  const theme = raw.theme === "dark" || raw.theme === "light" || raw.theme === "system" ? raw.theme : DEFAULT_SETTINGS.theme;
  const visual: VisualSystem = raw.visual === "legacy" ? "legacy" : "index";
  return {
    providers,
    activeProviderId: active,
    theme,
    visual,
    appearance: normalizeAppearanceSettings(raw.appearance),
    capabilities: normalizeCapabilitySettings(raw.capabilities),
    memoryEntries: normalizeMemoryEntries(raw.memoryEntries),
  };
}

function readApiKeyVault(): ApiKeyVault {
  // 密文仓在 boot「读取密钥仓」阶段异步加载；这里只读内存缓存。
  return getCachedApiKeyVault();
}

function writeApiKeyVault(settings: AppSettings): void {
  // 不等待磁盘：设置本身先保存，Key 密文随后落 IndexedDB；失败时内存态仍可用。
  void saveEncryptedApiKeyVault(extractApiKeyVault(settings)).catch(() => undefined);
}

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const normalized = raw ? normalizeSettings(JSON.parse(raw) as Partial<AppSettings>) : normalizeSettings({});
    // 原生配置由 Rust 解密后覆盖；Web 端从本机 IndexedDB 密文仓回填 Key。
    return isTauriRuntime() ? normalized : mergeApiKeysFromVault(normalized, readApiKeyVault());
  } catch {
    return normalizeSettings({});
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
  const badge = document.getElementById("mobile-settings-badge");
  if (badge) badge.textContent = theme === "light" ? "LIGHT" : "DARK";
  setWallpaperVeil(settings.appearance.wallpaper, theme);
  applyNativeSurfaceAlpha();
}

/** 把视觉体系与五个外观维度写到 <html>，CSS 只认这些 data-*。 */
function applyVisualAttributes(): void {
  const root = document.documentElement;
  root.dataset.visual = settings.visual;
  root.dataset.accent = settings.appearance.accent;
  root.dataset.paper = settings.appearance.paper;
  root.dataset.density = settings.appearance.density;
  root.dataset.corners = settings.appearance.corners;
  root.dataset.motion = settings.appearance.motion;
  syncAppearanceControls();
  renderSideNav();
}

function syncAppearanceControls(): void {
  document.querySelectorAll<HTMLElement>("[data-visual-system]").forEach((button) => {
    const active = button.dataset.visualSystem === settings.visual;
    if (button.closest('[role="radiogroup"]')) {
      button.setAttribute("role", "radio");
      button.setAttribute("aria-checked", String(active));
    }
    button.classList.toggle("is-active", active);
  });
  document.querySelectorAll<HTMLElement>("[data-appearance]").forEach((button) => {
    const key = button.dataset.appearance as keyof AppearanceSettings | undefined;
    const value = button.dataset.value;
    if (!key || key === "wallpaper") return;
    const current = settings.appearance[key];
    const active = key === "paper" ? current !== "plain" : key === "motion" ? current !== "reduced" : current === value;
    if (button.getAttribute("role") === "switch") {
      button.setAttribute("aria-checked", String(active));
      button.classList.toggle("is-on", active);
    } else {
      if (button.closest('[role="radiogroup"]')) button.setAttribute("role", "radio");
      button.setAttribute("aria-checked", String(active));
      button.classList.toggle("is-active", active);
    }
  });
}

function setVisual(visual: VisualSystem): void {
  if (visual === settings.visual) return;
  settings.visual = visual;
  saveSettings();
  applyVisual();
  // 图表是 canvas，不会跟着 CSS token 自动换色；切视觉后必须重绘一次。
  refreshDashboard();
  showToast(visual === "index" ? "已切到 INDEX 视觉" : "已切到旧视觉，壁纸暂停");
}

function updateAppearance(patch: Partial<Pick<AppearanceSettings, "accent" | "paper" | "density" | "corners" | "motion">>): void {
  settings.appearance = normalizeAppearanceSettings({ ...settings.appearance, ...patch });
  saveSettings();
  applyVisualAttributes();
  // 强调色会影响图表；主题切换已有 refreshDashboard，这里只补图表重绘。
  refreshDashboard();
}

function applyVisual(): void {
  applyVisualAttributes();
  if (settings.visual === "legacy") {
    clearWallpaper();
    renderWallpaperSettings();
    return;
  }
  syncWallpaperQueue();
  void applyWallpaperSettings();
}

function setTheme(mode: AppSettings["theme"]): void {
  settings.theme = mode;
  saveSettings();
  applyTheme();
  // refreshDashboard 内部已调用 insights.refresh()，图表会按新主题重画，无需二次刷新。
  refreshDashboard();
}

/** 只重置外观：主题、视觉维度与壁纸；对话、模型与 Key 一律不动。 */
function resetAppearance(): void {
  settings.theme = "system";
  settings.appearance = {
    ...DEFAULT_APPEARANCE_SETTINGS,
    wallpaper: { ...DEFAULT_WALLPAPER_SETTINGS },
  };
  saveSettings();
  applyTheme();
  applyVisual();
  renderWallpaperSettings();
  refreshDashboard();
  showToast("已恢复默认外观");
}

function activeProvider(): ProviderConfig | undefined {
  // 多模型池：只有 enabled 的模型参与运行
  const enabled = settings.providers.filter((provider) => provider.enabled);
  return enabled.find((provider) => provider.id === settings.activeProviderId) ?? enabled[0];
}

function apiConfigForProvider(
  provider: ProviderConfig,
  overrides?: Partial<ModelParameters>,
): ApiConfig {
  const base = normalizeModelParameters(provider);
  // 覆盖是「在提供商默认值上改一项」，不是把缺省项重置成全局默认。
  const parameters = overrides ? resolveModelParameters(base, overrides) : base;
  return {
    baseUrl: provider.baseUrl,
    apiKey: provider.apiKey,
    model: provider.model,
    ...parameters,
  };
}

function activeApiConfig(): ApiConfig {
  const provider = activeProvider();
  if (!provider) return { ...DEFAULT_API_CONFIG, apiKey: "" };
  return apiConfigForProvider(provider);
}

/** 对话级参数优先；旧对话没有覆盖时与全局完全一致。 */
function conversationApiConfig(conversation?: UniversalConversation): ApiConfig {
  const provider = activeProvider();
  if (!provider) return { ...DEFAULT_API_CONFIG, apiKey: "" };
  return apiConfigForProvider(provider, conversation?.params);
}

function providerLabel(provider: ProviderConfig): string {
  return provider.alias.trim() || PROVIDER_PRESETS[provider.preset].label;
}

function saveSettings(): void {
  settings = normalizeSettings(settings);
  // localStorage 始终镜像一份，但绝不落明文 Key：原生端 Key 由加密 config 提供，
  // Web 端 Key 走 IndexedDB + Web Crypto 密文仓（旧 sessionStorage 会在启动时迁移）。
  if (!isTauriRuntime()) writeApiKeyVault(settings);
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(stripApiKeysFromSettings(settings)));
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
  const configured = Boolean(provider?.apiKey.trim());
  modelBadge.textContent = provider ? provider.model : "未配置模型";
  modelBadge.classList.toggle("is-config-needed", !configured);
  modelBadge.classList.toggle("is-ok", configured && provider?.status === "ok");
  modelBadge.classList.toggle("is-error", configured && provider?.status === "error");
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
  toastEl.classList.remove("is-undo", "is-progress");
  toastEl.classList.toggle("is-error", kind === "error");
  const icon = kind === "error" ? "!" : kind === "info" ? "i" : "✓";
  toastEl.innerHTML = `<span class="toast-icon" aria-hidden="true">${icon}</span><span class="toast-message">${escapeHtml(message)}</span>`;
  toastEl.classList.add("is-visible");
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove("is-visible");
    toastEl.classList.remove("is-error");
  }, 2600);
}

/** 导入进度浮层：不自动消失，直到导入完成或被普通 Toast 替换。 */
function showProgressToast(message: string): void {
  window.clearTimeout(toastTimer);
  window.clearTimeout(undoTimer);
  toastEl.classList.remove("is-undo", "is-error");
  toastEl.classList.add("is-progress");
  toastEl.innerHTML = `<span class="toast-spinner" aria-hidden="true"></span><span class="toast-message">${escapeHtml(message)}</span>`;
  toastEl.classList.add("is-visible");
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

/* ------------------------------- 通用确认弹窗 ------------------------------- */

interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

const confirmModal = document.getElementById("confirm-modal") as HTMLElement | null;
let confirmResolve: ((value: boolean) => void) | null = null;

function settleConfirm(value: boolean): void {
  const resolve = confirmResolve;
  confirmResolve = null;
  confirmModal?.classList.add("hidden");
  resolve?.(value);
}

/**
 * 应用内确认弹窗，替代原生 window.confirm。
 * 弹窗不是必须存在的节点（旧构建/测试环境里可能缺失），此时退回原生确认。
 */
function confirmAction(options: ConfirmOptions): Promise<boolean> {
  if (!confirmModal) return Promise.resolve(window.confirm(options.message));
  // 连续触发时先结算上一次，避免 Promise 永远悬空。
  if (confirmResolve) settleConfirm(false);
  const titleEl = document.getElementById("confirm-title");
  const messageEl = document.getElementById("confirm-message");
  const okButton = document.getElementById("confirm-ok") as HTMLButtonElement | null;
  const cancelButton = document.getElementById("confirm-cancel") as HTMLButtonElement | null;
  if (titleEl) titleEl.textContent = options.title;
  if (messageEl) messageEl.textContent = options.message;
  if (okButton) {
    okButton.textContent = options.confirmLabel ?? "确定";
    okButton.className = options.danger ? "button danger-ghost" : "button primary";
  }
  if (cancelButton) cancelButton.textContent = options.cancelLabel ?? "取消";
  confirmModal.classList.remove("hidden");
  okButton?.focus();
  return new Promise((resolve) => {
    confirmResolve = resolve;
  });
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
  const ids = sidebar.selectedIds();
  const items = conversations.filter((item) => ids.has(item.id));
  void exportWithFeedback(items, format);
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

function totalChars(conversation: UniversalConversation): number {
  return conversation.messages.reduce((sum, message) => sum + message.content.length, 0);
}

function conversationTitle(conversation: UniversalConversation): string {
  return conversation.title.trim() || "未命名对话";
}

function getActiveTab(): TabState {
  // 启动早期（首个草稿还没建立）返回一个临时对话态，避免绑定阶段读 undefined。
  return tabs.find((tab) => tab.id === activeTabId) ?? tabs[0] ?? { id: "", kind: "conversation", title: "新对话" };
}

function getConversation(tab: TabState): UniversalConversation | undefined {
  return tab.conversationId
    ? conversations.find((conversation) => conversation.id === tab.conversationId)
    : undefined;
}

/* 聊天区模块：消息渲染、流式追加、滚动与消息级操作都由模块内部完成。 */
const chatArea = createChatArea(
  {
    getPanel: (tabId) => panelState.get(tabId)?.element,
    getActiveTabId: () => activeTabId,
    formatDate: (timestamp) => formatDate(timestamp),
    conversationSource: (tabId) => {
      const tab = tabs.find((item) => item.id === tabId);
      return tab ? getConversation(tab)?.source : undefined;
    },
    conversationModel: (tabId) => {
      const tab = tabs.find((item) => item.id === tabId);
      return tab ? getConversation(tab)?.model : undefined;
    },
  },
  {
    onCopyMessage: (index) => copyMessageAt(getActiveTab().id, index),
    onQuote: (index) => quoteMessageAt(getActiveTab().id, index),
    onRegenerate: (index) => void regenerateMessage(getActiveTab().id, index),
    onContinue: (index) => void composer.continueMessage(getActiveTab().id, index),
    onDeleteMessage: (index) => void deleteMessageAt(getActiveTab().id, index),
    onFork: (index) => openForkDialog(index),
    onChangeVariant: (index, direction) => changeMessageVariant(getActiveTab().id, index, direction),
    onCopyMessages: (indexes) => copyMessagesAt(getActiveTab().id, indexes),
    onDeleteMessages: (indexes) => void deleteMessagesAt(getActiveTab().id, indexes),
    onSpeak: (index) => void speakMessageAt(getActiveTab().id, index),
    onStopSpeech: () => stopSpeech(),
    onRetrySpeech: (index) => void retrySpeechAt(getActiveTab().id, index),
  },
);

/* 输入框模块：只通过下面这组能力访问应用状态，模块内不持有全局变量。 */
const composer = createComposer({
  isMobileLayout: () => isMobileLayout(),
  providerOptionsHtml: () => providerOptionsHtml(),
  activeProvider: () => activeProvider(),
  activeApiConfig: () => activeApiConfig(),
  apiConfigForConversation: (conversation) => conversationApiConfig(conversation),
  providerLabel: (provider) => providerLabel(provider),
  enabledProviderCount: () => settings.providers.filter((provider) => provider.enabled).length,
  getTabs: () => tabs,
  getActiveTab: () => getActiveTab(),
  getConversations: () => conversations,
  getConversation: (tab) => getConversation(tab),
  memoryEntries: () => settings.memoryEntries,
  getPanel: (tabId) => panelState.get(tabId)?.element,
  streamingTabId: () => streamingTabId,
  setStreamingTabId: (value) => {
    streamingTabId = value;
  },
  abortController: () => activeAbort,
  setAbortController: (value) => {
    activeAbort = value;
  },
  uid: (prefix) => uid(prefix),
  conversationTitle: (conversation) => conversationTitle(conversation),
  formatDate: (timestamp) => formatDate(timestamp),
  beginStream: (tabId, index, model) => chatArea.beginStream(tabId, index, model),
  appendStreamChunk: (tabId, chunk) => chatArea.appendStreamChunk(tabId, chunk),
  updateStreamSteps: (tabId, steps) => chatArea.updateStreamSteps(tabId, steps),
  finishStream: (tabId) => chatArea.finishStream(tabId),
  markStopped: (messageId) => chatArea.markStopped(messageId),
  scrollToBottom: (tabId) => chatArea.scrollToBottom(tabId),
  refreshConversationPanel: (tab) => refreshConversationPanel(tab),
  appendMessage: (tab, message) => {
    const conversation = getConversation(tab);
    const index = conversation ? conversation.messages.length - 1 : 0;
    // 窗口不在末尾、或多选态下无法安全追加，退回整段重建。
    const appended = chatArea.appendMessage(tab.id, message, index);
    refreshConversationHeader(tab);
    renderTabs();
    if (!appended) refreshConversationPanel(tab);
  },
  reloadConversations: (render) => reloadConversations(render),
  renderTabs: () => renderTabs(),
  renderSidebar: () => sidebar.renderList(),
  refreshDashboard: () => refreshDashboard(),
  autoReadAssistant: (tabId, index) => {
    if (!settings.capabilities.autoRead || tabId !== activeTabId) return;
    const message = speechMessageAt(tabId, index);
    if (!message || message.role !== "assistant" || !message.content.trim()) return;
    void speakMessageAt(tabId, index);
  },
  stopSpeech: () => stopSpeech(),
  recordUsage: (provider, usage) => recordUsage(provider, usage),
  showToast: (message, kind) => showToast(message, kind),
  showSaveFailure: (error) => showSaveFailure(error),
  showApiError: (tabId, error) => showApiError(tabId, error),
  clearApiError: (tabId) => clearApiError(tabId),
  openSettings: () => openSettings(),
  supportsWebSearch: () => isDeepSeekEndpoint(activeApiConfig().baseUrl),
  supportsDeepThink: () => {
    const config = activeApiConfig();
    return isDeepSeekEndpoint(config.baseUrl) && modelSupportsThinking(config.model);
  },
  ocrGateReason: () => {
    const config = activeApiConfig();
    if (!isDeepSeekEndpoint(config.baseUrl)) return "provider";
    return settings.capabilities.ocr === true ? "ok" : "capability";
  },
  asrGateReason: () => {
    const config = activeApiConfig();
    if (!isDeepSeekEndpoint(config.baseUrl)) return "provider";
    return settings.capabilities.asr === true ? "ok" : "capability";
  },
  autoSummaryEnabled: () => settings.capabilities.autoSummary,
  summaryFrozen: () => settings.capabilities.summaryFrozen,
  startNewConversation: () => createDraftTab(),
  openSearchQuery: (query) => openIntentSearch(query),
  exportActiveConversation: (format) => {
    void exportActiveConversation(format);
  },
  focusModelSwitcher: (tabId) => {
    const select = panelState.get(tabId)?.element.querySelector<HTMLSelectElement>("[data-provider-select]");
    select?.focus();
  },
  imageGateReason: () => {
    const config = activeApiConfig();
    return imageGateReason({
      providerSupports: isDeepSeekEndpoint(config.baseUrl),
      modelSupports: modelSupportsVision(config.model),
    });
  },
});

/* 侧边栏 / 抽屉模块：搜索、列表、选择模式、手势都由模块内部管理。 */
const sidebar = createSidebar(
  {
    getConversations: () => conversations,
    getActiveTab: () => getActiveTab(),
    conversationTitle: (conversation) => conversationTitle(conversation),
    formatDate: (timestamp) => formatDate(timestamp),
    isMobileLayout: () => isMobileLayout(),
  },
  {
    onSelectConversation: (conversationId) => openConversation(conversationId),
    onNewChat: () => createDraftTab(),
    onTogglePin: (conversationId) => void togglePinned(conversationId),
    onDeleteConversation: (conversationId) => void deleteConversationById(conversationId),
    onOpenSheet: (conversationId) => openConversationSheet(conversationId),
    onExportSelected: (format) => exportSelectedConversations(format as ExportFormatChoice),
    onDrawerChange: (open) => syncDrawerComposerInert(open),
  },
);

/**
 * 抽屉打开时输入区必须落在遮罩之下且不可聚焦：
 * 层级由 CSS 保证（composer 2 < 遮罩 510），这里补 inert，Tab 也进不去。
 */
function syncDrawerComposerInert(open: boolean): void {
  panelsEl.querySelectorAll<HTMLElement>(".composer-wrap").forEach((element) => {
    if (open) element.setAttribute("inert", "");
    else element.removeAttribute("inert");
  });
}

// 冷启动就按当前断点归位抽屉的 inert / aria-hidden，不等 boot 的绑定步骤。
sidebar.syncDrawerA11y();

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
    sidebar.renderList();
    showSaveFailure(error);
    return;
  }
  sidebar.renderList();
  showToast(next ? "已置顶" : "已取消置顶");
}

/* ------------------------------------------------------------------ */
/* 标签页                                                              */
/* ------------------------------------------------------------------ */

function tabTitle(tab: TabState): string {
  if (tab.kind === "dashboard") return "洞察";
  if (tab.kind === "search") return "AI 搜索";
  const conversation = getConversation(tab);
  if (!conversation) return tab.title || "新对话";
  return conversationTitle(conversation);
}

function tabIcon(tab: TabState): IconName {
  if (tab.kind === "dashboard") return "bar-chart";
  if (tab.kind === "search") return "search";
  if (tab.kind === "settings") return "settings";
  const conversation = getConversation(tab);
  const imported = conversation?.importedFrom || conversation?.source === "import";
  return imported ? "book-open" : "message-circle";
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
        <span class="tab-icon">${icon(tabIcon(tab))}</span>
        <span class="tab-label">${escapeHtml(tabTitle(tab))}</span>
        ${
          tab.kind === "dashboard"
            ? ""
            : `<button class="tab-close" type="button" data-close-tab="${escapeHtml(tab.id)}" aria-label="关闭标签">${icon("x")}</button>`
        }
      </div>`,
    )
    .join("");
  renderSideNav();
  syncWallpaperHeaderToggle();
}

/** 标题区快捷开关：只有桌面壳、开启设置、壁纸未关闭时存在。 */
function syncWallpaperHeaderToggle(): void {
  const wallpaper = settings.appearance.wallpaper;
  const shouldShow =
    settings.visual !== "legacy" &&
    wallpaper.headerQuickToggle &&
    wallpaper.mode !== "off" &&
    document.documentElement.dataset.shell !== "mobile";
  const existing = tabsEl.querySelector<HTMLElement>(".wallpaper-quick-toggle");
  document.documentElement.dataset.wallpaperQuickToggle = shouldShow ? "on" : "off";
  if (!shouldShow) {
    existing?.remove();
    return;
  }
  const native = wallpaper.mode === "native";
  if (existing) {
    existing.setAttribute("aria-pressed", String(native));
    existing.classList.toggle("is-on", native);
    existing.textContent = "原生背景";
    return;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = `wallpaper-quick-toggle${native ? " is-on" : ""}`;
  button.dataset.wallpaperQuickToggle = "true";
  button.setAttribute("aria-pressed", String(native));
  button.textContent = "原生背景";
  tabsEl.append(button);
}

/** 四视图导航只做入口，不新增 tab kind；当前视图高亮由这里统一刷。 */
function renderSideNav(): void {
  const activeKind = getActiveTab().kind;
  app.dataset.viewKind = activeKind;
  document.querySelectorAll<HTMLElement>("[data-view-kind]").forEach((button) => {
    const active = button.dataset.viewKind === activeKind;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-current", active ? "page" : "false");
    button.setAttribute("aria-pressed", String(active));
  });
}

function openSearchView(): void {
  let tab = tabs.find((item) => item.kind === "search");
  if (!tab) {
    tab = { id: "search", kind: "search", title: "AI 搜索", searchQuery: "" };
    tabs.push(tab);
  }
  setActiveTab(tab.id);
  const query = searchEl.value.trim();
  if (query) {
    openIntentSearch(query);
    return;
  }
  window.requestAnimationFrame(() => searchEl.focus());
}

function openView(kind: TabState["kind"]): void {
  if (kind === "conversation") {
    const current = getActiveTab();
    if (current.kind === "conversation") return;
    const lastConversation = [...tabs].reverse().find((tab) => tab.kind === "conversation");
    if (lastConversation) setActiveTab(lastConversation.id);
    else createDraftTab();
    return;
  }
  if (kind === "settings") {
    openSettingsTab();
    return;
  }
  if (kind === "search") {
    openSearchView();
    return;
  }
  let tab = tabs.find((item) => item.kind === "dashboard");
  if (!tab) {
    tab = { id: DASHBOARD_TAB, kind: "dashboard", title: "全局洞察" };
    tabs.push(tab);
  }
  setActiveTab(tab.id);
}

function setActiveTab(id: string): void {
  if (!tabs.some((tab) => tab.id === id)) return;
  const previous = getActiveTab();
  if (previous.id !== id) {
    stopSpeech();
    composer.cancelVoice("已切换会话，录音已取消");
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
  sidebar.renderList();
  for (const [panelId, state] of panelState) {
    state.element.classList.toggle("is-active", panelId === id);
    state.element.hidden = panelId !== id;
  }
  const tab = getActiveTab();
  if (isMobileLayout()) {
    if (tab.kind === "dashboard") openMobileInsights();
    else setMobileView(tab.kind === "settings" ? "settings" : "conversation");
  }
  if (tab.kind === "dashboard") ensureDashboardPanel();
  else if (tab.kind === "search") ensureSearchPanel(tab);
  else if (tab.kind === "settings") ensureSettingsPanel(tab);
  else ensureConversationPanel(tab);
  const panel = panelState.get(id)?.element;
  if (panel) {
    const scroller = panel.querySelector<HTMLElement>(".conv-scroll");
    if (scroller && tab.scrollTop) {
      scroller.scrollTop = tab.scrollTop;
      syncScrollTopButton(panel);
    }
    if (tab.kind === "dashboard") {
      window.requestAnimationFrame(() => insights.resize());
    }
  }
  updateFooterState();
  // 新面板的卡片位置变了，原生轻底要按新区域重算一次（rAF 后才有真实 rect）。
  if (settings.appearance.wallpaper.mode === "native") {
    window.requestAnimationFrame(() => refreshWallpaperTone());
  }
}

function updateFooterState(): void {
  const active = getActiveTab();
  document.getElementById("tab-settings")?.classList.toggle("is-active", active.kind === "settings");
}

function recordUsage(provider: ProviderConfig, usage: TokenUsage): void {
  usageStats = accumulateUsage(usageStats, usage, provider.model, localDateKey(Date.now()));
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
      webSearch: settings.capabilities.webSearch,
    };
    // 新对话标签插入到当前活动标签旁边，让用户感觉是"从这里分出去的"。
    const activeIdx = tabs.findIndex((item) => item.id === activeTabId);
    const insertAt = activeIdx >= 0 ? activeIdx + 1 : tabs.length;
    tabs.splice(insertAt, 0, tab);
  }
  setActiveTab(tab.id);
  if (isMobileLayout()) sidebar.closeDrawer();
  // 打开会话默认停在最新一条；二次校正兜住 Markdown/图片的延迟布局。
  window.requestAnimationFrame(() => {
    chatArea.scrollToBottom(tab.id);
    window.setTimeout(() => chatArea.scrollToBottom(tab.id), 150);
  });
}

let searchDebounce = 0;
let searchRequestSeq = 0;
/** 正在请求该 query 的 AI 摘要；防止切标签时重复付费。 */
let searchPendingQuery = "";
/** 新查询开始时中断上一次请求，旧请求的结果与 token 都不再浪费。 */
let searchAbortController: AbortController | null = null;
let searchWebRequestSeq = 0;
let searchWebPendingQuery = "";
let searchWebAbortController: AbortController | null = null;
/** 检索页筛选：只在本地数组上过滤，不发任何网络请求。 */
const searchFilters: SearchFilterState = { ...DEFAULT_SEARCH_FILTERS };

function searchWebEnabled(): boolean {
  return isDeepSeekEndpoint(activeApiConfig().baseUrl) && settings.capabilities.webSearch === true;
}

function renderSearchWeb(
  webEl: HTMLElement,
  webCount: HTMLElement,
  hits: SearchHit[],
  error?: string,
): void {
  if (error) {
    webCount.textContent = "请求失败";
    webEl.innerHTML = `<p class="api-error-inline">${escapeHtml(error)}</p>`;
    return;
  }
  webCount.textContent = `${hits.length} 条网页来源`;
  if (!hits.length) {
    webEl.innerHTML = `<div class="search-empty-block"><p>未检索到可靠来源。</p></div>`;
    return;
  }
  const sorted = mergeSearchHits([], hits)
    .filter((item): item is MergedSearchHit & { kind: "web" } => item.kind === "web")
    .map((item) => item.hit);
  webEl.innerHTML = sorted
    .map((hit) => {
      const site = hit.site || (() => {
        try {
          return new URL(hit.url).hostname.replace(/^www\./, "");
        } catch {
          return hit.url;
        }
      })();
      const date = /^\d{4}-\d{2}-\d{2}/.exec(hit.publishedAt ?? "")?.[0] ?? "";
      return `<button class="search-hit is-web" type="button" data-search-web-url="${escapeHtml(hit.url)}">
        <span class="search-hit-index is-web" aria-hidden="true">WEB</span>
        <div class="search-hit-head">
          <strong>${escapeHtml(hit.title)}</strong>
          <span class="search-hit-score">${hit.score.toFixed(2)}</span>
        </div>
        <span class="search-hit-snippet">${escapeHtml(hit.snippet || hit.summary || "打开原文查看正文")}</span>
        <div class="search-hit-meta">
          <span>${escapeHtml(site)}${date ? ` · ${escapeHtml(date)}` : ""}</span>
          <span>打开原文 →</span>
        </div>
      </button>`;
    })
    .join("");
}

function loadSearchWeb(tab: TabState, query: string, webEl: HTMLElement, webCount: HTMLElement, webDetail: HTMLElement): void {
  if (tab.searchWebQuery === query && tab.searchWebHits) {
    renderSearchWeb(webEl, webCount, tab.searchWebHits);
    return;
  }
  if (searchWebPendingQuery === query) return;
  const seq = ++searchWebRequestSeq;
  searchWebPendingQuery = query;
  searchWebAbortController?.abort();
  const controller = new AbortController();
  searchWebAbortController = controller;
  webDetail.hidden = true;
  webCount.textContent = "正在检索…";
  webEl.innerHTML = `<div class="search-loading"><span class="typing-dots"><i></i><i></i><i></i></span> 正在检索网页来源…</div>`;
  void searchWeb(activeApiConfig(), query, controller.signal, 8)
    .then((hits) => {
      if (seq !== searchWebRequestSeq) return;
      searchWebPendingQuery = "";
      tab.searchWebQuery = query;
      tab.searchWebHits = hits;
      renderSearchWeb(webEl, webCount, hits);
    })
    .catch((error) => {
      if (seq !== searchWebRequestSeq) return;
      searchWebPendingQuery = "";
      if (controller.signal.aborted) return;
      renderSearchWeb(webEl, webCount, [], apiErrorText(error));
    });
}

async function openSearchWebPreview(tabId: string, url: string): Promise<void> {
  const panel = panelState.get(tabId)?.element;
  const detail = panel?.querySelector<HTMLElement>("[data-search-web-detail]");
  if (!detail) return;
  detail.hidden = false;
  detail.innerHTML = `<div class="search-loading"><span class="typing-dots"><i></i><i></i><i></i></span> 正在取回正文…</div>`;
  try {
    const page = await fetchPage(activeApiConfig(), url);
    detail.innerHTML = `<div class="search-web-preview">
      <h4>${escapeHtml(page.title)}</h4>
      <p class="search-web-meta">${escapeHtml(page.site)} · <a href="${escapeHtml(page.url)}" data-external-url="${escapeHtml(page.url)}">${escapeHtml(page.url)}</a></p>
      <p class="search-web-summary">${escapeHtml(summarizePage(page.content))}</p>
      <button class="text-button" type="button" data-external-url="${escapeHtml(page.url)}">在浏览器打开原文</button>
    </div>`;
  } catch (error) {
    const reason = error instanceof FetchPageError ? error.reason : "network";
    const fallbackText = fetchFallbackText(reason);
    showToast(fallbackText, "info");
    const opened = await openExternalUrl(url);
    detail.innerHTML = `<p class="search-web-fallback">${escapeHtml(fallbackText)}${opened ? "" : "（系统浏览器打开失败）"}</p>`;
  }
}

function searchOption(value: string, label: string, selected: string): string {
  const isSelected = value === selected ? " selected" : "";
  return `<option value="${escapeHtml(value)}"${isSelected}>${escapeHtml(label)}</option>`;
}

/** 筛选控件每次刷新重建，事件由 section 上的委托统一接管。 */
function searchFilterControlsHtml(): string {
  const timeOptions = [
    ["all", "全部时间"],
    ["7d", "最近 7 天"],
    ["30d", "最近 30 天"],
    ["90d", "最近 90 天"],
  ] as const;
  const sourceOptions = [
    ["all", "全部来源"],
    ["api", "API 对话"],
    ["import", "导入对话"],
  ] as const;
  const models = modelOptions(conversations);
  if (searchFilters.model !== "all" && !models.includes(searchFilters.model)) models.unshift(searchFilters.model);
  const categories = categoryOptions(conversations);
  if (searchFilters.category !== "all" && !categories.includes(searchFilters.category)) {
    categories.unshift(searchFilters.category);
  }
  const activeCount = searchFilterCount(searchFilters);
  return `
    <label class="search-filter">
      <span>时间</span>
      <select data-search-filter="time">${timeOptions.map(([value, label]) => searchOption(value, label, searchFilters.time)).join("")}</select>
    </label>
    <label class="search-filter">
      <span>模型</span>
      <select data-search-filter="model">
        ${searchOption("all", "全部模型", searchFilters.model)}
        ${models.map((model) => searchOption(model, model, searchFilters.model)).join("")}
      </select>
    </label>
    <label class="search-filter">
      <span>来源</span>
      <select data-search-filter="source">${sourceOptions.map(([value, label]) => searchOption(value, label, searchFilters.source)).join("")}</select>
    </label>
    <label class="search-filter">
      <span>标签</span>
      <select data-search-filter="category">
        ${searchOption("all", "全部标签", searchFilters.category)}
        ${categories.map((category) => searchOption(category, category, searchFilters.category)).join("")}
      </select>
    </label>
    <button class="search-filter-reset" type="button" data-search-reset${activeCount === 0 ? " disabled" : ""}>重置${activeCount > 0 ? `（${activeCount}）` : ""}</button>`;
}

function invalidateSearchSummary(tab: TabState): void {
  tab.searchCachedQuery = undefined;
  tab.searchCachedHtml = undefined;
  tab.searchCachedKey = undefined;
  tab.searchCachedRevision = undefined;
  // 筛选变了，正在飞的旧摘要立刻作废：既避免旧结果覆盖新筛选，也省一次无用的模型调用。
  searchAbortController?.abort();
  searchAbortController = null;
  searchPendingQuery = "";
  searchRequestSeq += 1;
}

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
      <div class="search-filter-bar" data-search-filters role="group" aria-label="检索筛选"></div>
      <section class="search-result-block">
        <div class="search-block-head"><h3>本地记忆片段</h3><span data-search-count></span></div>
        <div class="search-local-list" data-search-local></div>
      </section>
      <section class="search-result-block" data-search-web-section hidden>
        <div class="search-block-head"><h3>网页来源</h3><span data-search-web-count></span></div>
        <div class="search-local-list" data-search-web></div>
        <div class="search-web-detail" data-search-web-detail hidden></div>
      </section>
      <section class="search-result-block">
        <div class="search-block-head"><h3>AI 摘要</h3><span class="search-live">本地检索 + 当前模型</span></div>
        <div class="search-summary" data-search-summary></div>
      </section>
    </div>`;
  section.addEventListener("change", (event) => {
    const select = (event.target as HTMLElement).closest<HTMLSelectElement>("[data-search-filter]");
    if (!select?.dataset.searchFilter) return;
    (searchFilters as unknown as Record<string, string>)[select.dataset.searchFilter] = select.value;
    invalidateSearchSummary(tab);
    tab.searchSummaryDirty = true;
    // 筛选是本地操作：只重排本地结果，不自动触发付费摘要。
    searchAbortController?.abort();
    searchAbortController = null;
    searchPendingQuery = "";
    refreshSearchPanel(tab, { skipSummary: true });
  });
  section.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-search-reset]")) {
      Object.assign(searchFilters, DEFAULT_SEARCH_FILTERS);
      invalidateSearchSummary(tab);
      tab.searchSummaryDirty = true;
      searchAbortController?.abort();
      searchAbortController = null;
      searchPendingQuery = "";
      refreshSearchPanel(tab, { skipSummary: true });
      return;
    }
    if (target.closest("[data-search-resummarize]")) {
      // 重新总结：先清掉旧缓存键/版本，避免 dataChanged 再次拦回过期提示。
      invalidateSearchSummary(tab);
      tab.searchSummaryDirty = false;
      refreshSearchPanel(tab);
    }
  });
  panelsEl.append(section);
  panelState.set(tab.id, { element: section });
  refreshSearchPanel(tab);
  return section;
}

function refreshSearchPanel(tab: TabState, options: { skipSummary?: boolean } = {}): void {
  const state = panelState.get(tab.id);
  if (!state) return;
  const query = tab.searchQuery?.trim() ?? "";
  const queryEl = state.element.querySelector<HTMLElement>("[data-search-query]");
  const countEl = state.element.querySelector<HTMLElement>("[data-search-count]");
  const localEl = state.element.querySelector<HTMLElement>("[data-search-local]");
  const summaryEl = state.element.querySelector<HTMLElement>("[data-search-summary]");
  const webSection = state.element.querySelector<HTMLElement>("[data-search-web-section]");
  const webEl = state.element.querySelector<HTMLElement>("[data-search-web]");
  const webCount = state.element.querySelector<HTMLElement>("[data-search-web-count]");
  const webDetail = state.element.querySelector<HTMLElement>("[data-search-web-detail]");
  const filterEl = state.element.querySelector<HTMLElement>("[data-search-filters]");
  if (!queryEl || !countEl || !localEl || !summaryEl || !webSection || !webEl || !webCount || !webDetail || !filterEl) return;
  filterEl.innerHTML = searchFilterControlsHtml();
  const filtered = filterConversations(conversations, searchFilters);
  const refs = query ? retrieveMemory(query, filtered, undefined, 6) : [];
  const filterCount = searchFilterCount(searchFilters);
  const baseKey = `${query}|${searchFilterSignature(searchFilters)}`;
  const revision = conversationRevision(conversations);
  const dataChanged =
    tab.searchCachedKey === baseKey &&
    tab.searchCachedRevision !== undefined &&
    tab.searchCachedRevision !== revision;
  queryEl.textContent = query
    ? filterCount > 0
      ? `「${query}」· 本地筛选后 ${filtered.length}/${conversations.length} 条记忆，再交给模型总结。`
      : `「${query}」· 先检索本地 ${conversations.length} 条记忆，再交给模型总结。本地筛选不产生额外费用。`
    : "在左上角搜索框输入关键词，回车开始检索；也可以直接点一条历史记录。";
  countEl.textContent = query ? `${refs.length} 个片段${filterCount > 0 ? " · 已筛选" : ""}` : "等待关键词";
  localEl.innerHTML = refs.length
    ? refs
        .map((ref, refIndex) => {
          const conversation = conversations.find((item) => item.id === ref.conversationId);
          const cardText = ref.cardSnippet ?? ref.snippet;
          // 旧索引没有 messageIndex 时才退回片段匹配；新索引由 memory.ts 精确给出。
          const hitIndex =
            ref.messageIndex ??
            (conversation?.messages.findIndex((message) => message.content.includes(cardText.slice(0, 24))) ??
              -1);
          const platform = conversation ? platformLabel(conversation.platform) : "本地";
          const date = conversation ? formatDate(conversation.updatedAt) : "";
          const model = conversation ? conversationModel(conversation) : "";
          const category = conversation ? conversationCategory(conversation) : "";
          const meta = [platform, model || UNLABELED_MODEL, category || UNCATEGORIZED_LABEL]
            .filter(Boolean)
            .join(" · ");
          // data-cite-index 与 AI 正文里的 [n] 角标一一对应。
          return `<button class="search-hit" type="button" data-cite-index="${refIndex + 1}" data-search-conversation="${escapeHtml(ref.conversationId)}" data-search-message="${hitIndex}">
            <span class="search-hit-index" aria-hidden="true">${String(refIndex + 1).padStart(2, "0")}</span>
            <div class="search-hit-head">
              <strong><span class="search-hit-bracket">[${refIndex + 1}]</span>${escapeHtml(ref.title)}</strong>
              <span class="search-hit-score">${ref.score.toFixed(2)}</span>
            </div>
            <span class="search-hit-snippet">${highlightSnippet(cardText, query)}</span>
            <div class="search-hit-meta">
              <span>本地对话/记忆 · ${escapeHtml(meta)}</span>
              <span>${escapeHtml(date)}</span>
              <svg class="search-hit-arrow" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>
            </div>
          </button>`;
        })
        .join("")
    : `<div class="search-empty-block">
        <p>${filterCount > 0 ? "当前筛选下没有匹配片段。" : "本地记忆里没有匹配片段。"}</p>
        <button class="button primary" type="button" data-action="ask-model">直接问模型</button>
      </div>`;
  if (!query) {
    webSection.hidden = true;
    webEl.innerHTML = "";
    webDetail.hidden = true;
    summaryEl.innerHTML = `<p class="search-empty">输入一个较长的问题，自动触发本地检索与 AI 总结。</p>`;
    return;
  }
  // 网页来源是独立检索：非官方地址或能力未开时不显示入口，本地召回不受影响。
  if (!searchWebEnabled() || !activeProvider()?.apiKey.trim()) {
    webSection.hidden = true;
    webEl.innerHTML = "";
    webDetail.hidden = true;
  } else {
    webSection.hidden = false;
    loadSearchWeb(tab, query, webEl, webCount, webDetail);
  }
  if (!activeProvider()?.apiKey.trim()) {
    summaryEl.innerHTML = `<p class="search-empty">配置模型 API 后，会在这里生成基于本地片段的总结。</p>`;
    return;
  }
  // 筛选变化不自动重跑摘要：先展示提示，用户点按钮才产生模型费用。
  if (options.skipSummary || tab.searchSummaryDirty) {
    summaryEl.innerHTML = `<div class="search-empty-block search-summary-stale">
      <p>筛选已更新。本地结果已重排，旧摘要不再对应当前筛选。</p>
      <button class="button" type="button" data-search-resummarize>按当前筛选重新总结</button>
    </div>`;
    return;
  }
  // 数据版本变了但筛选没变：旧摘要只标过期，不自动重算，避免后台烧 token。
  if (dataChanged) {
    summaryEl.innerHTML = `<div class="search-empty-block search-summary-stale">
      <p>本地记忆已更新，旧摘要可能已经过期。</p>
      <button class="button" type="button" data-search-resummarize>按当前记忆重新总结</button>
    </div>`;
    return;
  }
  // 同一 query + 同一筛选 + 同一数据版本才复用：切回标签/重复刷新都不再付费。
  if (tab.searchCachedKey === baseKey && tab.searchCachedRevision === revision && tab.searchCachedHtml) {
    summaryEl.innerHTML = tab.searchCachedHtml;
    hardenCodeBlocks(summaryEl);
    return;
  }
  if (searchPendingQuery === query) return;
  const seq = ++searchRequestSeq;
  // 旧请求立刻中断：既省网络与 token，也让「改了查询马上回车」不再等前一次返回。
  searchAbortController?.abort();
  const controller = new AbortController();
  searchAbortController = controller;
  searchPendingQuery = query;
  summaryEl.innerHTML = `<div class="search-loading"><span class="typing-dots"><i></i><i></i><i></i></span> 正在阅读本地记忆并总结…</div>`;
  void completeOnce(
    activeApiConfig(),
    [
      { role: "system", content: SEARCH_SUMMARY_SYSTEM_PROMPT },
      { role: "user", content: buildSearchSummaryContext(query, refs) },
    ],
    controller.signal,
  )
    .then((answer) => {
      if (seq !== searchRequestSeq) return;
      searchPendingQuery = "";
      // 正文不出现 [1][2]：模型自己写进来的角标也在这里兜底删掉。
      const clean = stripBracketCitations(answer).trim();
      const html = clean
        ? renderMarkdown(clean)
        : `<p class="search-empty">模型没有返回内容。</p>`;
      summaryEl.innerHTML = html;
      hardenCodeBlocks(summaryEl);
      tab.searchCachedQuery = query;
      tab.searchCachedKey = baseKey;
      tab.searchCachedRevision = revision;
      tab.searchCachedHtml = html;
      // 请求飞的过程中如果又导入/新增了消息，本次摘要只对旧版本负责。
      tab.searchSummaryDirty = conversationRevision(conversations) !== revision;
    })
    .catch((error) => {
      if (seq !== searchRequestSeq) return;
      searchPendingQuery = "";
      if (controller.signal.aborted) return;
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
    tab.searchCachedKey = undefined;
  tab.searchCachedRevision = undefined;
    tab.searchCachedHtml = undefined;
    tab.searchQuery = text;
    tab.searchSummaryDirty = false;
  }
  setActiveTab(tab.id);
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
    webSearch: settings.capabilities.webSearch,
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
  if (removed.kind === "settings") {
    const card = panelState.get(tabId)?.element.querySelector(".modal-card");
    if (card) settingsModal.appendChild(card);
  }
  tabs.splice(index, 1);
  panelState.get(tabId)?.element.remove();
  panelState.delete(tabId);
  if (activeTabId === tabId) {
    const next = tabs[Math.max(0, index - 1)] ?? tabs[0];
    setActiveTab(next.id);
  } else {
    renderTabs();
  }
}

/* ------------------------------------------------------------------ */
/* 洞察面板                                                            */
/* ------------------------------------------------------------------ */

/** 洞察页平台筛选；R16：仅前端状态，不持久化。 */
let dashboardPlatform: ChatPlatform | "all" = "all";
/** 洞察页周期筛选：仅前端状态，默认全部，不持久化。 */
let dashboardRange: InsightsRange = "all";

/** 洞察 module：统计口径、关键词派生与双端图表生命周期都收在 insights-view 内。 */
const insights = createInsightsView({
  conversations: () => conversations,
  platform: () => dashboardPlatform,
  range: () => dashboardRange,
  theme: () => resolvedTheme(),
});

function rangePillsHtml(): string {
  const options: { value: InsightsRange; label: string }[] = [
    { value: "all", label: "全部" },
    { value: "7", label: "近 7 天" },
    { value: "30", label: "近 30 天" },
    { value: "365", label: "近 365 天" },
  ];
  return options
    .map(
      (option) =>
        `<button class="range-pill ${option.value === dashboardRange ? "is-active" : ""}" type="button" data-action="filter-range" data-range="${option.value}" aria-pressed="${option.value === dashboardRange}">${option.label}</button>`,
    )
    .join("");
}

interface RecentMemoryItem {
  conversation: UniversalConversation;
  refs: number;
}

function buildRecentMemories(): RecentMemoryItem[] {
  return insights
    .filteredConversations()
    .map((conversation) => ({
      conversation,
      refs: conversation.messages.reduce((total, message) => total + (message.memoryRefs?.length ?? 0), 0),
    }))
    .filter((item) => item.refs > 0)
    .sort((a, b) => b.refs - a.refs || b.conversation.updatedAt - a.conversation.updatedAt)
    .slice(0, 3);
}

function platformLabel(platform: ChatPlatform): string {
  return PLATFORM_META.find((item) => item.id === platform)?.label ?? platform;
}

/** 导入只支持这三个平台；统计筛选不再展示永远为空的其它平台。 */
const IMPORT_PLATFORM_FILTERS = new Set(["all", "deepseek", "chatgpt", "claude"]);

function platformPillsHtml(): string {
  return PLATFORM_META.filter((meta) => IMPORT_PLATFORM_FILTERS.has(meta.id)).map((meta) => {
    const active = meta.id === dashboardPlatform ? "is-active" : "";
    const iconMarkup =
      meta.id === "all"
        ? ""
        : `<img src="${PLATFORM_ICONS[meta.id as ChatPlatform]}" alt="" width="14" height="14" />`;
    const label = meta.id === "all" ? "全部平台" : meta.label;
    return `<button class="platform-pill ${active}" type="button" data-action="filter-platform" data-platform="${meta.id}" aria-pressed="${meta.id === dashboardPlatform}">${iconMarkup}<span>${escapeHtml(label)}</span></button>`;
  }).join("");
}

function ensureDashboardPanel(): HTMLElement {
  const existing = panelState.get(DASHBOARD_TAB);
  if (existing) return existing.element;
  const section = document.createElement("section");
  section.className = "tab-panel dashboard-panel";
  section.dataset.tabId = DASHBOARD_TAB;
  section.innerHTML = `
    <div class="dashboard-scroll">
      <div class="dashboard-grid">
        <header class="dashboard-head">
          <div>
            <p class="eyebrow">INSIGHT / LOCAL MEMORY</p>
            <h1>统计</h1>
            <p class="dashboard-subtitle">只统计本机 IndexedDB 中的对话，不上传、不估算。</p>
          </div>
          <button class="button secondary has-icon" type="button" data-action="import-history"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>导入历史</button>
        </header>
        <form class="dashboard-recall" data-recall-form>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          <input id="dashboard-recall-input" type="search" autocomplete="off" placeholder="描述你的想法，我来帮你回忆" aria-label="描述你的想法，我来帮你回忆" />
          <button class="button primary" type="button" data-action="recall">回忆</button>
        </form>
        <nav class="platform-pills" data-platform-pills aria-label="按平台筛选">${platformPillsHtml()}</nav>
        <nav class="range-pills" data-range-pills aria-label="按周期筛选">${rangePillsHtml()}</nav>
        <div class="stats-grid">
          <article class="stat-card"><header><span class="stat-label">对话数</span><svg class="stat-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></header><strong data-stat="conversations">0</strong><span class="stat-foot">本地对话</span></article>
          <article class="stat-card"><header><span class="stat-label">消息数</span><svg class="stat-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4h16v12H7l-3 3z"/></svg></header><strong data-stat="messages">0</strong><span class="stat-foot">API + 导入</span></article>
          <article class="stat-card"><header><span class="stat-label">正文字符</span><svg class="stat-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7V5h16v2"/><path d="M12 5v14"/><path d="M9 19h6"/></svg></header><strong data-stat="characters">0</strong><span class="stat-foot">不含思考内容</span></article>
          <article class="stat-card"><header><span class="stat-label">活跃天</span><svg class="stat-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/></svg></header><strong data-stat="activeDays">0</strong><span class="stat-foot">有记录日期</span></article>
        </div>
        <section class="chart-card heat-card">
          <header class="chart-head"><div><h2>活跃度热力图</h2><p>最近 365 天 · 每天的消息密度</p></div><span class="chart-tag">365 DAYS</span></header>
          <div class="heatmap-chart" data-chart="heatmap"></div>
          <div class="heat-legend" aria-label="活跃度图例：较少到较密集">
            <span>较少</span>
            <i class="heat-cell is-empty" aria-hidden="true"></i>
            <i class="heat-cell is-l1" aria-hidden="true"></i>
            <i class="heat-cell is-l2" aria-hidden="true"></i>
            <i class="heat-cell is-l3" aria-hidden="true"></i>
            <i class="heat-cell is-l4" aria-hidden="true"></i>
            <span>较密集</span>
          </div>
        </section>
        <section class="chart-card word-card">
          <header class="chart-head"><div><h2>记忆关键词</h2><p>只统计你的提问，按 TF-IDF 排序</p></div><span class="chart-tag">TF-IDF</span></header>
          <div class="wordcloud-chart" data-chart="wordcloud"></div>
        </section>
        <section class="chart-card recent-card" data-recent-card hidden>
          <header class="chart-head"><div><h2>最近记忆</h2><p>按引用条数排序，点击打开阅读</p></div><span class="chart-tag">MEMORY REFS</span></header>
          <div class="recent-list" data-recent-list></div>
        </section>
        <section class="chart-card source-card">
          <header class="chart-head"><div><h2>数据源占比</h2><p>API 生成与导入历史的对话占比</p></div><span class="chart-tag">SOURCE</span></header>
          <div class="source-share" data-source-share></div>
        </section>
        <section class="chart-card keyword-card">
          <header class="chart-head"><div><h2>关键词分布</h2><p>TF-IDF 权重最高的 8 个词</p></div><span class="chart-tag">TOP 8</span></header>
          <div class="keyword-chart" data-chart="keywords"></div>
        </section>
        <section class="onboarding-card" data-onboarding hidden>
          <p class="eyebrow">FIRST RUN / 三十秒开始</p>
          <h2>让本地记忆开始生长</h2>
          <p>你的对话只保存在本机。导入自己的历史后，洞察会按真实数据生成。</p>
          <div class="onboarding-actions">
            <button class="button primary" type="button" data-action="import-history">导入历史 JSON / ZIP</button>
          </div>
          <span class="onboarding-foot">不联网 · 不上传 · 不需要扩展或本地服务</span>
        </section>
      </div>
    </div>`;
  panelsEl.append(section);
  panelState.set(DASHBOARD_TAB, { element: section });
  insights.mountDesktop(section);
  refreshDashboard();
  return section;
}

/** 筛选胶囊的选中态由筛选状态唯一决定，桌面与手机共用。 */
function syncFilterPills(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>(".platform-pill").forEach((pill) => {
    const active = pill.dataset.platform === dashboardPlatform;
    pill.classList.toggle("is-active", active);
    pill.setAttribute("aria-pressed", String(active));
  });
  root.querySelectorAll<HTMLElement>(".range-pill").forEach((pill) => {
    const active = pill.dataset.range === dashboardRange;
    pill.classList.toggle("is-active", active);
    pill.setAttribute("aria-pressed", String(active));
  });
}

function refreshDashboard(): void {
  const element = panelState.get(DASHBOARD_TAB)?.element;
  if (!element) return;
  const onboarding = element.querySelector<HTMLElement>("[data-onboarding]");
  if (onboarding) onboarding.hidden = conversations.length > 0;
  syncFilterPills(element);
  const recentCard = element.querySelector<HTMLElement>("[data-recent-card]");
  const recentList = element.querySelector<HTMLElement>("[data-recent-list]");
  if (recentCard && recentList) {
    const items = buildRecentMemories();
    recentCard.hidden = items.length === 0;
    recentList.innerHTML = items
      .map(
        (item) => `<button class="recent-item" type="button" data-action="open-recent" data-conversation-id="${escapeHtml(item.conversation.id)}">
          <span class="recent-title">${escapeHtml(conversationTitle(item.conversation))}</span>
          <span class="recent-meta">${escapeHtml(platformLabel(item.conversation.platform))} · ${escapeHtml(formatDate(item.conversation.updatedAt))} · ${item.refs} 条引用</span>
        </button>`,
      )
      .join("");
  }
  insights.refresh();
}

/* ------------------------------------------------------------------ */
/* 对话面板                                                            */
/* ------------------------------------------------------------------ */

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
    ${renderChrome(currentShell, {
      title: "新对话",
      meta: "尚未开始",
      badge: "CONTEXT · 10 MSG",
      branch: "",
      readMode: app.dataset.readMode === "read",
    })}
    <div class="conversation-body">
      <div class="conv-scroll">
        <div class="messages" data-messages></div>
      </div>
      <aside class="conv-outline" data-outline hidden aria-label="消息大纲"></aside>
      <button class="chat-scroll-top" type="button" data-action="scroll-top" title="回到顶部" aria-label="回到顶部" hidden>↑</button>
    </div>
    ${composer.renderMarkup(tab.id)}`;
  panelsEl.append(section);
  panelState.set(tab.id, { element: section });
  refreshConversationPanel(tab);
  if (!tab.scrollTop) {
    window.requestAnimationFrame(() => {
      chatArea.scrollToBottom(tab.id);
      window.setTimeout(() => chatArea.scrollToBottom(tab.id), 150);
    });
  }
  return section;
}

const outlineObservers = new Map<string, IntersectionObserver>();

/**
 * 「回到顶部」只在向上滚动超过一屏时出现。
 * 打开会话、切回标签时都按实际滚动位置重算，不依赖 CSS 的 :has。
 */
function syncScrollTopButton(panel: HTMLElement): void {
  const button = panel.querySelector<HTMLElement>('[data-action="scroll-top"]');
  const scroller = panel.querySelector<HTMLElement>(".conv-scroll");
  if (!button || !scroller) return;
  const fromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  button.hidden = scrollTopButtonHidden({ scrollTop: scroller.scrollTop, fromBottom, viewport: scroller.clientHeight });
}

function renderConversationOutline(tab: TabState, conversation: UniversalConversation | undefined, section: HTMLElement): void {
  const outline = section.querySelector<HTMLElement>("[data-outline]");
  const scroller = section.querySelector<HTMLElement>(".conv-scroll");
  if (!outline || !scroller) return;
  outlineObservers.get(tab.id)?.disconnect();
  outlineObservers.delete(tab.id);
  const userMessages = conversation
    ? conversation.messages.map((message, index) => ({ message, index })).filter((item) => item.message.role === "user")
    : [];
  // 桌面阅读三栏：大纲常驻；手机阅读：同一份内容作为「目录」浮层，默认由 CSS 隐藏。
  outline.hidden = false;
  outline.innerHTML = `<div class="outline-head">
      <p class="outline-title">${isMobileLayout() ? "目录" : "大纲"}</p>
      <span class="outline-count">${userMessages.length} 项</span>
    </div>
    ${userMessages.length === 0
      ? `<p class="outline-empty">还没有用户提问</p>`
      : `<div class="outline-list">${userMessages
          .map((item, order) => {
            // 带文件的提问：大纲只显示用户输入与文件名，不把整篇附件铺进目录。
            const label = item.message.files?.length
              ? stripPromptFileBlocks(item.message.content) || `📄 ${item.message.files[0]?.name ?? "附件"}`
              : item.message.content;
            return `<button type="button" class="outline-item" data-outline-index="${item.index}" title="${escapeHtml(label.slice(0, 80))}">
        <span>${String(order + 1).padStart(2, "0")}</span>${escapeHtml(label.replace(/\s+/g, " ").slice(0, 52))}
      </button>`;
          })
          .join("")}</div>`}`;
  if (userMessages.length === 0) return;
  const items = Array.from(outline.querySelectorAll<HTMLButtonElement>(".outline-item"));
  items[0]?.classList.add("is-active");
  items.forEach((item) => {
    item.addEventListener("click", () => {
      const index = Number(item.dataset.outlineIndex);
      const messageEl = section.querySelector<HTMLElement>(`.message[data-message-index="${index}"]`);
      if (!messageEl) {
        // 渲染窗口只保留最近 60 条，更早的提问不在 DOM 里：给一句可执行的提示，别点了没反应。
        showToast("这条提问在更早的消息里，先向上滚动加载", "info");
        return;
      }
      // 主动跳转要取消「跟随底部」，否则内容一长高又被拽回末尾。
      chatArea.unpin(tab.id);
      // offsetTop 依赖 offsetParent，消息容器有多层包裹时会算错，按相对滚动区的位置换算。
      const offset =
        messageEl.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      scroller.scrollTo({ top: Math.max(0, offset - 18), behavior: "smooth" });
      // 长距离跳转会跨过「加载更早消息」的触发线，插入旧消息后锚点会漂移，动画结束再校正一次（两次兜底）。
      const realign = (): void => {
        const current = section.querySelector<HTMLElement>(`.message[data-message-index="${index}"]`);
        if (!current) return;
        const top =
          current.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
        scroller.scrollTo({ top: Math.max(0, top - 18) });
      };
      window.setTimeout(realign, 500);
      window.setTimeout(realign, 1200);
      items.forEach((entry) => entry.classList.toggle("is-active", entry === item));
      // 手机「目录」是浮层：跳转后自动收起，把正文还给读者。
      if (isMobileLayout()) {
        const app = document.getElementById("app");
        if (app) app.dataset.readToc = "";
        section.querySelector<HTMLElement>('[data-action="toggle-read-toc"]')?.setAttribute("aria-expanded", "false");
      }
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

/* ---------------- 长期记忆条目 ---------------- */

let editingMemoryId: string | null = null;

function memoryKeysValue(keys: string[] | undefined): string {
  return (keys ?? []).join(", ");
}

function parseMemoryKeys(value: string): string[] {
  return value
    .split(/[,，、]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 20);
}

function renderMemoryEntries(): void {
  const containers = document.querySelectorAll<HTMLElement>("[data-memory-list]");
  if (containers.length === 0) return;
  const entries = settings.memoryEntries;
  const html =
    entries.length === 0
      ? `<p class="memory-entry-empty">还没有长期记忆条目。把稳定的偏好、项目约定或人物设定写进来，避免每次重复解释。</p>`
      : entries
          .map((entry) => {
            const badges = [
              entry.constant ? "常驻" : "",
              entry.position === "after" ? "提问后" : "提问前",
              entry.enabled ? "" : "已停用",
            ]
              .filter(Boolean)
              .join(" · ");
            const keys = entry.constant
              ? "每轮注入"
              : entry.keys.length > 0
                ? `关键词：${entry.keys.join(" / ")}`
                : "无关键词";
            return `<div class="memory-entry-item${entry.enabled ? "" : " is-disabled"}">
              <div class="memory-entry-main">
                <div class="memory-entry-head"><strong>${escapeHtml(entry.title)}</strong><span>${escapeHtml(badges)}</span></div>
                <p class="memory-entry-meta">${escapeHtml(keys)}</p>
                <p class="memory-entry-preview">${escapeHtml(sliceByCodePoints(entry.content, 120))}${codePointLength(entry.content) > 120 ? "…" : ""}</p>
              </div>
              <div class="memory-entry-actions">
                <button class="button ghost" type="button" data-memory-edit="${escapeHtml(entry.id)}">编辑</button>
                <button class="button ghost" type="button" data-memory-toggle="${escapeHtml(entry.id)}">${entry.enabled ? "停用" : "启用"}</button>
                <button class="button ghost danger-text" type="button" data-memory-delete="${escapeHtml(entry.id)}">删除</button>
              </div>
            </div>`;
          })
          .join("");
  containers.forEach((container) => {
    container.innerHTML = html;
  });
}

function openMemoryEditor(id?: string): void {
  const entry = id ? settings.memoryEntries.find((item) => item.id === id) : undefined;
  editingMemoryId = entry?.id ?? null;
  const title = document.getElementById("memory-modal-title");
  if (title) title.textContent = entry ? "编辑长期记忆" : "新增长期记忆";
  const setValue = (inputId: string, next: string): void => {
    const input = document.getElementById(inputId) as HTMLInputElement | HTMLTextAreaElement | null;
    if (input) input.value = next;
  };
  setValue("memory-title", entry?.title ?? "");
  setValue("memory-keys", memoryKeysValue(entry?.keys));
  setValue("memory-secondary", memoryKeysValue(entry?.secondaryKeys));
  setValue("memory-content", entry?.content ?? "");
  const logic = document.getElementById("memory-logic") as HTMLSelectElement | null;
  if (logic) logic.value = entry?.logic ?? "any";
  const position = document.getElementById("memory-position") as HTMLSelectElement | null;
  if (position) position.value = entry?.position ?? "before";
  const constant = document.getElementById("memory-constant") as HTMLInputElement | null;
  if (constant) constant.checked = entry?.constant ?? false;
  document.getElementById("memory-modal")?.classList.remove("hidden");
  window.setTimeout(() => (document.getElementById("memory-title") as HTMLInputElement | null)?.focus(), 0);
}

function closeMemoryEditor(): void {
  editingMemoryId = null;
  document.getElementById("memory-modal")?.classList.add("hidden");
}

function saveMemoryEntry(): void {
  const title = (document.getElementById("memory-title") as HTMLInputElement | null)?.value.trim() ?? "";
  const keys = parseMemoryKeys((document.getElementById("memory-keys") as HTMLInputElement | null)?.value ?? "");
  const secondaryKeys = parseMemoryKeys(
    (document.getElementById("memory-secondary") as HTMLInputElement | null)?.value ?? "",
  );
  const content = (document.getElementById("memory-content") as HTMLTextAreaElement | null)?.value.trim() ?? "";
  const constant = (document.getElementById("memory-constant") as HTMLInputElement | null)?.checked ?? false;
  const logicValue = (document.getElementById("memory-logic") as HTMLSelectElement | null)?.value;
  const positionValue = (document.getElementById("memory-position") as HTMLSelectElement | null)?.value;
  if (!content) {
    showToast("记忆正文不能为空", "error");
    return;
  }
  if (!constant && keys.length === 0) {
    showToast("非常驻条目至少需要一个主关键词", "error");
    return;
  }
  const now = Date.now();
  const existing = editingMemoryId
    ? settings.memoryEntries.find((item) => item.id === editingMemoryId)
    : undefined;
  const entry: MemoryEntry = {
    id: existing?.id ?? uid("memory"),
    title: title.slice(0, 80) || "未命名记忆",
    content: content.slice(0, 4000),
    keys,
    secondaryKeys,
    logic: logicValue === "all" ? "all" : "any",
    constant,
    position: positionValue === "after" ? "after" : "before",
    enabled: existing?.enabled ?? true,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  settings.memoryEntries = existing
    ? settings.memoryEntries.map((item) => (item.id === entry.id ? entry : item))
    : [...settings.memoryEntries, entry];
  saveSettings();
  renderMemoryEntries();
  closeMemoryEditor();
  showToast(existing ? "记忆条目已更新" : "记忆条目已添加");
}

async function toggleMemoryEntry(id: string): Promise<void> {
  settings.memoryEntries = settings.memoryEntries.map((entry) =>
    entry.id === id ? { ...entry, enabled: !entry.enabled, updatedAt: Date.now() } : entry,
  );
  saveSettings();
  renderMemoryEntries();
}

async function deleteMemoryEntry(id: string): Promise<void> {
  const entry = settings.memoryEntries.find((item) => item.id === id);
  if (!entry) return;
  const confirmed = await confirmAction({
    title: "删除这条长期记忆？",
    message: `《${entry.title}》将从之后的每一轮请求中移除。`,
    confirmLabel: "删除",
    danger: true,
  });
  if (!confirmed) return;
  settings.memoryEntries = settings.memoryEntries.filter((item) => item.id !== id);
  saveSettings();
  renderMemoryEntries();
  showToast("记忆条目已删除", "info");
}

/* ---------------- 对话级参数与作者注 ---------------- */

function numberField(id: string): HTMLInputElement | null {
  return document.getElementById(id) as HTMLInputElement | null;
}

function setNumberField(id: string, value: number): void {
  const input = numberField(id);
  if (input) input.value = String(value);
}

function openConversationSettings(): void {
  const tab = getActiveTab();
  const conversation = tab.kind === "conversation" ? getConversation(tab) : undefined;
  if (!conversation) {
    showToast("先打开一段对话，再设置本对话参数", "info");
    return;
  }
  const effective = conversationApiConfig(conversation);
  setNumberField("conversation-temperature", effective.temperature ?? DEFAULT_MODEL_PARAMETERS.temperature);
  setNumberField("conversation-top-p", effective.topP ?? DEFAULT_MODEL_PARAMETERS.topP);
  setNumberField("conversation-max-tokens", effective.maxTokens ?? DEFAULT_MODEL_PARAMETERS.maxTokens);
  setNumberField("conversation-context-tokens", effective.contextTokens ?? DEFAULT_MODEL_PARAMETERS.contextTokens);
  const override = document.getElementById("conversation-override") as HTMLInputElement | null;
  if (override) override.checked = Boolean(conversation.params || conversation.systemPrompt);
  const prompt = document.getElementById("conversation-system-prompt") as HTMLTextAreaElement | null;
  if (prompt) prompt.value = conversation.systemPrompt ?? "";
  const title = document.getElementById("conversation-modal-title");
  if (title) title.textContent = `本对话参数 · ${conversationTitle(conversation)}`;
  document.getElementById("conversation-modal")?.classList.remove("hidden");
}

function closeConversationSettings(): void {
  document.getElementById("conversation-modal")?.classList.add("hidden");
}

async function saveConversationSettings(reset = false): Promise<void> {
  const tab = getActiveTab();
  const conversation = tab.kind === "conversation" ? getConversation(tab) : undefined;
  if (!conversation) {
    closeConversationSettings();
    return;
  }
  const override = document.getElementById("conversation-override") as HTMLInputElement | null;
  const enabled = !reset && Boolean(override?.checked);
  if (!enabled) {
    conversation.params = undefined;
  } else {
    conversation.params = normalizeModelParameters({
      temperature: numberField("conversation-temperature")?.value,
      topP: numberField("conversation-top-p")?.value,
      maxTokens: numberField("conversation-max-tokens")?.value,
      contextTokens: numberField("conversation-context-tokens")?.value,
    });
  }
  const prompt = document.getElementById("conversation-system-prompt") as HTMLTextAreaElement | null;
  conversation.systemPrompt = enabled ? prompt?.value.trim() || undefined : undefined;
  conversation.updatedAt = Date.now();
  try {
    await putConversation(conversation);
  } catch (error) {
    showSaveFailure(error);
    return;
  }
  await reloadConversations(false);
  closeConversationSettings();
  refreshConversationHeader(tab);
  showToast(
    reset || !override?.checked ? "已恢复继承默认参数" : "本对话参数已保存",
    "info",
  );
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
  // 分支子行默认折叠在父对话下；主动展开，否则用户只看得到「N 分支」徽标。
  sidebar.expandBranch(conversation.id);
  openConversation(branch.id);
  sidebar.renderList();
  showToast(
    `已从这条回复分出新对话，带着 ${branch.messages.length} 条上下文，已在侧栏原对话下展开（点 ▸ 可收起）。原对话不受影响。`,
  );
}

/**
 * 只刷新对话头部与目录，不碰消息流。
 * 发送时消息由 chatArea.appendMessage 增量追加，这里只补标题 / 元信息 / 目录 / 状态。
 */
function refreshConversationHeader(tab: TabState): void {
  const state = panelState.get(tab.id);
  if (!state) return;
  const conversation = getConversation(tab);
  const titleEl = state.element.querySelector<HTMLElement>("[data-conv-title]");
  const metaEl = state.element.querySelector<HTMLElement>("[data-conv-meta]");
  const badgeEl = state.element.querySelector<HTMLElement>("[data-context-badge]");
  if (!titleEl || !metaEl || !badgeEl) return;
  const inheritWarning = state.element.querySelector<HTMLElement>("[data-inherit-warning]");
  if (inheritWarning) inheritWarning.hidden = true;
  // 分支关系改由左侧树状列表展示，不再在对话顶部显示跳转链接。
  const branchLink = state.element.querySelector<HTMLElement>("[data-branch-link]");
  if (branchLink) { branchLink.hidden = true; branchLink.textContent = ""; }

  titleEl.textContent = conversation ? conversationTitle(conversation) : "新对话";
  const hasOverride = Boolean(conversation?.params || conversation?.systemPrompt);
  metaEl.textContent = conversation
    ? `${conversation.messages.length} 条消息 · ${conversation.source === "api" ? "API 生成" : "导入历史"} · 更新于 ${formatDate(conversation.updatedAt)}${hasOverride ? " · 本对话参数" : ""}`
    : "从一个问题开始，回答会自动沉淀为本地记忆。";
  badgeEl.textContent = hasOverride ? "CONTEXT · 本对话参数" : "CONTEXT · 10 MSG";
  badgeEl.classList.toggle("is-summary", hasOverride);

  renderConversationOutline(tab, conversation, state.element);

  const chars = conversation ? totalChars(conversation) : 0;
  const status = state.element.querySelector<HTMLElement>("[data-stream-status]");
  if (status && streamingTabId !== tab.id) {
    status.textContent = chars > 8000 ? "上下文较长 · 已启用滑动窗口" : "Enter 发送 · Shift+Enter 换行";
  }
  composer.syncPanel(tab, state.element);
}

function refreshConversationPanel(tab: TabState): void {
  const state = panelState.get(tab.id);
  if (!state) return;
  const conversation = getConversation(tab);
  refreshConversationHeader(tab);

  // 消息列表（含空状态、多选操作条、代码块高亮）由聊天区模块统一渲染。
  if (streamingTabId !== tab.id) {
    chatArea.renderMessages(tab.id, conversation?.messages ?? []);
    // 刚打开的新面板 scrollTop 为 0（随后会滚到底），此时不重算，避免按钮闪一帧。
    const scroller = state.element.querySelector<HTMLElement>(".conv-scroll");
    if (scroller && scroller.scrollTop > 0) syncScrollTopButton(state.element);
  }
}

/**
 * 能力开关（联网 / OCR / 语音）改变的是输入框入口的可用态。
 * 只重渲染设置页不够——已打开的会话要等切换才解禁，用户会以为开关没生效。
 */
function syncComposerGates(): void {
  for (const tab of tabs) {
    const element = panelState.get(tab.id)?.element;
    if (element) composer.syncPanel(tab, element);
  }
}

/* ------------------------------------------------------------------ */
/* 记忆挂载 / 错误提示                                                */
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
  }
  tabs = tabs.filter((item) => item.conversationId !== conversation.id);
  conversations = conversations.filter((item) => item.id !== conversation.id);
  await reloadConversations(false);
  sidebar.renderList();
  refreshDashboard();
  const remaining = tabs.find((item) => item.kind === "conversation");
  if (remaining) setActiveTab(remaining.id);
  else openView("dashboard");
  renderTabs();
  void updateTrashCount();
  refreshMobileTrashCount();
  showUndoToast(`对话《${title}》已移至回收站`, () => {
    void (async () => {
      try {
        if (!(await restoreConversation(conversation.id))) {
          showToast("该对话已被彻底删除，无法恢复", "error");
          return;
        }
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

/** 删除消息后的统一落库与内存同步；失败返回 null，由调用方决定是否继续刷新。 */
async function persistMessageRemoval(
  conversation: UniversalConversation,
  nextMessages: UniversalConversation["messages"],
): Promise<UniversalConversation | null> {
  const updated: UniversalConversation = {
    ...conversation,
    messages: nextMessages,
    updatedAt: Date.now(),
  };
  try {
    await putConversation(updated);
  } catch (error) {
    showSaveFailure(error);
    return null;
  }
  const idx = conversations.findIndex((item) => item.id === conversation.id);
  if (idx >= 0) conversations[idx] = updated;
  return updated;
}

function refreshConversationSurfaces(tab: TabState): void {
  refreshConversationPanel(tab);
  sidebar.renderList();
  refreshDashboard();
}

/**
 * 删除消息后的 10 秒轻量撤销。
 * 消息删除仍然不进回收站；撤销只是把删除前的消息数组写回去。
 * 如果这 10 秒里对话又被改过（例如又发了一条消息），放弃撤销以免覆盖新内容。
 */
function offerMessageUndo(
  tab: TabState,
  updated: UniversalConversation,
  originalMessages: UniversalConversation["messages"],
  removedCount: number,
): void {
  showUndoToast(`已删除 ${removedCount} 条消息`, () => {
    void (async () => {
      const current = conversations.find((item) => item.id === updated.id);
      if (!current) {
        showToast("对话已不存在，无法撤销", "error");
        return;
      }
      if (current.messages !== updated.messages) {
        showToast("对话内容已变化，无法撤销这次删除", "error");
        return;
      }
      const restored = await persistMessageRemoval(current, originalMessages);
      if (!restored) return;
      refreshConversationSurfaces(tab);
      showToast("已撤销删除");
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
  const range = messagePairRange(messages, index);
  if (!range) return;

  const nextMessages = removeMessages(messages, { kind: "range", range });
  const removedCount = messages.length - nextMessages.length;
  const updated = await persistMessageRemoval(conversation, nextMessages);
  if (!updated) return;
  refreshConversationSurfaces(tab);
  offerMessageUndo(tab, updated, messages, removedCount);
}

/** 复制指定消息的正文（聊天区操作栏「复制」）。 */
function copyMessageAt(tabId: string, index: number): void {
  const tab = tabs.find((item) => item.id === tabId);
  const message = tab ? getConversation(tab)?.messages[index] : undefined;
  if (!message) return;
  void navigator.clipboard.writeText(message.content).then(
    () => showToast("已复制到剪贴板"),
    () => showToast("复制失败", "error"),
  );
}

/** 把回复正文截成引用块放进输入框；只取前 500 码点，避免把整篇答案塞进去。 */
function quoteMessageAt(tabId: string, index: number): void {
  const tab = tabs.find((item) => item.id === tabId);
  const conversation = tab ? getConversation(tab) : undefined;
  const message = conversation?.messages[index];
  if (!tab || !conversation || !message) return;
  const section = panelState.get(tabId)?.element;
  const contentEl = section?.querySelector<HTMLElement>(
    `[data-message-index="${index}"] .message-content`,
  );
  const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
  const selected = selection?.toString().trim() ?? "";
  const inMessage =
    !!selection?.anchorNode && !!contentEl?.contains(selection.anchorNode);
  // 有选区就只引用选中的那句；否则取整条正文，最多 500 码点。
  const text = clipQuoteText(inMessage && selected ? selected : message.content);
  const block = buildQuoteBlock(text);
  if (!text || !block) {
    showToast("这条消息没有可引用的正文", "info");
    return;
  }
  tab.quote = { text, messageId: message.id, title: conversation.title };
  if (section) composer.syncPanel(tab, section);
  section?.querySelector<HTMLTextAreaElement>("[data-composer]")?.focus();
  selection?.removeAllRanges();
  showToast(inMessage && selected ? "已引用选中的文字，继续输入问题" : "已引用这段回复，继续输入问题", "info");
}

/** 朗读只支持助手消息；状态在 main，操作栏只负责渲染按钮。 */
function speechMessageElement(tabId: string, index: number): HTMLElement | undefined {
  return panelState
    .get(tabId)
    ?.element.querySelector<HTMLElement>(`.message[data-message-index="${index}"]`) ?? undefined;
}

function clearSpeechScrollGuard(): void {
  speechScrollCleanup?.();
  speechScrollCleanup = null;
}

function armSpeechScrollGuard(tabId: string): void {
  clearSpeechScrollGuard();
  const scroller = panelState.get(tabId)?.element.querySelector<HTMLElement>(".conv-scroll");
  if (!scroller) return;
  const markScrolled = (): void => {
    speechAutoScroll = false;
  };
  const onKey = (event: KeyboardEvent): void => {
    if (["PageUp", "PageDown", "ArrowUp", "ArrowDown", "Home", "End", " "].includes(event.key)) {
      markScrolled();
    }
  };
  scroller.addEventListener("wheel", markScrolled, { passive: true });
  scroller.addEventListener("touchmove", markScrolled, { passive: true });
  scroller.addEventListener("keydown", onKey);
  speechScrollCleanup = () => {
    scroller.removeEventListener("wheel", markScrolled);
    scroller.removeEventListener("touchmove", markScrolled);
    scroller.removeEventListener("keydown", onKey);
  };
}

function syncSpeechUi(): void {
  const state = speechPlayer?.playbackState ?? "idle";
  document.querySelectorAll<HTMLElement>(".message-actions .speech-stop").forEach((button) => {
    button.hidden = true;
  });
  document.querySelectorAll<HTMLElement>(".message-actions .speech-retry").forEach((button) => {
    button.hidden = true;
  });
  document.querySelectorAll<HTMLElement>(".message.is-speaking").forEach((message) => {
    message.classList.remove("is-speaking");
  });
  document.querySelectorAll<HTMLElement>('[data-action="speak-message"]').forEach((button) => {
    button.setAttribute("aria-pressed", "false");
    button.title = "朗读这条回复";
  });

  const active = speechActive;
  if (active && state !== "idle") {
    const message = speechMessageElement(active.tabId, active.index);
    if (message) {
      message.classList.add("is-speaking");
      const stopButton = message.querySelector<HTMLElement>(".speech-stop");
      if (stopButton) stopButton.hidden = false;
      const speakButton = message.querySelector<HTMLElement>('[data-action="speak-message"]');
      if (speakButton) {
        speakButton.setAttribute("aria-pressed", state === "playing" ? "true" : "false");
        speakButton.title = state === "paused" ? "继续朗读" : "暂停朗读";
      }
    }
  } else {
    chatArea.clearSpeechHighlight();
  }

  if (speechFailure) {
    const message = speechMessageElement(speechFailure.tabId, speechFailure.index);
    const retryButton = message?.querySelector<HTMLElement>(".speech-retry");
    if (retryButton) retryButton.hidden = false;
  }
}

function stopSpeech(): void {
  speechToken += 1;
  speechPlayer?.stop();
  speechActive = null;
  speechFailure = null;
  clearSpeechScrollGuard();
  chatArea.clearSpeechHighlight();
  syncSpeechUi();
}

function speechMessageAt(tabId: string, index: number): UniversalMessage | undefined {
  const tab = tabs.find((item) => item.id === tabId);
  return tab ? getConversation(tab)?.messages[index] : undefined;
}

async function runSpeechPlayback(
  player: SpeechPlayer,
  tabId: string,
  index: number,
  segments: string[],
  cachePrefix: string,
  startIndex: number,
  token: number,
): Promise<void> {
  speechAutoScroll = true;
  speechFailure = null;
  speechActive = { tabId, index };
  armSpeechScrollGuard(tabId);
  syncSpeechUi();
  try {
    await player.play(
      segments,
      cachePrefix,
      {
        onState: (state) => {
          if (speechToken !== token) return;
          if (state === "idle") {
            speechActive = null;
            clearSpeechScrollGuard();
            chatArea.clearSpeechHighlight();
          }
          syncSpeechUi();
        },
        onSegment: (segmentIndex) => {
          if (speechToken !== token) return;
          chatArea.highlightSpeechSegment(
            tabId,
            index,
            segments[segmentIndex] ?? "",
            speechAutoScroll,
          );
        },
        onError: (error, failedIndex) => {
          if (speechToken !== token) return;
          speechFailure = { tabId, index, segments, cachePrefix, failedIndex };
        },
      },
      startIndex,
    );
  } catch (error) {
    if (speechToken !== token) return;
    speechActive = null;
    clearSpeechScrollGuard();
    chatArea.clearSpeechHighlight();
    speechPlayer?.stop();
    syncSpeechUi();
    const failed = speechFailure as SpeechFailure | null;
    const suffix = failed
      ? `；已停在第 ${failed.failedIndex + 1} 段，可点重试`
      : "";
    showToast(`${apiErrorText(error)}${suffix}`, "error");
  }
}

async function speakMessageAt(tabId: string, index: number): Promise<void> {
  if (speechActive?.tabId === tabId && speechActive.index === index && speechPlayer) {
    const state = speechPlayer.playbackState;
    if (state === "playing") {
      speechPlayer.pause();
      syncSpeechUi();
      return;
    }
    if (state === "paused") {
      speechPlayer.resume();
      syncSpeechUi();
      return;
    }
  }
  stopSpeech();
  const token = speechToken;

  const message = speechMessageAt(tabId, index);
  if (!message || message.role !== "assistant") {
    showToast("只有助手回复可以朗读", "error");
    return;
  }
  const text = message.content.trim();
  if (!text) {
    showToast("这条回复没有可朗读的文本", "error");
    return;
  }
  const config = activeApiConfig();
  if (!config.apiKey.trim()) {
    showToast("请先在设置中填写 API Key", "error");
    openSettings();
    return;
  }

  try {
    speechModulePromise ??= import("./tts");
    const tts = await speechModulePromise;
    const segments = tts.splitSpeechForPlayback(text);
    if (segments.length === 0) {
      showToast("这条回复没有可朗读的文本", "error");
      return;
    }
    const voice = settings.capabilities.voiceId;
    if (speechToken !== token) return;
    const player = speechPlayer ?? new tts.SpeechPlayer((segmentText, signal) =>
      tts.synthesizeSpeech(activeApiConfig(), segmentText, settings.capabilities.voiceId, signal),
    );
    speechPlayer = player;
    await runSpeechPlayback(
      player,
      tabId,
      index,
      segments,
      `${tabId}:${message.id}:${voice}`,
      0,
      token,
    );
  } catch (error) {
    if (speechToken !== token) return;
    stopSpeech();
    showToast(apiErrorText(error), "error");
  }
}

async function retrySpeechAt(tabId: string, index: number): Promise<void> {
  const failure = speechFailure;
  if (!failure || failure.tabId !== tabId || failure.index !== index || !speechPlayer) return;
  const player = speechPlayer;
  const segments = failure.segments;
  const cachePrefix = failure.cachePrefix;
  const startIndex = failure.failedIndex;
  stopSpeech();
  const token = speechToken;
  await runSpeechPlayback(player, tabId, index, segments, cachePrefix, startIndex, token);
}

/** 消息级多选：按索引拼接选中消息的正文并复制。 */
function copyMessagesAt(tabId: string, indexes: readonly number[]): void {
  const tab = tabs.find((item) => item.id === tabId);
  const messages = tab ? getConversation(tab)?.messages : undefined;
  if (!messages || indexes.length === 0) return;
  const text = [...indexes]
    .sort((a, b) => a - b)
    .map((index) => messages[index]?.content.trim() ?? "")
    .filter(Boolean)
    .join("\n\n---\n\n");
  if (!text) {
    showToast("选中的消息没有可复制文本", "error");
    return;
  }
  void navigator.clipboard.writeText(text).then(
    () => showToast(`已复制 ${indexes.length} 条消息`),
    () => showToast("复制失败", "error"),
  );
}

/** 消息级多选：按精确索引批量删除，可撤销。 */
async function deleteMessagesAt(tabId: string, indexes: readonly number[]): Promise<void> {
  const tab = tabs.find((item) => item.id === tabId);
  const conversation = tab ? getConversation(tab) : undefined;
  if (!tab || !conversation || indexes.length === 0) return;
  const messages = conversation.messages;
  const nextMessages = removeMessages(messages, { kind: "exact", indexes });
  const removedCount = messages.length - nextMessages.length;
  if (removedCount === 0) return;
  if (
    !(await confirmAction({
      title: "删除消息",
      message: `确定删除选中的 ${removedCount} 条消息吗？删除后不会进入回收站，但可以立即撤销。`,
      confirmLabel: "删除",
      danger: true,
    }))
  ) {
    return;
  }
  const updated = await persistMessageRemoval(conversation, nextMessages);
  if (!updated) return;
  chatArea.exitMessageSelection(tabId);
  refreshConversationSurfaces(tab);
  offerMessageUndo(tab, updated, messages, removedCount);
}

/** 切换重新生成产生的候选版本 `< 1/2 >`。 */
function changeMessageVariant(tabId: string, index: number, direction: "prev" | "next"): void {
  const tab = tabs.find((item) => item.id === tabId);
  if (!tab) return;
  const conversation = getConversation(tab);
  const message = conversation?.messages[index];
  if (!conversation || !message?.alternatives?.length) return;
  const total = message.alternatives.length;
  const next = direction === "next" ? (message.activeVariant ?? 0) + 1 : (message.activeVariant ?? 0) - 1;
  message.activeVariant = Math.min(Math.max(next, 0), total - 1);
  message.content = message.alternatives[message.activeVariant]?.content ?? message.content;
  const redrawn = () => {
    // 只重绘这一条候选，别把整段消息流重建（重建会把视口顶回第一条）。
    if (!chatArea.updateMessage(tab.id, index, message)) refreshConversationPanel(tab);
  };
  void putConversation(conversation).then(redrawn).catch(redrawn);
}

/**
 * 重新生成某条 AI 回复：取它之前最近的一条用户提问，用当前 provider 重新请求，
 * 结果作为新候选追加到 alternatives，并切换到最新候选。
 */
async function regenerateMessage(tabId: string, index: number): Promise<void> {
  const tab = tabs.find((item) => item.id === tabId);
  const conversation = tab ? getConversation(tab) : undefined;
  const message = conversation?.messages[index];
  if (!tab || !conversation || !message || message.role !== "assistant") return;
  const key = `${tabId}:${index}`;
  if (regeneratingMessages.has(key)) return;

  const provider = activeProvider();
  if (!provider?.apiKey.trim()) {
    showToast("请先在设置中填写 API Key", "error");
    openSettings();
    return;
  }

  // 最近的用户提问是这次重答的落点；它之前的所有消息构成上下文。
  let userIndex = -1;
  for (let i = index - 1; i >= 0; i -= 1) {
    if (conversation.messages[i].role === "user") {
      userIndex = i;
      break;
    }
  }
  if (userIndex < 0) {
    showToast("这条回复前没有用户提问，无法重新生成", "error");
    return;
  }
  const context: ChatMessage[] = conversation.messages
    .slice(0, userIndex + 1)
    .filter((item) => item.role !== "system" && item.content.trim())
    .map((item) => ({
      role: item.role === "assistant" ? "assistant" : "user",
      content: item.content,
    }));

  regeneratingMessages.add(key);
  chatArea.setRegenerating(tabId, index, true);
  const controller = new AbortController();
  const config = activeApiConfig();
  const thinkOn = isDeepSeekEndpoint(config.baseUrl) && modelSupportsThinking(config.model) && tab.thinking !== false;
  let sources: WebSource[] = [];
  let steps: ToolStep[] = [];
  let usage: TokenUsage | undefined;
  streamingTabId = tabId;
  activeAbort = controller;
  try {
    // 就地复用这一条气泡逐字流出，而不是等整段生成完再一次性替换。
    chatArea.beginStreamAt(tab.id, index, provider.model);
    const result = await streamChat(
      config,
      context,
      { webSearch: false, thinking: thinkOn },
      {
        onDelta: (text) => {
          chatArea.appendStreamChunk(tab.id, text);
        },
        onSources: (value) => {
          sources = value;
        },
        onSteps: (value) => {
          steps = value;
          chatArea.updateStreamSteps(tab.id, value);
        },
        onUsage: (value) => {
          usage = value;
        },
      },
      controller.signal,
    );
    const answer = result.content;
    if (!answer) {
      chatArea.finishStream(tab.id);
      if (!chatArea.updateMessage(tab.id, index, message)) refreshConversationPanel(tab);
      if (result.finishReason === "refusal") showToast("服务方拒绝了这次重新生成，已保留上一版回答", "error");
      else if (result.finishReason === "content_filter") showToast("内容被安全过滤，已保留上一版回答", "error");
      else showToast("本轮没有可显示的答复，已保留上一版回答", "info");
      return;
    }
    if (result.finishReason === "length") showToast("输出达到上限，这一版回答可能不完整", "info");
    const previous = message.alternatives?.length
      ? message.alternatives
      : [{ id: `${message.id}:v1`, content: message.content, createdAt: message.createdAt, model: message.model }];
    const candidate = {
      id: uid("alt"),
      content: answer,
      createdAt: Date.now(),
      model: provider.model,
    };
    message.alternatives = [...previous, candidate];
    message.activeVariant = message.alternatives.length - 1;
    message.content = candidate.content;
    message.model = message.model ?? provider.model;
    message.providerName = message.providerName ?? providerLabel(provider);
    message.sources = sources.length ? sources : undefined;
    message.toolSteps = steps.length ? steps : undefined;
    if (usage) {
      message.usage = usage;
      recordUsage(provider, usage);
    }
    conversation.updatedAt = Date.now();
    await putConversation(conversation);
    chatArea.finishStream(tab.id);
    // 重新生成的落点就是这一条：单条重绘 + 头部刷新，不整段重建，
    // 否则 scrollTop 归零、视口停在首条，几十个气泡重排还会明显卡一下。
    if (!chatArea.updateMessage(tab.id, index, message)) refreshConversationPanel(tab);
    refreshConversationHeader(tab);
    sidebar.renderList();
    refreshDashboard();
    showToast(`已生成第 ${message.alternatives.length} 版回答`);
  } catch (error) {
    chatArea.finishStream(tab.id);
    // 中断或失败时把这一条还原成重说前的样子，不留半截流式气泡。
    if (!chatArea.updateMessage(tab.id, index, message)) refreshConversationPanel(tab);
    if (controller.signal.aborted) showToast("已停止重新生成，保留上一版回答", "info");
    else showApiError(tabId, error);
  } finally {
    streamingTabId = null;
    activeAbort = null;
    regeneratingMessages.delete(key);
    chatArea.setRegenerating(tabId, index, false);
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
  const addButton = document.getElementById("provider-add") as HTMLButtonElement | null;
  if (addButton) addButton.hidden = settings.providers.length === 0;
  if (settings.providers.length === 0) {
    providerList.innerHTML = `<button class="provider-empty-add has-icon" type="button" data-provider-add="1"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>添加模型提供商</button>`;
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
          <span class="provider-params">温度 ${provider.temperature} · Top P ${provider.topP} · 输出 ${provider.maxTokens || "默认"} · 上下文 ${provider.contextTokens || "默认"}</span>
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
  // 切到不支持思考的模型时清掉会话级开启状态，避免入口灰显却仍记录为开。
  if (!(isDeepSeekEndpoint(provider.baseUrl) && modelSupportsThinking(provider.model))) {
    for (const tab of tabs) tab.thinking = false;
  }
  // 切到不支持图像的模型/服务商时清空已选图，并说明原因；切回支持模型入口立即恢复。
  const gate = imageGateReason({
    providerSupports: isDeepSeekEndpoint(provider.baseUrl),
    modelSupports: modelSupportsVision(provider.model),
  });
  if (gate !== "ok") {
    let cleared = false;
    for (const tab of tabs) {
      if (tab.pendingImages?.length) {
        tab.pendingImages = [];
        cleared = true;
      }
    }
    if (cleared && notify) showToast(imageGateText(gate), "info");
  }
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

function fillModelParameterInputs(parameters: ModelParameters): void {
  providerTemperature.value = String(parameters.temperature);
  providerTopP.value = String(parameters.topP);
  providerMaxTokens.value = String(parameters.maxTokens);
  providerContextTokens.value = String(parameters.contextTokens);
}

function readModelParameterInputs(): ModelParameters {
  return normalizeModelParameters({
    temperature: providerTemperature.value,
    topP: providerTopP.value,
    maxTokens: providerMaxTokens.value,
    contextTokens: providerContextTokens.value,
  });
}

function updateModelParamsSummary(details: HTMLDetailsElement): void {
  const summary = details.querySelector<HTMLElement>("[data-model-params-summary]");
  if (!summary) return;
  const parameters = readModelParameterInputs();
  const output = parameters.maxTokens > 0 ? String(parameters.maxTokens) : "服务端默认";
  const context = parameters.contextTokens > 0 ? String(parameters.contextTokens) : "不裁剪";
  summary.textContent = `温度 ${parameters.temperature} · Top P ${parameters.topP} · 输出 ${output} · 上下文 ${context}`;
  summary.title = summary.textContent;
}

/**
 * 参数解释只渲染一次：桌面与移动共用同一份文案模块，
 * 避免两套弹窗各写一段、改口径时漏掉一处。
 */
function renderModelParamHints(): void {
  document.querySelectorAll<HTMLElement>("[data-model-params-intro]").forEach((element) => {
    element.textContent = MODEL_PARAMETER_INTRO;
  });
  document.querySelectorAll<HTMLElement>("[data-model-param-hint]").forEach((element) => {
    const key = element.dataset.modelParamHint as ModelParameterKey | undefined;
    if (!key) return;
    element.textContent = hintFor(key).summary;
  });
  document.querySelectorAll<HTMLElement>("[data-model-param-range]").forEach((element) => {
    const key = element.dataset.modelParamRange as ModelParameterKey | undefined;
    if (!key) return;
    element.textContent = `（${rangeLabel(key)}）`;
  });
  const detailsHtml = MODEL_PARAMETER_HINTS.map(
    (hint) =>
      `<li><strong>${escapeHtml(hint.label)}</strong>（${rangeLabel(hint.key)}）：${escapeHtml(hint.summary)}${escapeHtml(hint.detail)}${hint.zeroMeaning ? `${escapeHtml(hint.zeroMeaning)}。` : ""}</li>`,
  ).join("");
  document.querySelectorAll<HTMLElement>("[data-model-param-details]").forEach((details) => {
    details.innerHTML = detailsHtml;
  });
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
  fillModelParameterInputs(normalizeModelParameters(provider ?? DEFAULT_MODEL_PARAMETERS));
  providerTestStatus.textContent = "";
  providerTestStatus.className = "settings-status";
  (document.getElementById("provider-modal-title") as HTMLElement).textContent = provider ? "编辑模型提供商" : "添加模型提供商";
  const paramsDetails = providerModal.querySelector<HTMLDetailsElement>("details[data-model-params]");
  if (paramsDetails) {
    paramsDetails.open = window.innerHeight >= 860;
    updateModelParamsSummary(paramsDetails);
    paramsDetails.ontoggle = () => updateModelParamsSummary(paramsDetails);
  }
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
    ...readModelParameterInputs(),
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

async function deleteProvider(providerId: string): Promise<void> {
  const provider = settings.providers.find((item) => item.id === providerId);
  if (!provider) return;
  if (
    !(await confirmAction({
      title: "删除模型提供商",
      message: `确定删除模型提供商“${providerLabel(provider)}”吗？`,
      confirmLabel: "删除",
      danger: true,
    }))
  ) {
    return;
  }
  settings.providers = settings.providers.filter((item) => item.id !== providerId);
  const deletedActive = settings.activeProviderId === providerId;
  if (deletedActive) {
    settings.activeProviderId = null;
    const next = settings.providers.find((item) => item.enabled)?.id;
    // 走 switchProvider，让思考开关与图片门控跟着新模型一起收敛；
    // 直接改 activeProviderId 会把上一个模型的能力状态留在会话里。
    if (next) switchProvider(next, false);
    else {
      saveSettings();
      renderProviderList();
      refreshAllConversationPanels();
    }
  } else {
    saveSettings();
    renderProviderList();
    refreshAllConversationPanels();
  }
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

/** 桌面窄屏（≤1024）自动收成 64px 图标轨；Tauri 窄窗只走 compact，不换壳。 */
function applyResponsiveSidebar(): void {
  const compact = window.matchMedia("(max-width: 1024px)").matches;
  app.dataset.compact = String(currentShell === "desktop" && compact);
  if (currentShell === "mobile") {
    applySidebarCollapsed(false, false);
  } else if (compact) {
    applySidebarCollapsed(true, false);
  } else {
    applySidebarCollapsed(localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1", false);
  }
  // 断点切换时抽屉的 inert / aria-hidden 也要跟着归位（桌面侧栏不能被 inert）。
  sidebar.syncDrawerA11y();
}

function isTauriRuntime(): boolean {
  return isTauri();
}

/** 只替换顶栏；文案从旧顶栏读回，不触发消息重渲染。 */
function replaceChrome(): void {
  const readMode = app.dataset.readMode === "read";
  for (const tab of tabs) {
    const panel = panelState.get(tab.id)?.element;
    const header = panel?.querySelector<HTMLElement>(".conversation-head");
    if (!header) continue;
    const state = carryChromeState(header, readMode);
    header.outerHTML = renderChrome(currentShell, state);
    // 大纲是同一条 slot，只改标题词，不重建列表。
    const outlineTitle = panel?.querySelector<HTMLElement>(".outline-title");
    if (outlineTitle) outlineTitle.textContent = currentShell === "mobile" ? "目录" : "大纲";
  }
  applyReadModeClass();
}

/** 按壳记住各会话的滚动位置：移动布局内容更短会被裁切，回桌面时要用桌面自己的读数。 */
const shellScrollMemory = new Map<ShellKind, Map<string, number>>();

/**
 * 换壳：只替换 chrome（顶栏、底部导航归属、外框与 composer 外框）。
 * 消息列表、composer 输入与根节点事件委托都保持原样，不重新 bindEvents。
 */
function switchShell(kind: ShellKind): void {
  if (kind === currentShell) return;
  const previousShell = currentShell;
  // 换壳前记录共享状态：每个会话的滚动位置与输入草稿焦点。
  const scrollTops = new Map<string, number>();
  for (const tab of tabs) {
    const scroller = panelState.get(tab.id)?.element.querySelector<HTMLElement>(".conv-scroll");
    if (scroller) scrollTops.set(tab.id, scroller.scrollTop);
  }
  shellScrollMemory.set(previousShell, scrollTops);
  const activeEl = document.activeElement;
  const draft = activeEl instanceof HTMLTextAreaElement && activeEl.matches("[data-composer]") ? activeEl : null;
  const caret = draft ? draft.selectionStart : null;

  // 桌面壳不承载移动整页：先在移动壳下收掉浮层，再切属性。
  if (kind === "desktop") {
    closeMobileInsights();
    closeMobileSettings();
    sidebar.closeDrawer();
  }
  currentShell = kind;
  applyShell(kind);
  applyResponsiveSidebar();
  if (kind === "mobile") {
    const insightsPage = document.getElementById("mobile-insights");
    if (insightsPage) insights.mountMobile(insightsPage);
    if (activeTabId === DASHBOARD_TAB) openMobileInsights();
    else setMobileView("conversation");
    renderMobileHome();
  } else {
    // 桌面壳不保留移动空态节点，避免脱离 data-shell 作用域后裸奔。
    updateMobileEmptyState();
  }
  replaceChrome();
  renderTabs();
  // 布局尺寸变化后再归位滚动与草稿，避免 scrollTop 被重置成 0。
  window.requestAnimationFrame(() => {
    // 优先用目标壳上次的读数，避免把窄屏被裁切后的值带回桌面。
    const restore = shellScrollMemory.get(kind) ?? scrollTops;
    for (const [tabId, top] of restore) {
      const scroller = panelState.get(tabId)?.element.querySelector<HTMLElement>(".conv-scroll");
      if (scroller) scroller.scrollTop = top;
    }
    if (draft?.isConnected) {
      draft.focus();
      if (caret !== null) draft.setSelectionRange(caret, caret);
    }
  });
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
      el.textContent = `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    } else {
      el.textContent = "未备份";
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

async function exportSettingsFile(): Promise<void> {
  try {
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}_${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
    const name = `AIMemory_Settings_${stamp}.json`;
    const json = JSON.stringify(buildPortableSettings(settings, now), null, 2);
    if (isTauriRuntime()) {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const { writeTextFile } = await import("@tauri-apps/plugin-fs");
      const path = await save({ defaultPath: name, filters: [{ name: "设置文件", extensions: ["json"] }] });
      if (!path) return;
      await writeTextFile(path, json);
      showToast(`设置已导出到：${path}`);
      return;
    }
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("设置已导出（不含 API Key）");
  } catch (error) {
    showToast(`导出设置失败：${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

async function importSettingsFile(file: File): Promise<void> {
  try {
    const parsed = parsePortableSettings(await file.text());
    const importedCount = parsed.settings.providers.length;
    const preview = previewPortableSettings(settings, parsed);
    const confirmed = await confirmAction({
      title: "导入设置",
      message: `${formatPortableSettingsPreview(preview)}\n确定继续？`,
      confirmLabel: "导入设置",
    });
    if (!confirmed) return;
    settings = normalizeSettings(mergePortableSettings(settings, parsed));
    saveSettings();
    applyTheme();
    applyVisualAttributes();
    renderProviderList();
    refreshMobileProviderList?.();
    renderCapabilitySettings();
    updateModelBadge();
    updateProviderSelects();
    showToast(`已导入 ${importedCount} 个模型；请检查 Key 是否已填写`, "success");
  } catch (error) {
    showToast(`导入设置失败：${error instanceof Error ? error.message : String(error)}`, "error");
  }
}


async function exportAllMemories(format: ExportFormat): Promise<void> {
  if (conversations.length === 0) {
    showToast("还没有可导出的记忆", "error");
    return;
  }
  showToast("正在打包导出…", "info");
  try {
    const result = await exportConversations(conversations, format, "全部记忆");
    showToast(summarizeExportResult(result), result.failures.length > 0 ? "error" : "success");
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
    if (
      !(await confirmAction({
        title: "从备份恢复",
        message: `从「${picked.name}」恢复会覆盖当前所有数据，确定继续？`,
        confirmLabel: "覆盖并恢复",
        danger: true,
      }))
    ) {
      return;
    }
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
  if (
    !(await confirmAction({
      title: "从备份恢复",
      message: "恢复将覆盖当前所有数据，确定继续？",
      confirmLabel: "覆盖并恢复",
      danger: true,
    }))
  ) {
    return;
  }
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
    const [{ open }, { invoke }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/api/core"),
    ]);
    const selected = await open({ directory: true, multiple: false, title: "选择数据存储目录" });
    const path = Array.isArray(selected) ? selected[0] : selected;
    if (!path) return;
    const migrate = await confirmAction({
      title: "更换数据存储目录",
      message: "是否将旧目录中的数据迁移到新目录？不迁移时旧数据仍保留在原目录。",
      confirmLabel: "迁移并切换",
      cancelLabel: "不迁移",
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
  sidebar.renderList();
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
    const { default: QRCode } = await import("qrcode");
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

let settingsGroup: "account" | "model" | "data" | "appearance" = "appearance";

function setSettingsGroup(group: string): void {
  settingsGroup = (["account", "model", "data", "appearance"].includes(group) ? group : "appearance") as typeof settingsGroup;
  document.querySelectorAll<HTMLElement>("[data-settings-group]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.settingsGroup === settingsGroup);
  });
  document.querySelectorAll<HTMLElement>("[data-settings-section]").forEach((section) => {
    section.hidden = section.dataset.settingsSection !== settingsGroup;
  });
  document.querySelectorAll<HTMLElement>("[data-mobile-settings-group]").forEach((section) => {
    section.hidden = section.dataset.mobileSettingsGroup !== settingsGroup;
  });
  document.querySelectorAll<HTMLElement>("[data-mobile-settings-group-target]").forEach((button) => {
    const active = button.dataset.mobileSettingsGroupTarget === settingsGroup;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  // 手机设置页是一整页滚动容器；切分组后必须回到顶部，否则会停在上一个分组的中段。
  // 桌面设置面板同理，长分组滚到底后切组会看不到新分组标题。
  if (isMobileLayout()) {
    const page = document.getElementById("mobile-settings");
    if (page && !page.hidden) page.scrollTop = 0;
  } else {
    const panel = document.querySelector<HTMLElement>(".settings-panel");
    if (panel) panel.scrollTop = 0;
  }
}

/** 跳到某个设置项：切分组、展开折叠块、滚到中间。 */
function jumpToSettingsEntry(group: string, anchorId: string): void {
  setSettingsGroup(isSettingsGroup(group) ? group : "appearance");
  const anchor = document.getElementById(anchorId);
  if (!anchor) return;
  const details = anchor.closest("details");
  if (details) details.open = true;
  requestAnimationFrame(() => anchor.scrollIntoView({ block: "center", behavior: "smooth" }));
}

/** 设置搜索：输入过滤、回车选第一项、Esc 关闭；点结果直接定位。 */
function bindSettingsSearch(): void {
  const root = document.getElementById("settings-search");
  const input = document.getElementById("settings-search-input") as HTMLInputElement | null;
  const results = document.getElementById("settings-search-results");
  if (!root || !input || !results) return;
  const close = (): void => {
    results.hidden = true;
    results.innerHTML = "";
  };
  const render = (): void => {
    const query = input.value.trim();
    if (!query) {
      close();
      return;
    }
    const entries = searchSettings(query);
    results.hidden = false;
    if (entries.length === 0) {
      results.innerHTML = `<p class="settings-search-empty">没有匹配的设置项</p>`;
      return;
    }
    results.innerHTML = entries
      .map(
        (entry) => `<button type="button" class="settings-search-item" data-settings-target="${entry.group}" data-settings-anchor="${escapeHtml(entry.anchorId)}">
          <span class="settings-search-item-main">
            <span class="settings-search-item-title">${escapeHtml(entry.title)}</span>
            <span class="settings-search-item-hint">${escapeHtml(entry.hint)}</span>
          </span>
          <span class="settings-search-item-group">${escapeHtml(settingsGroupLabel(entry.group))}</span>
        </button>`,
      )
      .join("");
  };
  input.addEventListener("input", render);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      input.value = "";
      close();
      input.blur();
      return;
    }
    if (event.key === "Enter") {
      const first = results.querySelector<HTMLElement>(".settings-search-item");
      if (!first) return;
      event.preventDefault();
      first.click();
    }
  });
  results.addEventListener("click", (event) => {
    const item = (event.target as HTMLElement).closest<HTMLElement>(".settings-search-item");
    if (!item) return;
    jumpToSettingsEntry(item.dataset.settingsTarget ?? "appearance", item.dataset.settingsAnchor ?? "");
    input.value = "";
    close();
  });
  document.addEventListener("click", (event) => {
    if (!root.contains(event.target as Node)) close();
  });
}

function renderSettingsUsage(): void {
  const el = document.getElementById("settings-usage");
  if (!el) return;
  if (usageStats.requests === 0) {
    el.innerHTML = `<p class="settings-empty">暂无用量记录。发起一次对话后这里会出现统计。</p>`;
    return;
  }
  const models = Object.entries(usageStats.models).slice(0, 5);
  const max = Math.max(1, ...models.map(([, count]) => count));
  const hitRate = cacheHitRate(usageStats);
  const savedTokens = equivalentSavedTokens(usageStats);
  el.innerHTML = `
    <div class="settings-kv"><span>累计请求</span><strong>${usageStats.requests}</strong></div>
    <div class="settings-kv"><span>Prompt tokens</span><strong>${formatCompactNumber(usageStats.promptTokens)}</strong></div>
    <div class="settings-kv"><span>Completion tokens</span><strong>${formatCompactNumber(usageStats.completionTokens)}</strong></div>
    <div class="settings-kv"><span>缓存命中率</span><strong>${hitRate === null ? "—" : `${Math.round(hitRate * 100)}%`}</strong></div>
    <div class="settings-kv"><span>等价省下</span><strong>${hitRate === null ? "—" : `${formatCompactNumber(savedTokens)} tokens`}</strong></div>
    <div class="settings-usage-models">
      ${models
        .map(
          ([model, count]) => `<div class="settings-usage-row">
            <span>${escapeHtml(model)}</span>
            <i><b style="width:${Math.round((count / max) * 100)}%"></b></i>
            <em>${count}</em>
          </div>`,
        )
        .join("")}
    </div>`;
}

/** 语音能力卡：自动朗读默认关闭；音色只影响后续新合成。 */
function renderCapabilitySettings(): void {
  const autoRead = settings.capabilities.autoRead;
  document.querySelectorAll<HTMLButtonElement>('[data-action="toggle-auto-read"]').forEach((button) => {
    button.classList.toggle("is-on", autoRead);
    button.setAttribute("aria-checked", String(autoRead));
    const label = button.querySelector<HTMLElement>("[data-auto-read-label]");
    if (label) label.textContent = autoRead ? "开启" : "关闭";
  });
  document.querySelectorAll<HTMLButtonElement>('[data-action="toggle-capability"]').forEach((button) => {
    const key = button.dataset.capability;
    const on =
      key === "webSearch"
        ? settings.capabilities.webSearch
        : key === "ocr"
          ? settings.capabilities.ocr
          : key === "asr"
            ? settings.capabilities.asr
            : key === "autoSummary"
              ? settings.capabilities.autoSummary
              : key === "summaryFrozen"
                ? settings.capabilities.summaryFrozen
                : false;
    const known =
      key === "webSearch" || key === "ocr" || key === "asr" || key === "autoSummary" || key === "summaryFrozen";
    button.classList.toggle("is-on", known && on);
    button.setAttribute("aria-checked", String(known && on));
    const label = button.querySelector<HTMLElement>("[data-capability-label]");
    if (label) label.textContent = known && on ? "开启" : "关闭";
  });
  document.querySelectorAll<HTMLSelectElement>("[data-voice-id]").forEach((select) => {
    select.value = settings.capabilities.voiceId;
  });
}

async function refreshSettingsLicense(): Promise<void> {
  const statusEl = document.getElementById("settings-license-status");
  const machineEl = document.getElementById("settings-machine-id");
  const errorEl = document.getElementById("settings-license-error");
  if (!statusEl || !machineEl || !errorEl) return;
  if (!isTauriRuntime()) {
    statusEl.textContent = "浏览器预览 · 无需激活";
    statusEl.className = "settings-ok";
    machineEl.textContent = "浏览器环境";
    errorEl.textContent = "";
    return;
  }
  statusEl.textContent = "校验中…";
  statusEl.className = "";
  try {
    const [verified, machineId] = await Promise.all([verifyLicense(), getMachineId()]);
    machineEl.textContent = machineId;
    statusEl.textContent = verified.ok
      ? verified.offline
        ? "已激活 · 永久有效（离线）"
        : "已激活 · 永久有效"
      : "未激活";
    statusEl.className = verified.ok ? "settings-ok" : "settings-warn";
    errorEl.textContent = verified.ok ? "" : verified.reason ?? "";
  } catch (error) {
    statusEl.textContent = "无法校验";
    statusEl.className = "settings-warn";
    errorEl.textContent = error instanceof Error ? error.message : String(error);
  }
}

async function refreshMobileLicense(): Promise<void> {
  const statusEl = document.getElementById("mobile-license-status");
  const machineEl = document.getElementById("mobile-machine-id");
  const errorEl = document.getElementById("mobile-license-error");
  if (!statusEl || !machineEl) return;
  statusEl.classList.remove("is-ok", "is-warn");
  if (!isTauriRuntime()) {
    statusEl.textContent = "浏览器预览 · 无需激活";
    machineEl.textContent = "浏览器环境";
    if (errorEl) errorEl.textContent = "";
    return;
  }
  statusEl.textContent = "校验中…";
  try {
    const [verified, machineId] = await Promise.all([verifyLicense(), getMachineId()]);
    machineEl.textContent = machineId;
    statusEl.textContent = verified.ok
      ? verified.offline
        ? "已激活 · 永久有效（离线）"
        : "已激活 · 永久有效"
      : "未激活";
    statusEl.classList.toggle("is-ok", verified.ok);
    statusEl.classList.toggle("is-warn", !verified.ok);
    if (errorEl) errorEl.textContent = verified.ok ? "" : verified.reason ?? "";
  } catch (error) {
    statusEl.textContent = "无法校验";
    statusEl.classList.add("is-warn");
    if (errorEl) errorEl.textContent = error instanceof Error ? error.message : String(error);
  }
}

async function refreshMobileStorageInfo(): Promise<void> {
  const pathEl = document.getElementById("mobile-storage-path");
  const countEl = document.getElementById("mobile-index-count");
  const conversationsEl = document.getElementById("mobile-stat-conversations");
  if (pathEl) {
    if (!isTauriRuntime()) {
      pathEl.textContent = "浏览器本地存储";
    } else {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const info = await invoke<{ path: string }>("get_storage_info");
        pathEl.textContent = info.path;
        pathEl.title = info.path;
      } catch {
        pathEl.textContent = "无法读取数据目录";
      }
    }
  }
  if (countEl) {
    const nodes = conversations.reduce((total, conversation) => total + conversation.messages.length, 0);
    countEl.textContent = String(nodes);
  }
  if (conversationsEl) conversationsEl.textContent = String(conversations.length);
}

/** 移动端「本地数据」卡片：图片占用空间 + 未引用图片数量。 */
async function refreshMobileAttachmentStats(): Promise<void> {
  const sizeEl = document.getElementById("mobile-attachment-size");
  const statsEl = document.getElementById("mobile-attachment-stats");
  if (!sizeEl && !statsEl) return;
  try {
    const deleted = await listDeletedConversations();
    const bytes = [...conversations, ...deleted].reduce(
      (sum, item) => sum + conversationAttachmentBytes(item),
      0,
    );
    const inventory = await inspectUnreferencedAttachments();
    if (sizeEl) sizeEl.textContent = formatBytes(bytes);
    if (statsEl) {
      statsEl.textContent =
        inventory.count > 0 ? `${inventorySummaryText(inventory)}，可清理` : "图片附件均在对话中使用中";
    }
  } catch {
    if (statsEl) statsEl.textContent = "无法统计图片占用";
  }
}

async function refreshMobileTrashCount(): Promise<void> {
  const el = document.getElementById("mobile-trash-count");
  if (!el) return;
  try {
    const deleted = await listDeletedConversations();
    const bytes = deleted.reduce((sum, item) => sum + conversationAttachmentBytes(item), 0);
    el.textContent = `${deleted.length} 条待清理${bytes > 0 ? ` · 含 ${formatBytes(bytes)} 图片` : ""}`;
  } catch {
    el.textContent = "";
  }
}

function ensureSettingsPanel(tab: TabState): HTMLElement {
  const existing = panelState.get(tab.id);
  if (existing) return existing.element;
  const section = document.createElement("section");
  section.className = "tab-panel settings-panel";
  section.dataset.tabId = tab.id;
  const card = settingsModal.querySelector<HTMLElement>(".modal-card");
  if (card) section.appendChild(card);
  panelsEl.appendChild(section);
  panelState.set(tab.id, { element: section });
  return section;
}

function openSettingsTab(): void {
  let tab = tabs.find((item) => item.kind === "settings");
  if (!tab) {
    tab = { id: "settings", kind: "settings", title: "设置" };
    tabs.push(tab);
  }
  renderCapabilitySettings();
  setActiveTab(tab.id);
}

let wallpaperTab: "builtin" | "upload" = "builtin";
let wallpaperLibrary: WallpaperThumbView[] = [];
let wallpaperThumbUrls: string[] = [];
let wallpaperNotice = "";
let wallpaperBusy = false;
let wallpaperQueueTimer = 0;
let wallpaperQueueDeadline = 0;
let wallpaperQueueRemaining = 0;
let wallpaperDrag: { id: string; from: number; to: number; pointerId: number } | null = null;
let suppressWallpaperQueueClickUntil = 0;

function wallpaperSummaryText(wallpaper: WallpaperSettings): string {
  if (wallpaper.mode === "off") return "已关闭，不显示壁纸";
  const mode = wallpaper.mode === "native" ? "原生" : "轻透";
  return `当前：${mode} · 浅色雾层 ${wallpaper.veilLight}% · 深色遮罩 ${wallpaper.veilDark}%`;
}

function renderWallpaperSettings(): void {
  const legacy = document.documentElement.dataset.visual === "legacy";
  const wallpaper = settings.appearance.wallpaper;
  for (const host of document.querySelectorAll<HTMLElement>("[data-wallpaper-settings]")) {
    host.innerHTML = wallpaperSettingsHtml({
      settings: wallpaper,
      tab: wallpaperTab,
      library: wallpaperLibrary,
      activeImageId: wallpaper.source === "upload" ? wallpaper.imageId : undefined,
      message: legacy ? "旧视觉不支持壁纸" : wallpaperNotice,
      disabled: legacy,
      busy: wallpaperBusy,
    });
  }
  syncWallpaperHeaderToggle();
}

async function refreshWallpaperLibrary(): Promise<void> {
  let thumbs = await listWallpaperThumbs();
  if (thumbs.length === 0) {
    // v1 -> v2 迁移：旧记录只有全图，没有 thumbs；首次进入设置页补生成。
    const records = await listWallpaperRecords();
    for (const record of records) {
      try {
        const thumbBlob = record.thumb ?? (await makeWallpaperThumb(record.blob));
        await writeWallpaperThumb({
          id: record.id,
          name: record.name,
          width: record.width,
          height: record.height,
          createdAt: record.createdAt,
          blob: thumbBlob,
        });
      } catch {
        /* 单张补图失败不阻塞其余图片。 */
      }
    }
    thumbs = await listWallpaperThumbs();
  }
  for (const url of wallpaperThumbUrls) window.setTimeout(() => URL.revokeObjectURL(url), 100);
  wallpaperThumbUrls = [];
  wallpaperLibrary = thumbs.map((thumb) => {
    const url = URL.createObjectURL(thumb.blob);
    wallpaperThumbUrls.push(url);
    return { id: thumb.id, name: thumb.name, url };
  });
  renderWallpaperSettings();
}

async function applyWallpaperSettings(): Promise<void> {
  if (settings.visual === "legacy") {
    clearWallpaper();
    renderWallpaperSettings();
    return;
  }
  const result = await applyWallpaper(settings.appearance.wallpaper).catch(() => null);
  if (result?.fallback) {
    wallpaperNotice = "自定义壁纸丢失或壁纸库不可用，已回退到内置壁纸";
  }
  renderWallpaperSettings();
}

function updateWallpaper(patch: Partial<WallpaperSettings>): void {
  settings.appearance.wallpaper = normalizeWallpaperSettings({ ...settings.appearance.wallpaper, ...patch });
  wallpaperNotice = "";
  saveSettings();
  syncWallpaperQueue();
  void applyWallpaperSettings();
}

function wallpaperQueueShouldRun(): boolean {
  const wallpaper = settings.appearance.wallpaper;
  return (
    wallpaper.mode !== "off" &&
    wallpaper.source === "upload" &&
    wallpaper.queueEnabled &&
    wallpaper.queue.length > 1
  );
}

function syncWallpaperQueue(): void {
  if (wallpaperQueueTimer) {
    window.clearTimeout(wallpaperQueueTimer);
    wallpaperQueueTimer = 0;
  }
  const wallpaper = settings.appearance.wallpaper;
  if (!wallpaperQueueShouldRun()) {
    wallpaperQueueRemaining = 0;
    return;
  }
  const currentIndex = wallpaper.imageId ? wallpaper.queue.indexOf(wallpaper.imageId) : -1;
  if (currentIndex >= 0 && currentIndex !== wallpaper.queueIndex) {
    settings.appearance.wallpaper.queueIndex = currentIndex;
    saveSettings();
  }
  scheduleWallpaperQueue(wallpaper.queueDurationMin * 60_000);
}

function scheduleWallpaperQueue(delayMs: number): void {
  if (wallpaperQueueTimer) window.clearTimeout(wallpaperQueueTimer);
  const delay = Math.max(0, delayMs);
  wallpaperQueueDeadline = Date.now() + delay;
  wallpaperQueueRemaining = 0;
  wallpaperQueueTimer = window.setTimeout(() => {
    wallpaperQueueTimer = 0;
    advanceWallpaperQueue();
  }, delay);
}

function pauseWallpaperQueue(): void {
  if (!wallpaperQueueTimer) return;
  wallpaperQueueRemaining = Math.max(0, wallpaperQueueDeadline - Date.now());
  window.clearTimeout(wallpaperQueueTimer);
  wallpaperQueueTimer = 0;
}

function resumeWallpaperQueue(): void {
  if (!wallpaperQueueShouldRun() || wallpaperQueueTimer) return;
  if (wallpaperQueueRemaining > 0) {
    scheduleWallpaperQueue(wallpaperQueueRemaining);
  } else {
    advanceWallpaperQueue();
  }
}

function applyWallpaperQueueIndex(index: number): void {
  const wallpaper = settings.appearance.wallpaper;
  const id = wallpaper.queue[index];
  if (!id) return;
  settings.appearance.wallpaper = normalizeWallpaperSettings({
    ...wallpaper,
    source: "upload",
    imageId: id,
    queueIndex: index,
    mode: wallpaper.mode === "off" ? "soft" : wallpaper.mode,
  });
  saveSettings();
  void applyWallpaperSettings();
}

function advanceWallpaperQueue(): void {
  const wallpaper = settings.appearance.wallpaper;
  if (!wallpaper.queueEnabled || wallpaper.queue.length <= 1) return;
  applyWallpaperQueueIndex(nextQueueIndex(wallpaper.queueIndex, wallpaper.queue.length));
  scheduleWallpaperQueue(wallpaper.queueDurationMin * 60_000);
}

function startWallpaperQueuePlayback(): void {
  const wallpaper = settings.appearance.wallpaper;
  if (wallpaper.queueEnabled && wallpaper.queue.length > 0 && wallpaper.mode !== "off") {
    const currentIndex = wallpaper.imageId ? wallpaper.queue.indexOf(wallpaper.imageId) : -1;
    const start = currentIndex >= 0 ? currentIndex : clampQueueIndex(wallpaper.queueIndex, wallpaper.queue.length);
    if (currentIndex < 0) applyWallpaperQueueIndex(start);
  }
  syncWallpaperQueue();
}

/** 只重置壁纸设置，不删除用户图库。 */
function resetWallpaperEffects(): void {
  settings.appearance.wallpaper = { ...DEFAULT_WALLPAPER_SETTINGS };
  wallpaperNotice = "";
  saveSettings();
  syncWallpaperQueue();
  void applyWallpaperSettings();
}

async function handleWallpaperUploads(files: File[]): Promise<void> {
  if (files.length === 0) return;
  wallpaperNotice = "";
  wallpaperBusy = true;
  wallpaperTab = "upload";
  renderWallpaperSettings();
  let lastImageId: string | null = null;
  let added = 0;
  try {
    for (const file of files) {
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
        const wallpaper = settings.appearance.wallpaper;
        settings.appearance.wallpaper = normalizeWallpaperSettings({
          ...wallpaper,
          queue: addQueueItem(wallpaper.queue, compressed.id),
          queueIndex: wallpaper.queue.length,
          source: "upload",
          imageId: compressed.id,
          mode: wallpaper.mode === "off" ? "soft" : wallpaper.mode,
        });
        lastImageId = compressed.id;
        added += 1;
      } catch (error) {
        wallpaperNotice =
          error instanceof WallpaperImageError
            ? error.message
            : error instanceof Error
              ? error.message
              : "壁纸保存失败，请重试";
      }
    }
    if (added > 0) {
      const wallpaper = settings.appearance.wallpaper;
      const index = lastImageId ? wallpaper.queue.indexOf(lastImageId) : -1;
      settings.appearance.wallpaper = normalizeWallpaperSettings({
        ...wallpaper,
        queueIndex: index >= 0 ? index : wallpaper.queueIndex,
      });
      saveSettings();
      await refreshWallpaperLibrary();
      void applyWallpaperSettings();
      syncWallpaperQueue();
      wallpaperNotice = `已添加 ${added} 张自定义壁纸。`;
    }
  } finally {
    wallpaperBusy = false;
    renderWallpaperSettings();
  }
}

async function removeWallpaperImage(id: string): Promise<void> {
  const wallpaper = settings.appearance.wallpaper;
  const index = wallpaper.queue.indexOf(id);
  try {
    await deleteWallpaper(id);
  } catch {
    wallpaperNotice = "删除失败，请稍后重试";
    renderWallpaperSettings();
    return;
  }
  let nextQueue = wallpaper.queue;
  let nextIndex = wallpaper.queueIndex;
  if (index >= 0) {
    const removed = removeQueueItem(wallpaper.queue, index, wallpaper.queueIndex);
    nextQueue = removed.queue;
    nextIndex = removed.index;
  }
  const removedCurrent = wallpaper.imageId === id;
  if (removedCurrent && nextQueue.length > 0) {
    settings.appearance.wallpaper = normalizeWallpaperSettings({
      ...wallpaper,
      queue: nextQueue,
      queueIndex: nextIndex,
      imageId: nextQueue[nextIndex],
      source: "upload",
    });
  } else if (removedCurrent) {
    settings.appearance.wallpaper = normalizeWallpaperSettings({
      ...wallpaper,
      queue: nextQueue,
      queueIndex: nextIndex,
      source: "builtin",
      imageId: undefined,
      queueEnabled: false,
    });
  } else {
    settings.appearance.wallpaper = normalizeWallpaperSettings({
      ...wallpaper,
      queue: nextQueue,
      queueIndex: nextIndex,
    });
  }
  saveSettings();
  await refreshWallpaperLibrary();
  syncWallpaperQueue();
  void applyWallpaperSettings();
}

function selectWallpaperImage(id: string): void {
  const wallpaper = settings.appearance.wallpaper;
  const index = wallpaper.queue.indexOf(id);
  settings.appearance.wallpaper = normalizeWallpaperSettings({
    ...wallpaper,
    source: "upload",
    imageId: id,
    queueIndex: index >= 0 ? index : wallpaper.queueIndex,
    mode: wallpaper.mode === "off" ? "soft" : wallpaper.mode,
  });
  saveSettings();
  syncWallpaperQueue();
  void applyWallpaperSettings();
}

function removeWallpaperQueueItem(id: string): void {
  const wallpaper = settings.appearance.wallpaper;
  const index = wallpaper.queue.indexOf(id);
  if (index < 0) return;
  const removed = removeQueueItem(wallpaper.queue, index, wallpaper.queueIndex);
  const isCurrent = wallpaper.imageId === id;
  settings.appearance.wallpaper = normalizeWallpaperSettings({
    ...wallpaper,
    queue: removed.queue,
    queueIndex: removed.index,
    queueEnabled: removed.queue.length > 0 ? wallpaper.queueEnabled : false,
    ...(isCurrent && removed.queue.length > 0 ? { imageId: removed.queue[removed.index] } : {}),
  });
  saveSettings();
  syncWallpaperQueue();
  if (isCurrent && removed.queue.length > 0) void applyWallpaperSettings();
  else renderWallpaperSettings();
}

function clearWallpaperQueue(): void {
  const wallpaper = settings.appearance.wallpaper;
  settings.appearance.wallpaper = normalizeWallpaperSettings({
    ...wallpaper,
    queue: [],
    queueIndex: 0,
    queueEnabled: false,
  });
  saveSettings();
  syncWallpaperQueue();
  renderWallpaperSettings();
}

function reorderWallpaperQueue(from: number, to: number): void {
  const wallpaper = settings.appearance.wallpaper;
  const queue = moveItem(wallpaper.queue, from, to);
  const queueIndex = reindexAfterMove(wallpaper.queueIndex, from, to, wallpaper.queue.length);
  settings.appearance.wallpaper = normalizeWallpaperSettings({ ...wallpaper, queue, queueIndex });
  saveSettings();
  syncWallpaperQueue();
  renderWallpaperSettings();
}

function openSettings(): void {
  // 手机端设置是独立页面，不是桌面设置弹窗；空弹窗会整屏盖住设置页，必须直接走移动入口。
  if (isMobileLayout()) {
    openMobileSettings();
    return;
  }
  renderProviderList();
  applyTheme();
  renderCapabilitySettings();
  renderMemoryEntries();
  setSettingsGroup(settingsGroup);
  renderSettingsUsage();
  wallpaperTab = settings.appearance.wallpaper.source === "upload" ? "upload" : "builtin";
  renderWallpaperSettings();
  void refreshWallpaperLibrary();
  window.requestAnimationFrame(() => refreshWallpaperDialogTone());
  void refreshSettingsLicense();
  settingsStorage.textContent = isTauriRuntime()
    ? `${conversations.length} 条对话 · database.json · 本机`
    : `${conversations.length} 条对话 · IndexedDB · 本机`;
  void refreshStorageInfo();
  void updateTrashCount();
  void refreshAttachmentStats();
  openSettingsTab();
}

function closeSettings(): void {
  const tab = tabs.find((item) => item.kind === "settings");
  if (tab) closeTab(tab.id);
  settingsModal.classList.add("hidden");
  if (isMobileLayout()) setMobileView("conversation");
}

/* ------------------------------- 回收站 ------------------------------- */

const trashModal = document.getElementById("trash-modal") as HTMLElement;
const trashListEl = document.getElementById("trash-list") as HTMLElement;

async function updateTrashCount(): Promise<void> {
  const countEl = document.getElementById("trash-count");
  if (!countEl) return;
  try {
    const deleted = await listDeletedConversations();
    const bytes = deleted.reduce((sum, item) => sum + conversationAttachmentBytes(item), 0);
    countEl.textContent =
      deleted.length > 0
        ? `${deleted.length} 条对话待清理${bytes > 0 ? ` · 含 ${formatBytes(bytes)} 图片` : ""}`
        : "";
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
      const imageBytes = conversationAttachmentBytes(item);
      const imageMeta = imageBytes > 0 ? ` · 含 ${formatBytes(imageBytes)} 图片` : "";
      return `<div class="trash-item" data-trash-id="${escapeHtml(item.id)}">
        <div class="trash-item-info">
          <span class="trash-item-title">${escapeHtml(conversationTitle(item))}</span>
          <span class="trash-item-meta">${item.messages.length} 条消息${imageMeta} · ${daysLeft} 天后自动清理</span>
        </div>
        <div class="trash-item-actions">
          <button type="button" class="button secondary" data-trash-action="restore" data-trash-id="${escapeHtml(item.id)}">恢复</button>
          <button type="button" class="button danger-ghost" data-trash-action="purge" data-trash-id="${escapeHtml(item.id)}">彻底删除</button>
        </div>
      </div>`;
    })
    .join("");
}

/** 设置页「本地图片附件」提示：分类、条数与占用。 */
async function refreshAttachmentStats(): Promise<void> {
  const el = document.getElementById("attachment-stats");
  const copy = document.getElementById("copy-attachment-list") as HTMLButtonElement | null;
  if (!el) return;
  try {
    const inventory = await inspectUnreferencedAttachments();
    el.textContent = inventorySummaryText(inventory);
    if (copy) copy.disabled = inventory.count === 0;
  } catch {
    el.textContent = "";
  }
}

let lastAttachmentAudit: AttachmentAudit | null = null;

/** 只读扫描：未引用 / 仅回收站引用 / 记录缺失；不删除、不改库。 */
async function scanAttachmentHealth(): Promise<void> {
  const el = document.getElementById("attachment-audit-stats");
  const copy = document.getElementById("copy-attachment-audit") as HTMLButtonElement | null;
  const button = document.getElementById("scan-attachment-health") as HTMLButtonElement | null;
  if (!el) return;
  if (button) button.disabled = true;
  el.textContent = "正在扫描…";
  try {
    lastAttachmentAudit = await inspectAttachmentHealth();
    el.textContent = auditSummaryText(lastAttachmentAudit);
    if (copy) copy.disabled = lastAttachmentAudit.orphan.length + lastAttachmentAudit.trashOnly.length + lastAttachmentAudit.missing.length === 0;
  } catch (error) {
    lastAttachmentAudit = null;
    el.textContent = `扫描失败：${error instanceof Error ? error.message : String(error)}`;
    if (copy) copy.disabled = true;
  } finally {
    if (button) button.disabled = false;
  }
}

/** 复制只读扫描清单：类别 + key + 引用方。 */
async function copyAttachmentAudit(): Promise<void> {
  if (!lastAttachmentAudit) {
    showToast("先扫描一次附件引用，再复制清单", "info");
    return;
  }
  try {
    const text = auditListText(lastAttachmentAudit);
    if (!text) {
      showToast("没有需要复制的异常附件", "info");
      return;
    }
    await navigator.clipboard.writeText(text);
    showToast("已复制附件引用扫描清单");
  } catch (error) {
    showToast(`复制失败：${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

/** 复制盘点清单：一行一个附件，带原始字节数，便于删除前核对。 */
async function copyAttachmentInventory(): Promise<void> {  try {
    const inventory = await inspectUnreferencedAttachments();
    if (inventory.count === 0) {
      showToast("没有未引用的附件可复制", "info");
      return;
    }
    const text = inventoryListText(inventory);
    await navigator.clipboard.writeText(text);
    showToast(`已复制 ${inventory.count} 条附件清单`);
  } catch (error) {
    showToast(`复制失败：${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

/** 维护项：清理重复导入/删除后残留在附件库里的旧附件。 */
async function cleanupUnreferencedAttachments(): Promise<void> {
  try {
    const inventory = await inspectUnreferencedAttachments();
    if (inventory.count === 0) {
      showToast("没有发现未引用的附件", "info");
      await refreshAttachmentStats();
      await refreshMobileAttachmentStats();
      return;
    }
    if (
      !(await confirmAction({
        title: "清理未引用附件",
        message: `发现 ${inventorySummaryText(inventory)}。\n清理后无法恢复，建议先「复制清单」核对。`,
        confirmLabel: "立即清理",
        danger: true,
      }))
    ) {
      return;
    }
    const removed = await purgeUnreferencedAttachments();
    showToast(`已清理 ${removed} 个未引用附件`);
    await refreshAttachmentStats();
    await refreshMobileAttachmentStats();
  } catch (error) {
    showSaveFailure(error);
  }
}

function refreshAllConversationPanels(): void {
  for (const tab of tabs) {
    if (tab.kind === "conversation") refreshConversationPanel(tab);
  }
  updateProviderSelects();
}

async function importFile(file: File): Promise<void> {
  showProgressToast(`正在解析 ${file.name}…`);
  try {
    const result = await importHistoryFile(file, showProgressToast);
    if (result.conversations.length === 0) {
      showToast("文件里没有识别出对话", "error");
      return;
    }
    // 重复导入不能直接跳过：旧记录可能缺少新版本才写入的附件 key（图片）。
    // 命中已有对话时保留标题/分类/星标，只把消息更新为新导入的数据。
    const { toWrite, added, updated } = mergeImportedConversations(
      conversations,
      result.conversations,
    );
    if (toWrite.length === 0) {
      showToast("文件里没有可写入的对话", "info");
      closeSettings();
      return;
    }
    showProgressToast(`正在写入 ${toWrite.length} 个对话…`);
    await putConversations(toWrite);
    await reloadConversations();
    const parts: string[] = [];
    if (added > 0) parts.push(`已导入 ${added} 条对话`);
    if (updated > 0) parts.push(`更新 ${updated} 条已有对话`);
    if (result.skipped) parts.push(`跳过 ${result.skipped} 条无法识别`);
    showToast(parts.join("，") || "导入完成");
    closeSettings();
  } catch (error) {
    if (error instanceof MobileImportTooLargeError) {
      void offerDesktopSyncForLargeImport();
      return;
    }
    if (error instanceof SaveFailedError) showSaveFailure(error);
    else showToast(`导入失败：${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

/**
 * 移动端导入超大导出包时不直接报错：
 * 先说明原因，再给出「生成电脑端同步二维码」入口，最后引导去扫码。
 */
async function offerDesktopSyncForLargeImport(): Promise<void> {
  const openGuide = await confirmAction({
    title: "文件太大，手机无法导入",
    message:
      "该导出包超过 150MB，手机内存不足以解析。请先在电脑端导入完整数据（含图片），再生成同步二维码，用手机扫码同步。",
    confirmLabel: "生成电脑端同步二维码",
    cancelLabel: "取消",
  });
  if (!openGuide) return;
  const startScan = await confirmAction({
    title: "在电脑端生成同步二维码",
    message:
      "步骤：① 打开电脑端 AI 记忆中枢；② 进入 设置 → 数据与安全 → 扫码同步；③ 点击「生成二维码」；④ 回到手机点击「去扫码」。",
    confirmLabel: "去扫码",
    cancelLabel: "稍后",
  });
  if (startScan) void startMobileScanSync();
}

/* ------------------------------------------------------------------ */
/* 数据同步                                                            */
/* ------------------------------------------------------------------ */

async function reloadConversations(render = true): Promise<void> {
  conversations = await listConversations();
  insights.invalidate();
  if (render) {
    sidebar.renderList();
    refreshDashboard();
    // 移动端首页是独立列表（抽屉里的历史不是它）；导入/删除/恢复后不重绘就一直是旧列表，
    // 得切页或杀进程才刷新——用户会以为「导入的对话没进来」。
    if (isMobileLayout()) renderMobileHome();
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
  // 参数解释与平台无关，桌面/移动都会执行这里，统一渲染一次。
  renderModelParamHints();
  document.getElementById("tab-settings")?.addEventListener("click", openSettings);
  document.getElementById("lan-sync-close")?.addEventListener("click", () => void closeLanSync());
  document.getElementById("lan-sync-close-2")?.addEventListener("click", () => void closeLanSync());
  document.getElementById("lan-sync-stop")?.addEventListener("click", () => void closeLanSync());
  document.getElementById("lan-sync-modal")?.addEventListener("click", (event) => {
    if (event.target === event.currentTarget) void closeLanSync();
  });

  // 移动端底部导航栏：视图切换统一在 initMobileShell() 里绑定（见文件末尾）
  document.getElementById("settings-close")?.addEventListener("click", closeSettings);
  document.getElementById("settings-save")?.addEventListener("click", closeSettings);
  document.querySelectorAll<HTMLElement>("[data-memory-add]").forEach((button) => {
    button.addEventListener("click", () => openMemoryEditor());
  });
  document.getElementById("memory-close")?.addEventListener("click", closeMemoryEditor);
  document.getElementById("memory-cancel")?.addEventListener("click", closeMemoryEditor);
  document.getElementById("memory-save")?.addEventListener("click", saveMemoryEntry);
  document.getElementById("memory-modal")?.addEventListener("click", (event) => {
    if (event.target === event.currentTarget) closeMemoryEditor();
  });
  document.getElementById("conversation-close")?.addEventListener("click", closeConversationSettings);
  document.getElementById("conversation-cancel")?.addEventListener("click", closeConversationSettings);
  document.getElementById("conversation-save")?.addEventListener("click", () => void saveConversationSettings());
  document.getElementById("conversation-reset")?.addEventListener("click", () => void saveConversationSettings(true));
  document.getElementById("conversation-modal")?.addEventListener("click", (event) => {
    if (event.target === event.currentTarget) closeConversationSettings();
  });
  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    const edit = target?.closest<HTMLElement>("[data-memory-edit]")?.dataset.memoryEdit;
    if (edit) {
      openMemoryEditor(edit);
      return;
    }
    const toggle = target?.closest<HTMLElement>("[data-memory-toggle]")?.dataset.memoryToggle;
    if (toggle) {
      void toggleMemoryEntry(toggle);
      return;
    }
    const remove = target?.closest<HTMLElement>("[data-memory-delete]")?.dataset.memoryDelete;
    if (remove) void deleteMemoryEntry(remove);
  });
  document.querySelectorAll<HTMLElement>("[data-settings-group]").forEach((button) => {
    button.addEventListener("click", () => setSettingsGroup(button.dataset.settingsGroup ?? "appearance"));
  });
  document.querySelectorAll<HTMLElement>("[data-mobile-settings-group-target]").forEach((button) => {
    button.addEventListener("click", () => setSettingsGroup(button.dataset.mobileSettingsGroupTarget ?? "appearance"));
  });
  bindSettingsSearch();
  providerList.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("[data-provider-add]")) openProviderEditor();
  });
  document.getElementById("settings-copy-machine")?.addEventListener("click", () => {
    const machineId = document.getElementById("settings-machine-id")?.textContent?.trim() ?? "";
    if (!machineId) return;
    void navigator.clipboard.writeText(machineId).then(
      () => showToast("机器码已复制"),
      () => showToast("复制失败", "error"),
    );
  });
  document.getElementById("settings-activate")?.addEventListener("click", () => {
    void (async () => {
      const input = document.getElementById("settings-license-input") as HTMLInputElement | null;
      const errorEl = document.getElementById("settings-license-error");
      const code = input?.value.trim() ?? "";
      if (!code) {
        if (errorEl) errorEl.textContent = "请先输入激活码";
        return;
      }
      if (errorEl) errorEl.textContent = "正在激活…";
      try {
        const result = await activateLicense(code);
        if (!result.ok) {
          if (errorEl) errorEl.textContent = activationFailureText(result.error);
          return;
        }
        if (input) input.value = "";
        await refreshSettingsLicense();
        showToast("激活成功");
      } catch (error) {
        if (errorEl) errorEl.textContent = describeActivateError(error);
      }
    })();
  });
  document.getElementById("settings-lan-sync")?.addEventListener("click", () => void openLanSync());

  // 备份与恢复
  void refreshLastBackupTime();
  document.getElementById("btn-backup-now")?.addEventListener("click", () => void doBackupNow());
  document.getElementById("btn-backup-export")?.addEventListener("click", () => void doExportBackup());
  document.getElementById("btn-backup-restore")?.addEventListener("click", () => void doRestoreBackup());
  const settingsImportInput = document.getElementById("settings-import-file") as HTMLInputElement | null;
  const pickSettingsFile = () => settingsImportInput?.click();
  document.getElementById("settings-export-json")?.addEventListener("click", () => void exportSettingsFile());
  document.getElementById("settings-import-json")?.addEventListener("click", pickSettingsFile);
  document.getElementById("mobile-settings-export-json")?.addEventListener("click", () => void exportSettingsFile());
  document.getElementById("mobile-settings-import-json")?.addEventListener("click", pickSettingsFile);
  settingsImportInput?.addEventListener("change", () => {
    const file = settingsImportInput.files?.[0];
    settingsImportInput.value = "";
    if (file) void importSettingsFile(file);
  });
  // 回收站
  document.getElementById("open-trash")?.addEventListener("click", () => void openTrash());
  document.getElementById("cleanup-attachments")?.addEventListener("click", () => void cleanupUnreferencedAttachments());
  document.getElementById("copy-attachment-list")?.addEventListener("click", () => void copyAttachmentInventory());
  document.getElementById("scan-attachment-health")?.addEventListener("click", () => void scanAttachmentHealth());
  document.getElementById("copy-attachment-audit")?.addEventListener("click", () => void copyAttachmentAudit());
  document.getElementById("selection-delete")?.addEventListener("click", () => void moveSelectedToTrash());
  // 通用确认弹窗
  document.getElementById("confirm-ok")?.addEventListener("click", () => settleConfirm(true));
  document.getElementById("confirm-cancel")?.addEventListener("click", () => settleConfirm(false));
  confirmModal?.addEventListener("click", (event) => {
    if (event.target === confirmModal) settleConfirm(false);
  });
  // 来源卡站点图标：CDN 图标可能 404，加载失败时退回「首字」占位。
  // CSP 禁内联 onerror，只能靠捕获阶段的 error 监听（img 的 error 不冒泡）。
  document.addEventListener(
    "error",
    (event) => {
      const target = event.target;
      if (target instanceof HTMLImageElement && target.classList.contains("message-source-icon-img")) {
        target.closest(".message-source-icon")?.classList.add("is-missing");
      }
    },
    true
  );
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && confirmResolve) {
      // 只关闭确认框，不要让后续的 Esc 处理（例如关闭设置）也执行。
      event.stopImmediatePropagation();
      settleConfirm(false);
    }
  });
  document.getElementById("trash-close")?.addEventListener("click", closeTrash);
  trashModal.addEventListener("click", (event) => {
    if (event.target === trashModal) closeTrash();
  });
  document.getElementById("trash-empty-all")?.addEventListener("click", () => {
    void (async () => {
      let deleted: UniversalConversation[] = [];
      try {
        deleted = await listDeletedConversations();
      } catch (error) {
        showSaveFailure(error);
        return;
      }
      if (deleted.length === 0) return;
      const bytes = deleted.reduce((sum, item) => sum + conversationAttachmentBytes(item), 0);
      const releaseHint = bytes > 0 ? `，并释放约 ${formatBytes(bytes)} 图片` : "";
      if (
        !(await confirmAction({
          title: "清空回收站",
          message: `将永久删除 ${deleted.length} 条对话${releaseHint}，不可恢复。`,
          confirmLabel: "清空回收站",
          danger: true,
        }))
      ) {
        return;
      }
      try {
        for (const item of deleted) await purgeConversation(item.id);
        showToast(`已清空回收站，永久删除 ${deleted.length} 条对话`);
        await reloadConversations();
        await renderTrashList();
        void updateTrashCount();
        refreshMobileTrashCount();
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
          if (!(await restoreConversation(id))) {
            showToast("该对话不存在或已被彻底删除", "error");
            await renderTrashList();
            return;
          }
          showToast("已恢复对话");
        } else if (action === "purge") {
          const deleted = await listDeletedConversations();
          const targetItem = deleted.find((entry) => entry.id === id);
          const bytes = targetItem ? conversationAttachmentBytes(targetItem) : 0;
          const releaseHint = bytes > 0 ? `将释放约 ${formatBytes(bytes)} 图片，` : "";
          if (
            !(await confirmAction({
              title: "彻底删除",
              message: `确定永久删除这条对话吗？${releaseHint}本地图片附件也会一并删除，且不可恢复。`,
              confirmLabel: "永久删除",
              danger: true,
            }))
          ) {
            return;
          }
          await purgeConversation(id);
          showToast("已永久删除");
        }
        await reloadConversations();
        await renderTrashList();
        void updateTrashCount();
        refreshMobileTrashCount();
      } catch (error) {
        showSaveFailure(error);
      }
    })();
  });
  sidebarToggle.addEventListener("click", () => applySidebarCollapsed(!app.classList.contains("is-sidebar-collapsed")));
  document.getElementById("sidebar-search-rail")?.addEventListener("click", () => {
    applySidebarCollapsed(false);
    (document.getElementById("global-search") as HTMLInputElement | null)?.focus();
  });
  document.querySelectorAll<HTMLElement>("[data-view-kind]").forEach((button) => {
    button.addEventListener("click", () => {
      const kind = button.dataset.viewKind;
      if (kind === "conversation" || kind === "dashboard" || kind === "search" || kind === "settings") openView(kind);
    });
  });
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
      void deleteProvider(remove.dataset.providerDelete);
      return;
    }
    const card = target.closest<HTMLElement>("[data-provider-id]");
    if (card?.dataset.providerId) switchProvider(card.dataset.providerId);
  });
  providerModal.addEventListener("click", (event) => {
    const reset = (event.target as HTMLElement).closest("[data-model-params-reset]");
    if (reset) {
      fillModelParameterInputs(DEFAULT_MODEL_PARAMETERS);
      const paramsDetails = providerModal.querySelector<HTMLDetailsElement>("details[data-model-params]");
      if (paramsDetails) updateModelParamsSummary(paramsDetails);
      return;
    }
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
    showToast(isTauriRuntime() ? "数据保存在 database.json；API Key 加密保存在 config.json，不经过任何中转服务。" : "数据只保存在本机浏览器存储；API Key 加密保存在本机密文仓，不经过任何中转服务。"),
  );
  document.getElementById("import-button")?.addEventListener("click", () => fileInput.click());
  document.getElementById("settings-import")?.addEventListener("click", () => fileInput.click());

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (file) void importFile(file);
  });
  settingsModal.addEventListener("click", (event) => {
    if (event.target === settingsModal) closeSettings();
  });

  // 主题切换：全局事件委托，桌面设置页/手机设置页/后续动态渲染的按钮都能生效。
  // 必须放在 bindEvents（桌面、手机都会执行），不能放进 initMobileShell。
  document.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLElement>(
      "[data-theme-mode], [data-theme-set]",
    );
    if (!button) return;
    const value = button.dataset.themeMode ?? button.dataset.themeSet;
    if (value === "dark" || value === "light" || value === "system") setTheme(value);
  });

  // 能力开关与自动朗读：桌面设置页在 panels 内，手机设置页/设置弹窗在 panels 外，
  // 所以必须挂在 document 上，否则移动端点了没有反应。
  document.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLElement>(
      '[data-action="toggle-capability"], [data-action="toggle-auto-read"], [data-action="summarize-now"]',
    );
    if (!button) return;
    const action = button.dataset.action;
    if (action === "summarize-now") {
      const activeTab = getActiveTab();
      const target =
        activeTab.kind === "conversation" && getConversation(activeTab)
          ? activeTab
          : [...tabs].reverse().find((tab) => tab.kind === "conversation" && getConversation(tab));
      if (!target) {
        showToast("当前没有可摘要的对话", "info");
        return;
      }
      void composer.summarize(target.id, { force: true });
      return;
    }
    if (action === "toggle-capability") {
      const capability = button.dataset.capability;
      // 开关变了，输入框里的麦克风/联网/插图入口要立刻跟着变，不然得切一次会话才生效。
      const afterToggle = (): void => {
        syncComposerGates();
      };
      if (capability === "webSearch") {
        settings.capabilities.webSearch = !settings.capabilities.webSearch;
        saveSettings();
        renderCapabilitySettings();
        afterToggle();
        const activeSearch = tabs.find((tab) => tab.kind === "search");
        if (activeSearch) {
          activeSearch.searchWebQuery = "";
          activeSearch.searchWebHits = undefined;
          refreshSearchPanel(activeSearch);
        }
        showToast(settings.capabilities.webSearch ? "已开启官方网页检索" : "已关闭官方网页检索", "info");
      }
      if (capability === "vision") {
        // 图像能力属于模型本身，旧版开关已移除；点到遗留按钮时直接说明。
        showToast("图像输入由模型决定，无需单独开启：deepseek-flash 已支持插图", "info");
      }
      if (capability === "ocr") {
        settings.capabilities.ocr = !settings.capabilities.ocr;
        saveSettings();
        renderCapabilitySettings();
        afterToggle();
        showToast(settings.capabilities.ocr ? "已开启文档 OCR" : "已关闭文档 OCR", "info");
      }
      if (capability === "asr") {
        settings.capabilities.asr = !settings.capabilities.asr;
        saveSettings();
        renderCapabilitySettings();
        afterToggle();
        showToast(settings.capabilities.asr ? "已开启语音输入" : "已关闭语音输入", "info");
      }
      if (capability === "autoSummary") {
        settings.capabilities.autoSummary = !settings.capabilities.autoSummary;
        saveSettings();
        renderCapabilitySettings();
        showToast(
          settings.capabilities.autoSummary
            ? "已开启自动摘要：达到 12 条或 6000 字后生成一次"
            : "已关闭自动摘要；仍可用 /compact 手动生成",
          "info",
        );
      }
      if (capability === "summaryFrozen") {
        settings.capabilities.summaryFrozen = !settings.capabilities.summaryFrozen;
        saveSettings();
        renderCapabilitySettings();
        showToast(
          settings.capabilities.summaryFrozen
            ? "已冻结自动摘要；手动「立即摘要」与 /compact 仍可用"
            : "已解除冻结，自动摘要恢复",
          "info",
        );
      }
    }
    if (action === "toggle-auto-read") {
      settings.capabilities.autoRead = !settings.capabilities.autoRead;
      if (!settings.capabilities.autoRead) stopSpeech();
      saveSettings();
      renderCapabilitySettings();
      showToast(settings.capabilities.autoRead ? "已开启自动朗读" : "已关闭自动朗读", "info");
    }
  });

  // 视觉体系与外观维度：桌面设置页、手机设置页共用同一套 data-* 控件。
  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    const visualButton = target?.closest<HTMLElement>("[data-visual-system]");
    if (visualButton) {
      const value = visualButton.dataset.visualSystem;
      if (value === "index" || value === "legacy") setVisual(value);
      return;
    }
    const appearanceButton = target?.closest<HTMLElement>("[data-appearance]");
    if (!appearanceButton) return;
    const key = appearanceButton.dataset.appearance;
    const value = appearanceButton.dataset.value;
    if (key === "paper") {
      updateAppearance({ paper: settings.appearance.paper === "grain" ? "plain" : "grain" });
      return;
    }
    if (key === "motion") {
      updateAppearance({ motion: settings.appearance.motion === "full" ? "reduced" : "full" });
      return;
    }
    if (key === "accent" && value) updateAppearance({ accent: value as AccentTone });
    if (key === "density" && value) updateAppearance({ density: value as DensityMode });
    if (key === "corners" && value) updateAppearance({ corners: value as CornerStyle });
  });

  // 壁纸：同一套委托同时服务桌面设置与移动设置，控件 HTML 由组件共用。
  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;

    if (target?.closest(".wallpaper-quick-toggle")) {
      updateWallpaper({ mode: settings.appearance.wallpaper.mode === "native" ? "soft" : "native" });
      return;
    }

    const enabled = target?.closest<HTMLElement>("[data-wallpaper-enabled]");
    if (enabled) {
      updateWallpaper({ mode: settings.appearance.wallpaper.mode === "off" ? "soft" : "off" });
      return;
    }

    const tab = target?.closest<HTMLElement>("[data-wallpaper-tab]");
    if (tab?.dataset.wallpaperTab === "builtin" || tab?.dataset.wallpaperTab === "upload") {
      wallpaperTab = tab.dataset.wallpaperTab;
      renderWallpaperSettings();
      return;
    }

    const builtin = target?.closest<HTMLElement>("[data-wallpaper-builtin]");
    if (builtin?.dataset.wallpaperBuiltin && /^builtin-\d+$/.test(builtin.dataset.wallpaperBuiltin)) {
      updateWallpaper({
        source: "builtin",
        builtinId: builtin.dataset.wallpaperBuiltin as WallpaperSettings["builtinId"],
        mode: settings.appearance.wallpaper.mode === "off" ? "soft" : settings.appearance.wallpaper.mode,
      });
      return;
    }

    if (target?.closest("[data-wallpaper-native]")) {
      updateWallpaper({ mode: settings.appearance.wallpaper.mode === "native" ? "soft" : "native" });
      return;
    }

    if (target?.closest("[data-wallpaper-header-toggle]")) {
      updateWallpaper({ headerQuickToggle: !settings.appearance.wallpaper.headerQuickToggle });
      return;
    }

    if (target?.closest("[data-wallpaper-reset-effects]")) {
      resetWallpaperEffects();
      return;
    }

    if (target?.closest("[data-wallpaper-upload]")) {
      document.getElementById("wallpaper-file-input")?.click();
      return;
    }

    const queueAdd = target?.closest<HTMLElement>("[data-queue-add]");
    if (queueAdd?.dataset.queueAdd) {
      const wallpaper = settings.appearance.wallpaper;
      const nextQueue = addQueueItem(wallpaper.queue, queueAdd.dataset.queueAdd);
      if (nextQueue.length === wallpaper.queue.length) return;
      const wasEmpty = wallpaper.queue.length === 0;
      updateWallpaper({
        queue: nextQueue,
        queueEnabled: true,
        queueIndex: wasEmpty ? 0 : wallpaper.queueIndex,
        ...(wasEmpty
          ? {
              source: "upload" as const,
              imageId: queueAdd.dataset.queueAdd,
              mode: wallpaper.mode === "off" ? ("soft" as const) : wallpaper.mode,
            }
          : {}),
      });
      return;
    }

    const queueRemove = target?.closest<HTMLElement>("[data-queue-remove]");
    if (queueRemove?.dataset.queueRemove) {
      removeWallpaperQueueItem(queueRemove.dataset.queueRemove);
      return;
    }

    if (target?.closest("[data-queue-clear]")) {
      clearWallpaperQueue();
      return;
    }

    const queueItem = target?.closest<HTMLElement>("[data-queue-item]");
    if (queueItem?.dataset.queueItem) {
      if (Date.now() < suppressWallpaperQueueClickUntil) return;
      selectWallpaperImage(queueItem.dataset.queueItem);
      return;
    }

    const galleryRemove = target?.closest<HTMLElement>("[data-wallpaper-delete-image]");
    if (galleryRemove?.dataset.wallpaperDeleteImage) {
      const id = galleryRemove.dataset.wallpaperDeleteImage;
      if (window.confirm("删除这张自定义壁纸？它会同时从播放队列移除。")) {
        void removeWallpaperImage(id);
      }
      return;
    }

    const galleryItem = target?.closest<HTMLElement>("[data-wallpaper-image]");
    if (galleryItem?.dataset.wallpaperImage) {
      selectWallpaperImage(galleryItem.dataset.wallpaperImage);
    }
  });

  document.addEventListener("pointerdown", (event) => {
    const target = event.target as HTMLElement | null;
    const handle = target?.closest<HTMLElement>("[data-queue-handle]");
    const item = handle?.closest<HTMLElement>("[data-queue-item]");
    if (!handle || !item?.dataset.queueItem || event.button !== 0) return;
    event.preventDefault();
    const from = Number(item.dataset.queueIndex ?? "0");
    wallpaperDrag = { id: item.dataset.queueItem, from, to: from, pointerId: event.pointerId };
    item.classList.add("is-dragging");
    document.documentElement.dataset.wallpaperDragging = "on";
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      /* 触控板/旧浏览器可能不支持指针捕获。 */
    }
  });

  document.addEventListener("pointermove", (event) => {
    if (!wallpaperDrag || event.pointerId !== wallpaperDrag.pointerId) return;
    event.preventDefault();
    const element = document.elementFromPoint(event.clientX, event.clientY);
    const item = element?.closest<HTMLElement>("[data-queue-item]");
    if (!item || item.dataset.queueItem === wallpaperDrag.id) return;
    document.querySelectorAll<HTMLElement>("[data-queue-item].is-drop-target").forEach((node) => {
      node.classList.remove("is-drop-target");
    });
    item.classList.add("is-drop-target");
    wallpaperDrag.to = Number(item.dataset.queueIndex ?? String(wallpaperDrag.to));
  });

  const endWallpaperDrag = (event: PointerEvent): void => {
    if (!wallpaperDrag || event.pointerId !== wallpaperDrag.pointerId) return;
    const drag = wallpaperDrag;
    wallpaperDrag = null;
    document.querySelectorAll<HTMLElement>("[data-queue-item]").forEach((node) => {
      node.classList.remove("is-dragging", "is-drop-target");
    });
    delete document.documentElement.dataset.wallpaperDragging;
    if (drag.to !== drag.from) {
      suppressWallpaperQueueClickUntil = Date.now() + 400;
      reorderWallpaperQueue(drag.from, drag.to);
    }
  };
  document.addEventListener("pointerup", endWallpaperDrag);
  document.addEventListener("pointercancel", endWallpaperDrag);

  document.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target || target.closest("input, textarea, [contenteditable='true']")) return;
    const queueItem = target.closest<HTMLElement>("[data-queue-item]");
    if (queueItem?.dataset.queueItem && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      selectWallpaperImage(queueItem.dataset.queueItem);
      return;
    }
    if (queueItem?.dataset.queueItem && event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      const from = Number(queueItem.dataset.queueIndex ?? "0");
      reorderWallpaperQueue(from, from + (event.key === "ArrowLeft" ? -1 : 1));
    }
  });

  document.addEventListener("input", (event) => {
    const range = (event.target as HTMLElement | null)?.closest<HTMLInputElement>(
      "[data-wallpaper-veil-light], [data-wallpaper-veil-dark]",
    );
    if (!range) return;
    const key = range.hasAttribute("data-wallpaper-veil-light") ? "veilLight" : "veilDark";
    const next = normalizeWallpaperSettings({
      ...settings.appearance.wallpaper,
      [key]: Number(range.value),
    });
    settings.appearance.wallpaper = next;
    setWallpaperVeil(next);
    const labelKey = key === "veilLight" ? "data-wallpaper-veil-light-value" : "data-wallpaper-veil-dark-value";
    document.querySelectorAll<HTMLElement>(`[${labelKey}]`).forEach((label) => {
      label.textContent = `${next[key]}%`;
    });
    document.querySelectorAll<HTMLElement>("[data-wallpaper-note]").forEach((label) => {
      label.textContent = wallpaperSummaryText(next);
    });
    saveSettings();
  });

  document.addEventListener("input", (event) => {
    const range = (event.target as HTMLElement | null)?.closest<HTMLInputElement>("[data-wallpaper-effect]");
    if (!range) return;
    const key = range.dataset.wallpaperEffect;
    if (key !== "blur" && key !== "brightness" && key !== "scale") return;
    const next = normalizeWallpaperSettings({
      ...settings.appearance.wallpaper,
      [key]: Number(range.value),
    });
    settings.appearance.wallpaper = next;
    setWallpaperEffects(next);
    document.querySelectorAll<HTMLElement>(`[data-wallpaper-${key}-value]`).forEach((label) => {
      if (key === "blur") label.textContent = `${next.blur}px`;
      else if (key === "scale") label.textContent = `${next.scale - 100}%`;
      else label.textContent = `${next.brightness}%`;
    });
    document.querySelectorAll<HTMLElement>("[data-wallpaper-note]").forEach((label) => {
      label.textContent = wallpaperSummaryText(next);
    });
    saveSettings();
  });

  document.addEventListener("input", (event) => {
    const range = (event.target as HTMLElement | null)?.closest<HTMLInputElement>("[data-queue-duration]");
    if (!range) return;
    const next = normalizeWallpaperSettings({
      ...settings.appearance.wallpaper,
      queueDurationMin: Number(range.value),
    });
    settings.appearance.wallpaper = next;
    document.querySelectorAll<HTMLElement>("[data-queue-duration-value]").forEach((label) => {
      label.textContent = `${next.queueDurationMin} 分钟`;
    });
    saveSettings();
    syncWallpaperQueue();
  });

  document.addEventListener("change", (event) => {
    const voiceSelect = (event.target as HTMLElement | null)?.closest<HTMLSelectElement>("[data-voice-id]");
    if (voiceSelect) {
      settings.capabilities.voiceId = voiceSelect.value === "tide" ? "tide" : "stella";
      stopSpeech();
      saveSettings();
      renderCapabilitySettings();
      return;
    }
    const toggle = (event.target as HTMLElement | null)?.closest<HTMLInputElement>("[data-queue-toggle]");
    if (!toggle) return;
    const wallpaper = settings.appearance.wallpaper;
    settings.appearance.wallpaper = normalizeWallpaperSettings({
      ...wallpaper,
      queueEnabled: toggle.checked,
    });
    saveSettings();
    if (settings.appearance.wallpaper.queueEnabled) startWallpaperQueuePlayback();
    else syncWallpaperQueue();
    renderWallpaperSettings();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pauseWallpaperQueue();
    else resumeWallpaperQueue();
  });

  let wallpaperToneFrame = 0;
  window.addEventListener("resize", () => {
    if (wallpaperToneFrame) return;
    wallpaperToneFrame = window.requestAnimationFrame(() => {
      wallpaperToneFrame = 0;
      refreshWallpaperTone();
    });
  });

  document.getElementById("wallpaper-file-input")?.addEventListener("change", (event) => {
    const input = event.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (files.length > 0) void handleWallpaperUploads(files);
  });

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
  // 洞察页回忆入口：桌面与手机共用同一提交口径，回车与按钮都能发起本地检索。
  document.addEventListener("submit", (event) => {
    const form = (event.target as HTMLElement | null)?.closest<HTMLFormElement>(
      "form[data-recall-form], form[data-mrecall-form]",
    );
    if (!form) return;
    event.preventDefault();
    const input = form.querySelector<HTMLInputElement>('input[type="search"]');
    const query = input?.value.trim() ?? "";
    if (!query) return;
    // 手机洞察页是浮层：先收起浮层，再切到检索标签，否则结果被统计页盖住。
    if (isMobileLayout()) closeMobileInsights();
    openIntentSearch(query);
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
        sidebar.clearSearch();
      }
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
    if (action === "open-drawer") sidebar.openDrawer();
    if (action === "filter-platform") {
      const platform = target.closest<HTMLElement>("[data-platform]")?.dataset.platform;
      if (platform && PLATFORM_META.some((item) => item.id === platform)) {
        dashboardPlatform = platform as ChatPlatform | "all";
        refreshDashboard();
      }
    }
    if (action === "filter-range") {
      const range = target.closest<HTMLElement>("[data-range]")?.dataset.range;
      if (range === "all" || range === "7" || range === "30" || range === "365") {
        dashboardRange = range;
        refreshDashboard();
      }
    }
    if (action === "open-recent") {
      const conversationId = target.closest<HTMLElement>("[data-conversation-id]")?.dataset.conversationId;
      if (conversationId) openConversation(conversationId);
    }
    if (action === "recall") {
      const input = document.getElementById("dashboard-recall-input") as HTMLInputElement | null;
      const query = input?.value.trim() ?? "";
      if (query) openIntentSearch(query);
    }
    if (action === "ask-model") {
      const query = active.searchQuery?.trim() ?? "";
      createDraftTab();
      const draft = getActiveTab();
      draft.inputDraft = query;
      const input = panelState.get(draft.id)?.element.querySelector<HTMLTextAreaElement>("[data-composer]");
      if (input) {
        input.value = query;
        composer.autoGrow(input);
        input.focus();
      }
    }
    if (action === "toggle-read-mode") {
      toggleReadMode();
    }
    if (action === "exit-read-mode") {
      localStorage.setItem(READ_MODE_KEY, "chat");
      applyReadModeClass();
      showToast("已切回对话模式", "info");
      window.setTimeout(() => chatArea.scrollToBottom(activeTabId), 80);
    }
    if (action === "toggle-read-toc") {
      const app = document.getElementById("app");
      const trigger = target.closest<HTMLElement>("[data-action='toggle-read-toc']");
      const open = app?.dataset.readToc !== "open";
      if (app) app.dataset.readToc = open ? "open" : "";
      trigger?.setAttribute("aria-expanded", String(open));
    }
    if (action === "mobile-new-chat") {
      sidebar.closeDrawer();
      createDraftTab();
      setMobileView("conversation");
    }
    if (action === "import-history") fileInput.click();
    if (action === "open-settings") openSettings();
    if (action === "open-conversation-settings") openConversationSettings();
    if (action === "reset-appearance") resetAppearance();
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
    if (action === "cancel-ocr") {
      const messageId = target.closest<HTMLElement>("[data-action='cancel-ocr']")?.dataset.messageId;
      if (messageId) void composer.cancelOcr(messageId);
    }
    if (action === "retry-ocr") {
      const messageId = target.closest<HTMLElement>("[data-action='retry-ocr']")?.dataset.messageId;
      if (messageId) void composer.retryOcr(messageId);
    }
    if (action === "retry-asr") composer.retryAsr();
    if (action === "organize-transcript") void composer.organizeTranscript();
    if (action === "toggle-thinking") composer.toggleThinking(active);
    if (action === "toggle-web") composer.toggleWeb(active);
    if (action === "delete-conversation") void deleteCurrentConversation(active.id);
    if (action === "send") {
      composer.sendOrQueue(active.id);
    }
    if (action === "stop") composer.stop();
    const memoryRef = target.closest<HTMLElement>("[data-memory-conversation]");
    if (memoryRef?.dataset.memoryConversation) {
      pushJumpPoint(active.conversationId);
      openConversation(memoryRef.dataset.memoryConversation);
      return;
    }
    const external = target.closest<HTMLElement>("[data-external-url]");
    if (external?.dataset.externalUrl) {
      event.preventDefault();
      void openExternalUrl(external.dataset.externalUrl).then((opened) => {
        if (!opened) showToast("这个链接不是网页地址，无法打开", "error");
      });
      return;
    }
    const searchWebHit = target.closest<HTMLElement>("[data-search-web-url]");
    if (searchWebHit?.dataset.searchWebUrl) {
      void openSearchWebPreview(active.id, searchWebHit.dataset.searchWebUrl);
      return;
    }
    const searchRef = target.closest<HTMLElement>("[data-search-conversation]");
    if (searchRef?.dataset.searchConversation) {
      pushJumpPoint(active.conversationId);
      openConversation(searchRef.dataset.searchConversation);
      const hitIndex = Number(searchRef.dataset.searchMessage);
      if (Number.isInteger(hitIndex) && hitIndex >= 0) {
        window.requestAnimationFrame(() => {
          const tab = getActiveTab();
          chatArea.revealMessage(tab.id, hitIndex);
        });
      }
      return;
    }
    const parentRef = target.closest<HTMLElement>("[data-open-parent]");
    if (parentRef?.dataset.openParent) {
      openConversation(parentRef.dataset.openParent);
      return;
    }
  });

  chatArea.bindActions(panelsEl);
  composer.bindPanelEvents(panelsEl);

  panelsEl.addEventListener("scroll", (event) => {
    const target = event.target as HTMLElement;
    if (target.matches(".conv-scroll")) {
      const tab = getActiveTab();
      tab.scrollTop = target.scrollTop;
      const panel = target.closest<HTMLElement>(".tab-panel");
      if (panel) syncScrollTopButton(panel);
    }
  }, true);

  window.addEventListener("resize", () => {
    insights.resize();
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

type MobileView = "chats" | "conversation" | "settings" | "insights";

function isMobileLayout(): boolean {
  return currentShell === "mobile";
}

/* 移动端首页：批量管理模式（选择模式），不依赖桌面端的 selection-bar。 */
let mobileSelectMode = false;
const mobileSelectedIds = new Set<string>();

/** 移动端列表分页：首屏 60 条，滚动触底追加 60 条。 */
const MOBILE_PAGE_SIZE = 60;
let mobileRenderLimit = MOBILE_PAGE_SIZE;
let mobileRendered = 0;
let mobileLastSource: UniversalConversation[] = [];

function resetMobilePaging(): void {
  mobileRenderLimit = MOBILE_PAGE_SIZE;
  mobileRendered = 0;
}

/**
 * 移动端对话条目的 HTML。批量管理时左侧显示极简小方框。
 * 单独抽出，供首屏渲染与触底追加复用（追加时不重建整个列表）。
 */
function mobileItemHtml(conversation: UniversalConversation): string {
  const sourceLabel = conversation.source === "api" ? "API" : "IMPORT";
  const selected = mobileSelectedIds.has(conversation.id);
  const stateClasses = [
    "mobile-home-item",
    mobileSelectMode ? "is-selecting" : "",
    selected ? "is-selected" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return `<button class="${stateClasses}" type="button" data-home-conversation="${escapeHtml(conversation.id)}">
    ${
      mobileSelectMode
        ? `<span class="mobile-home-check ${selected ? "is-checked" : ""}" aria-hidden="true">${selected ? icon("check") : ""}</span>`
        : ""
    }
    <strong>${escapeHtml(conversationTitle(conversation))}</strong>
    <div class="mobile-home-meta">
      <span class="history-source ${sourceLabel === "API" ? "is-api" : "is-import"}">${sourceLabel}</span>
      <span>${escapeHtml(platformLabel(conversation.platform))}</span>
      <span>${escapeHtml(formatDate(conversation.updatedAt))}</span>
      <span>${conversation.messages.length} 条</span>
    </div>
  </button>`;
}

function mobileLoadMoreHint(): string {
  return mobileRendered < mobileLastSource.length
    ? `<div class="mobile-home-load-more">上滑加载更多</div>`
    : "";
}

/** 只切换这一条对话的选中态，避免每次勾选都重建整张列表。 */
function updateMobileSelectionRow(row: HTMLElement, selected: boolean): void {
  row.classList.toggle("is-selected", selected);
  const check = row.querySelector<HTMLElement>(".mobile-home-check");
  if (!check) return;
  check.classList.toggle("is-checked", selected);
  check.innerHTML = selected ? icon("check") : "";
}

/** 触底追加下一页；只插入新节点。 */
function appendMobilePage(): void {
  const list = document.getElementById("mobile-home-list");
  if (!list || mobileRendered >= mobileLastSource.length) return;
  const next = mobileLastSource.slice(mobileRendered, mobileRendered + MOBILE_PAGE_SIZE);
  if (next.length === 0) return;
  list.querySelector(".mobile-home-load-more")?.remove();
  list.insertAdjacentHTML("beforeend", next.map(mobileItemHtml).join(""));
  mobileRendered += next.length;
  mobileRenderLimit = Math.max(mobileRenderLimit, mobileRendered);
  if (mobileRendered < mobileLastSource.length) {
    list.insertAdjacentHTML("beforeend", mobileLoadMoreHint());
  }
}

function mobileNearBottom(): boolean {
  const page = document.getElementById("mobile-home");
  if (!page) return false;
  // 不可滚动的容器不算触底，否则首屏就会把所有分页加载出来。
  if (page.scrollHeight <= page.clientHeight + 4) return false;
  return page.scrollHeight - page.scrollTop - page.clientHeight < 120;
}

/** 把移动端批量管理栏同步到当前状态。 */
function renderMobileBatchBar(): void {
  const bar = document.getElementById("mobile-batch-bar");
  if (bar) bar.hidden = !mobileSelectMode;
  const count = document.getElementById("mobile-batch-count");
  if (count) count.textContent = `已选 ${mobileSelectedIds.size} 项`;
  const deleteButton = document.getElementById("mobile-batch-delete") as HTMLButtonElement | null;
  if (deleteButton) deleteButton.disabled = mobileSelectedIds.size === 0;
  const allButton = document.getElementById("mobile-batch-select-all");
  if (allButton) {
    const ids = [...document.querySelectorAll<HTMLElement>("#mobile-home-list [data-home-conversation]")]
      .map((node) => node.dataset.homeConversation)
      .filter((id): id is string => Boolean(id));
    const allSelected = ids.length > 0 && ids.every((id) => mobileSelectedIds.has(id));
    allButton.textContent = allSelected ? "取消全选" : "全选";
  }
}

function setMobileSelectMode(on: boolean): void {
  mobileSelectMode = on;
  if (!on) mobileSelectedIds.clear();
  const button = document.getElementById("mobile-home-manage");
  if (button) {
    button.classList.toggle("is-on", on);
    button.setAttribute("aria-pressed", String(on));
  }
  renderMobileHome();
  renderMobileBatchBar();
}

/** 批量管理：把选中的移动端对话移入回收站。 */
async function deleteMobileSelection(): Promise<void> {
  const targets = conversations.filter((item) => mobileSelectedIds.has(item.id));
  if (targets.length === 0) return;
  if (!(await moveConversationsToTrash(targets))) return;
  setMobileSelectMode(false);
}

/**
 * 移动端视图：主区域常驻「对话」，历史列表是左边缘滑出的抽屉。
 * settings / insights 是覆盖全屏的二级页。
 */
function renderMobileHome(): void {
  const page = document.getElementById("mobile-home");
  if (!page) return;
  const pills = page.querySelector<HTMLElement>("[data-mhome-pills]");
  if (pills) pills.innerHTML = platformPillsHtml();
  const query = (document.getElementById("mobile-home-search") as HTMLInputElement | null)?.value.trim().toLowerCase() ?? "";
  const source = insights
    .filteredConversations()
    .filter((conversation) => {
      if (!query) return true;
      return `${conversation.title}\n${conversation.messages.map((message) => message.content).join("\n")}`
        .toLowerCase()
        .includes(query);
    })
    .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
  const list = page.querySelector<HTMLElement>("#mobile-home-list");
  if (!list) return;
  mobileLastSource = source;
  const shown = source.slice(0, mobileRenderLimit);
  mobileRendered = shown.length;
  list.innerHTML = shown.length
    ? shown.map(mobileItemHtml).join("") + mobileLoadMoreHint()
    : `<div class="mobile-home-empty">还没有对话。点上方「开启新对话」或从菜单导入历史。</div>`;
  renderMobileBatchBar();
}

function setMobileView(view: MobileView): void {
  const app = document.getElementById("app");
  if (!app) return;
  // 离开首页时退出批量管理，避免回到列表还残留选择状态。
  if (view !== "chats" && mobileSelectMode) setMobileSelectMode(false);
  app.dataset.mobileView = view;
  const home = document.getElementById("mobile-home");
  if (home) home.hidden = view !== "chats";
  // 二级页是各自独立的 `hidden` 开关，只靠 open/close 成对调用很容易漏：
  // 从首页列表点开对话走的是 setActiveTab → setMobileView("conversation")，
  // 统计页不会被关，手机上表现为「对话气泡浮在统计页上」。
  const insightsPage = document.getElementById("mobile-insights");
  if (insightsPage && view !== "insights") insightsPage.hidden = true;
  const settingsPage = document.getElementById("mobile-settings");
  if (settingsPage && view !== "settings") settingsPage.hidden = true;
  document.querySelectorAll<HTMLElement>("[data-mobile-tab]").forEach((button) => {
    const tabName = view === "settings" ? "settings" : view === "insights" ? "insights" : "chats";
    button.classList.toggle("is-active", button.dataset.mobileTab === tabName);
  });
  if (view === "conversation") sidebar.closeDrawer();
  updateMobileEmptyState();
  // 换页后可见区域变了，原生轻底要按新页面重算（rAF 后浮层才有真实 rect）。
  if (settings.appearance.wallpaper.mode === "native") {
    window.requestAnimationFrame(() => applyNativeSurfaceAlpha());
  }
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

let mobileChromeBound = false;

function initMobileShell(): void {
  // 只绑定一次：Web 端可能从桌面缩到移动断点，换壳时复用同一批监听。
  if (mobileChromeBound) return;
  mobileChromeBound = true;
  // Android WebView 的 env(safe-area-inset-top) 恒为 0（沉浸式后标题会被状态栏压住），用壳层桥补真实高度。
  const safeTop = statusBarHeightCss();
  if (safeTop > 0) document.documentElement.style.setProperty("--safe-top", `${safeTop}px`);
  // 壳层的 inset 回调可能在页面加载完成前触发，那次写入随文档替换丢失；
  // 启动时主动拉一次，避免冷启动底部导航压在导航栏/手势条上。
  const safeBottom = navigationBarHeightCss();
  if (safeBottom > 0) document.documentElement.style.setProperty("--safe-bottom", `${safeBottom}px`);
  // 键盘 / 状态栏 insets：壳层在每次 insets 变化时回调，换算成 CSS px 写进变量。
  window.__onAndroidInsets = (safeTopPx, keyboardPx) => {
    const dpr = window.devicePixelRatio || 1;
    const toCss = (px: number) => Math.round((px / dpr) * 100) / 100;
    if (safeTopPx > 0) document.documentElement.style.setProperty("--safe-top", `${toCss(safeTopPx)}px`);
    const keyboard = keyboardPx > 0 ? toCss(keyboardPx) : 0;
    document.getElementById("app")?.style.setProperty("--keyboard-inset", `${keyboard}px`);
    if (keyboard > 0) chatArea.scrollToBottom(activeTabId);
  };
  window.__handleAndroidBack = handleAndroidBack;
  if (isMobileLayout()) {
    if (activeTabId === DASHBOARD_TAB) openMobileInsights();
    else setMobileView("chats");
    renderMobileHome();
    applyReadModeClass();
    updateMobileEmptyState();
  }
  const insightsPage = document.getElementById("mobile-insights");
  if (insightsPage && isMobileLayout()) insights.mountMobile(insightsPage);
  document.querySelectorAll<HTMLElement>("[data-mobile-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      const view = button.dataset.mobileTab;
      if (view === "settings") {
        sidebar.closeDrawer();
        closeMobileInsights();
        openMobileSettings();
        return;
      }
      if (view === "insights") {
        // 洞察入口已撤，保留分支只为兼容旧版页面结构。
        return;
      }
      // 「对话」：回到列表首页。
      closeMobileSettings();
      closeMobileInsights();
      setMobileView("chats");
      renderMobileHome();
    });
  });
  // 历史抽屉的开关、滑动手势与长按菜单由 components/sidebar.ts 自行绑定。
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
  // ── 对话模式 ↔ 阅读模式：入口在对话页顶栏，由 data-action 委托处理 ──
  // ── 长按 AI 回复：在气泡旁展开消息操作栏 ──
  bindMessageLongPress();
  // 设置页返回按钮
  document.getElementById("mobile-settings-back")?.addEventListener("click", () => {
    closeMobileSettings();
    setMobileView("chats");
  });
  // 洞察与统计二级页
  document.getElementById("mobile-scan-fab")?.addEventListener("click", () => void startMobileScanSync());
  document.getElementById("mobile-insights")?.addEventListener("click", (event) => {
    const rangePill = (event.target as HTMLElement).closest<HTMLElement>("[data-range]");
    const range = rangePill?.dataset.range;
    if (range === "all" || range === "7" || range === "30" || range === "365") {
      dashboardRange = range;
      refreshMobileInsights();
      return;
    }
    const pill = (event.target as HTMLElement).closest<HTMLElement>("[data-platform]");
    const platform = pill?.dataset.platform;
    if (!platform || !PLATFORM_META.some((item) => item.id === platform)) return;
    dashboardPlatform = platform as ChatPlatform | "all";
    refreshMobileInsights();
  });
  // M1 对话首页
  const homeSearch = document.getElementById("mobile-home-search") as HTMLInputElement | null;
  homeSearch?.addEventListener("input", () => {
    resetMobilePaging();
    renderMobileHome();
  });
  document.getElementById("mobile-home-new")?.addEventListener("click", () => {
    createDraftTab();
    setMobileView("conversation");
  });
  document.getElementById("mobile-home-menu")?.addEventListener("click", () => sidebar.openDrawer());
  document.getElementById("mobile-drawer-scan")?.addEventListener("click", () => {
    sidebar.closeDrawer();
    void startMobileScanSync();
  });
  document.getElementById("mobile-drawer-import")?.addEventListener("click", () => {
    sidebar.closeDrawer();
    fileInput.click();
  });
  // 管理对话：从抽屉进入首页批量管理模式（移动端不再依赖被隐藏的 selection-bar）
  document.getElementById("mobile-drawer-select")?.addEventListener("click", () => {
    sidebar.closeDrawer();
    setMobileSelectMode(true);
  });
  document.getElementById("mobile-home-manage")?.addEventListener("click", () => {
    setMobileSelectMode(!mobileSelectMode);
  });
  document.getElementById("mobile-batch-select-all")?.addEventListener("click", () => {
    const ids = [...document.querySelectorAll<HTMLElement>("#mobile-home-list [data-home-conversation]")]
      .map((node) => node.dataset.homeConversation)
      .filter((id): id is string => Boolean(id));
    if (ids.length === 0) return;
    if (ids.every((id) => mobileSelectedIds.has(id))) mobileSelectedIds.clear();
    else for (const id of ids) mobileSelectedIds.add(id);
    renderMobileHome();
  });
  document.getElementById("mobile-batch-delete")?.addEventListener("click", () => void deleteMobileSelection());
  document.getElementById("mobile-cleanup-attachments")?.addEventListener("click", () => {
    void cleanupUnreferencedAttachments();
  });
  document.getElementById("mobile-home-list")?.addEventListener("click", (event) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-home-conversation]");
    if (!row?.dataset.homeConversation) return;
    if (mobileSelectMode) {
      const id = row.dataset.homeConversation;
      if (mobileSelectedIds.has(id)) mobileSelectedIds.delete(id);
      else mobileSelectedIds.add(id);
      // 只切换这一条的选中态，不重建整个列表。
      updateMobileSelectionRow(row, mobileSelectedIds.has(id));
      renderMobileBatchBar();
      return;
    }
    openConversation(row.dataset.homeConversation);
  });
  let mobileLoadScheduled = false;
  document.getElementById("mobile-home")?.addEventListener(
    "scroll",
    () => {
      if (mobileLoadScheduled) return;
      mobileLoadScheduled = true;
      window.requestAnimationFrame(() => {
        mobileLoadScheduled = false;
        if (mobileNearBottom()) appendMobilePage();
      });
    },
    { passive: true },
  );
  document.getElementById("mobile-home")?.addEventListener("click", (event) => {
    const pill = (event.target as HTMLElement).closest<HTMLElement>("[data-platform]");
    const platform = pill?.dataset.platform;
    if (!platform || !PLATFORM_META.some((item) => item.id === platform)) return;
    dashboardPlatform = platform as ChatPlatform | "all";
    resetMobilePaging();
    renderMobileHome();
    refreshDashboard();
  });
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
  // M5 设置卡组：存储路径 / 回收站 / 洞察 / 批量导出 / 本地授权
  document.getElementById("mobile-copy-storage")?.addEventListener("click", () => {
    const path = document.getElementById("mobile-storage-path")?.textContent?.trim() ?? "";
    if (!path) return;
    void navigator.clipboard.writeText(path).then(
      () => showToast("存储路径已复制"),
      () => showToast("复制失败", "error"),
    );
  });
  document.getElementById("mobile-open-trash")?.addEventListener("click", () => void openTrash());
  document.getElementById("mobile-export-json")?.addEventListener("click", () => void exportAllMemories("json"));
  document.getElementById("mobile-export-markdown")?.addEventListener("click", () => void exportAllMemories("markdown"));
  document.getElementById("mobile-license-activate")?.addEventListener("click", () => {
    void (async () => {
      const input = document.getElementById("mobile-license-input") as HTMLInputElement | null;
      const errorEl = document.getElementById("mobile-license-error");
      const code = input?.value.trim() ?? "";
      if (!code) {
        if (errorEl) errorEl.textContent = "请先输入激活码";
        return;
      }
      if (errorEl) errorEl.textContent = "正在激活…";
      try {
        const result = await activateLicense(code);
        if (!result.ok) {
          if (errorEl) errorEl.textContent = activationFailureText(result.error);
          return;
        }
        if (input) input.value = "";
        await refreshMobileLicense();
        showToast("激活成功");
      } catch (error) {
        if (errorEl) errorEl.textContent = describeActivateError(error);
      }
    })();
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
  const temperatureEl = document.getElementById("mobile-provider-temperature") as HTMLInputElement | null;
  const topPEl = document.getElementById("mobile-provider-top-p") as HTMLInputElement | null;
  const maxTokensEl = document.getElementById("mobile-provider-max-tokens") as HTMLInputElement | null;
  const contextTokensEl = document.getElementById("mobile-provider-context-tokens") as HTMLInputElement | null;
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
  const fillParameters = (parameters: ModelParameters) => {
    if (temperatureEl) temperatureEl.value = String(parameters.temperature);
    if (topPEl) topPEl.value = String(parameters.topP);
    if (maxTokensEl) maxTokensEl.value = String(parameters.maxTokens);
    if (contextTokensEl) contextTokensEl.value = String(parameters.contextTokens);
  };
  const readParameters = (): ModelParameters =>
    normalizeModelParameters({
      temperature: temperatureEl?.value,
      topP: topPEl?.value,
      maxTokens: maxTokensEl?.value,
      contextTokens: contextTokensEl?.value,
    });
  presetEl.addEventListener("change", () => fillDefaults(presetEl.value as ProviderPreset));
  modal.querySelector("[data-mobile-model-params-reset]")?.addEventListener("click", () => {
    fillParameters(DEFAULT_MODEL_PARAMETERS);
  });

  const renderList = () => {
    listEl.innerHTML = "";
    const enabledCount = settings.providers.filter((item) => item.enabled).length;
    const countEl = document.getElementById("mobile-provider-count");
    if (countEl) countEl.textContent = `${enabledCount} 已启用`;
    if (settings.providers.length === 0) {
      listEl.innerHTML = `<p class="mobile-provider-empty">还没有配置模型，选择预设即可开始。</p>
        <div class="mobile-provider-quick">
          <button type="button" data-mobile-provider-preset="deepseek">DeepSeek</button>
          <button type="button" data-mobile-provider-preset="kimi">Kimi</button>
          <button type="button" data-mobile-provider-preset="custom">OpenAI 兼容</button>
        </div>`;
      listEl.querySelectorAll<HTMLElement>("[data-mobile-provider-preset]").forEach((button) => {
        button.addEventListener("click", () => {
          openAdd((button.dataset.mobileProviderPreset ?? "deepseek") as ProviderPreset);
        });
      });
      return;
    }
    const activeId = activeProvider()?.id;
    for (const p of settings.providers) {
      const item = document.createElement("div");
      item.className = "mobile-provider-item";
      item.innerHTML = `
        <span class="provider-status-dot is-${p.status}" title="${escapeHtml(providerStatusText(p.status))}"></span>
        <div class="mobile-provider-item-info">
          <div class="mobile-provider-item-name"><span class="mobile-provider-item-alias">${escapeHtml(p.alias || providerLabel(p))}</span>${p.id === activeId ? '<span class="mobile-provider-active">当前</span>' : ""}</div>
          <div class="mobile-provider-item-model">${escapeHtml(presetInfo(p.preset).label)} · ${escapeHtml(p.model)}${p.enabled ? "" : " · 已停用"}</div>
          <div class="mobile-provider-item-params">温度 ${p.temperature} · Top P ${p.topP} · 输出 ${p.maxTokens || "默认"} · 上下文 ${p.contextTokens || "默认"}</div>
          <div class="mobile-provider-item-actions">
            <button class="mobile-provider-action" type="button" data-mobile-provider-test="${escapeHtml(p.id)}">测试连接</button>
            <button class="mobile-provider-action" type="button" data-mobile-provider-edit="${escapeHtml(p.id)}">编辑</button>
            <button class="mobile-provider-action is-danger" type="button" data-mobile-provider-delete="${escapeHtml(p.id)}">删除</button>
          </div>
        </div>
        <div class="mobile-provider-toggle ${p.enabled ? "is-on" : ""}" data-id="${escapeHtml(p.id)}" role="switch" aria-checked="${p.enabled}" aria-label="启用 ${escapeHtml(p.alias || providerLabel(p))}"></div>
      `;
      const updateStatus = (status: ProviderStatus) => {
        settings.providers = settings.providers.map((entry) =>
          entry.id === p.id ? { ...entry, status, lastTestedAt: Date.now() } : entry,
        );
        saveSettings();
        renderList();
        renderProviderList();
        refreshAllConversationPanels();
      };
      item.querySelector(".mobile-provider-toggle")?.addEventListener("click", () => {
        const wasActive = settings.activeProviderId === p.id;
        p.enabled = !p.enabled;
        if (p.enabled && !settings.activeProviderId) settings.activeProviderId = p.id;
        saveSettings();
        if (wasActive && !p.enabled) {
          const next = settings.providers.find((entry) => entry.enabled)?.id;
          settings.activeProviderId = next ?? null;
          // 停用当前模型时同步切到下一个可用模型，清掉思考/图片等旧能力状态。
          if (next) switchProvider(next, false);
          else {
            for (const tab of tabs) tab.thinking = false;
            saveSettings();
            renderProviderList();
            refreshAllConversationPanels();
          }
        }
        renderList();
      });
      item.addEventListener("click", (event) => {
        if ((event.target as HTMLElement).closest("button, .mobile-provider-toggle")) return;
        if (p.id === activeProvider()?.id) return;
        switchProvider(p.id);
        renderList();
      });
      item.querySelector<HTMLButtonElement>("[data-mobile-provider-test]")?.addEventListener("click", (event) => {
        const button = event.currentTarget as HTMLButtonElement;
        button.disabled = true;
        button.textContent = "测试中…";
        void (async () => {
          try {
            await testConnection({ baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model });
            updateStatus("ok");
            showToast("连接成功 · API 可用");
          } catch (error) {
            updateStatus("error");
            showToast(apiErrorText(error), "error");
          }
        })();
      });
      item.querySelector("[data-mobile-provider-edit]")?.addEventListener("click", () => {
        editingId = p.id;
        if (titleEl) titleEl.textContent = "编辑模型";
        if (aliasEl) aliasEl.value = p.alias;
        presetEl.value = p.preset;
        keyEl.value = p.apiKey;
        baseEl.value = p.baseUrl;
        modelEl.value = p.model;
        fillParameters(normalizeModelParameters(p));
        if (statusEl) statusEl.textContent = "";
        setModalOpen(true);
      });
      item.querySelector("[data-mobile-provider-delete]")?.addEventListener("click", () => {
        void (async () => {
          await deleteProvider(p.id);
          refreshMobileProviderList?.();
        })();
      });
      listEl.appendChild(item);
    }
  };

  const openAdd = (preset: ProviderPreset = "deepseek") => {
    editingId = null;
    if (titleEl) titleEl.textContent = "添加模型";
    if (aliasEl) aliasEl.value = "";
    presetEl.value = preset;
    keyEl.value = "";
    fillDefaults(preset);
    fillParameters(DEFAULT_MODEL_PARAMETERS);
    if (statusEl) statusEl.textContent = "";
    setModalOpen(true);
  };

  addBtn.addEventListener("click", () => openAdd());
  cancelBtn?.addEventListener("click", () => setModalOpen(false));
  modal.addEventListener("click", (e) => { if (e.target === modal) setModalOpen(false); });

  saveBtn.addEventListener("click", () => {
    const preset = (presetEl.value || "deepseek") as ProviderPreset;
    const apiKey = keyEl.value.trim();
    const baseUrl = (baseEl.value.trim() || PROVIDER_PRESETS[preset].baseUrl).replace(/\/+$/, "");
    const model = modelEl.value.trim() || PROVIDER_PRESETS[preset].model;
    const alias = aliasEl?.value.trim() || PROVIDER_PRESETS[preset].label;
    const parameters = readParameters();
    if (!apiKey) { if (statusEl) { statusEl.textContent = "请填 API Key"; statusEl.className = "mobile-provider-status is-error"; } return; }

    let targetId: string;
    if (editingId) {
      targetId = editingId;
      settings.providers = settings.providers.map((item) =>
        item.id === editingId ? { ...item, preset, alias, apiKey, baseUrl, model, ...parameters, status: "unknown" } : item
      );
    } else {
      const provider: ProviderConfig = {
        id: uid("provider"), preset, alias, baseUrl, apiKey, model, ...parameters,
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
  insights.resize();
}

/* ────────────────────────────────────────────────────────────── */
/* 移动端：历史抽屉 / 双模式阅读 / 洞察二级页 / 长按消息菜单      */
/* ────────────────────────────────────────────────────────────── */

const READ_MODE_KEY = "memory-terminal.mobile.read-mode";

/** 主题切换后统一重画所有图表：桌面洞察面板 + 手机洞察与统计。 */
function refreshAllCharts(): void {
  insights.refresh();
}

function refreshMobileInsights(): void {
  const page = document.getElementById("mobile-insights");
  const pills = page?.querySelector<HTMLElement>("[data-mplatform-pills]");
  if (pills) pills.innerHTML = platformPillsHtml();
  const rangePills = page?.querySelector<HTMLElement>("[data-mrange-pills]");
  if (rangePills) rangePills.innerHTML = rangePillsHtml();
  if (page) syncFilterPills(page);
  insights.refresh();
}

function openMobileInsights(): void {
  closeMobileSettings();
  sidebar.closeDrawer();
  const page = document.getElementById("mobile-insights");
  if (!page) return;
  insights.mountMobile(page);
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

/** 阅读模式（小说流）与对话模式（DeepSeek 气泡）由 `#app[data-read-mode]` 切换。 */
function applyReadModeClass(): void {
  const app = document.getElementById("app");
  if (!app) return;
  const read = localStorage.getItem(READ_MODE_KEY) === "read";
  app.dataset.readMode = read ? "read" : "chat";
  const chatIcon = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;
  const bookIcon = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>`;
  document.querySelectorAll<HTMLElement>('[data-action="toggle-read-mode"]').forEach((button) => {
    button.innerHTML = read ? chatIcon : bookIcon;
    button.setAttribute("aria-pressed", String(read));
    button.setAttribute("aria-label", read ? "切回对话模式" : "切换阅读模式");
    button.title = read ? "切回对话模式" : "切换阅读模式";
  });
}

function toggleReadMode(): void {
  const read = localStorage.getItem(READ_MODE_KEY) === "read";
  localStorage.setItem(READ_MODE_KEY, read ? "chat" : "read");
  applyReadModeClass();
  showToast(read ? "已切回对话模式" : "已进入阅读模式", "info");
  window.setTimeout(() => chatArea.scrollToBottom(activeTabId), 80);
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
  const title = conversationTitle(conversation);
  if (
    !(await confirmAction({
      title: "移到回收站",
      message: `确定将对话《${title}》移到回收站？3 天内可恢复。`,
      confirmLabel: "移到回收站",
      danger: true,
    }))
  ) {
    return;
  }
  const tab = tabs.find((item) => item.conversationId === conversationId);
  if (tab) {
    await deleteCurrentConversation(tab.id);
    return;
  }
  try {
    await softDeleteConversation(conversation.id);
  } catch (error) {
    showSaveFailure(error);
    return;
  }
  await reloadConversations(false);
  sidebar.renderList();
  refreshDashboard();
  void updateTrashCount();
  refreshMobileTrashCount();
  showUndoToast(`对话《${title}》已移至回收站`, () => {
    void (async () => {
      try {
        if (!(await restoreConversation(conversation.id))) {
          showToast("该对话已被彻底删除，无法恢复", "error");
          return;
        }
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
 * 把一批对话移入回收站（不物理删除，可在回收站恢复）。
 * 桌面端选择模式与移动端批量管理共用这一份逻辑。
 * 返回 false 表示用户取消或写盘失败。
 */
async function moveConversationsToTrash(targets: UniversalConversation[]): Promise<boolean> {
  if (targets.length === 0) return false;
  const bytes = targets.reduce((sum, item) => sum + conversationAttachmentBytes(item), 0);
  const imageHint = bytes > 0 ? `其中约 ${formatBytes(bytes)} 图片会在彻底删除时释放。` : "";
  if (
    !(await confirmAction({
      title: "移入回收站",
      message: `确定将选中的 ${targets.length} 条对话移入回收站吗？3 天内可恢复。${imageHint}`,
      confirmLabel: "移入回收站",
      danger: true,
    }))
  ) {
    return false;
  }
  try {
    for (const item of targets) await softDeleteConversation(item.id);
  } catch (error) {
    showSaveFailure(error);
    return false;
  }
  const removedIds = new Set(targets.map((item) => item.id));
  for (const tab of tabs) {
    if (tab.conversationId && removedIds.has(tab.conversationId)) {
      panelState.get(tab.id)?.element.remove();
      panelState.delete(tab.id);
    }
  }
  tabs = tabs.filter((tab) => !(tab.conversationId && removedIds.has(tab.conversationId)));
  if (!tabs.some((tab) => tab.id === activeTabId)) {
    const remaining = tabs.find((tab) => tab.kind === "conversation");
    if (remaining) setActiveTab(remaining.id);
    else openView("dashboard");
  }
  renderTabs();
  await reloadConversations();
  renderMobileHome();
  void updateTrashCount();
  refreshMobileTrashCount();
  showUndoToast(`已将 ${targets.length} 条对话移入回收站`, () => {
    void (async () => {
      let restored = 0;
      for (const item of targets) {
        try {
          if (await restoreConversation(item.id)) restored += 1;
        } catch {
          // 单条恢复失败不影响其余对话。
        }
      }
      await reloadConversations();
      renderMobileHome();
      showToast(
        restored === targets.length
          ? `已恢复 ${restored} 条对话`
          : `已恢复 ${restored} 条对话，其余已被彻底删除`,
        restored === targets.length ? "success" : "info",
      );
    })();
  });
  return true;
}

/** 桌面端选择模式：把勾选的对话批量移入回收站。 */
async function moveSelectedToTrash(): Promise<void> {
  const ids = sidebar.selectedIds();
  const targets = conversations.filter((item) => ids.has(item.id));
  if (targets.length === 0) return;
  if (!(await moveConversationsToTrash(targets))) return;
  sidebar.setSelectionMode(false);
}

/** 长按 AI 回复 500ms：直接在气泡旁展开操作栏（复制 / 重新生成 / 分支 / 删除）。 */
function bindMessageLongPress(): void {
  let timer = 0;
  let originX = 0;
  let originY = 0;
  /** 长按刚展开后手指抬起产生的 click 不应立刻把操作栏收起。 */
  let suppressCloseUntil = 0;

  const closeAll = (except?: HTMLElement): void => {
    document.querySelectorAll<HTMLElement>(".message.is-actions-open").forEach((message) => {
      if (message !== except) message.classList.remove("is-actions-open");
    });
  };
  const cancel = () => {
    if (timer) window.clearTimeout(timer);
    timer = 0;
  };
  document.addEventListener(
    "touchstart",
    (event) => {
      if (!isMobileLayout()) return;
      // 多选状态下列表点击一律用于勾选，不再弹单条操作栏。
      if ((event.target as HTMLElement).closest(".messages.is-selecting")) return;
      const bubble = (event.target as HTMLElement).closest<HTMLElement>("[data-longpress-message]");
      if (!bubble || !bubble.classList.contains("is-assistant")) return;
      const touch = event.touches[0];
      if (!touch) return;
      originX = touch.clientX;
      originY = touch.clientY;
      cancel();
      timer = window.setTimeout(() => {
        timer = 0;
        // 同一时间只展开一条消息的操作栏。
        closeAll(bubble);
        bubble.classList.toggle("is-actions-open");
        suppressCloseUntil = Date.now() + 500;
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
  // 点空白处收起：点在操作栏上的点击留给 chatArea 的分发。
  document.addEventListener("click", (event) => {
    if (Date.now() < suppressCloseUntil) return;
    if ((event.target as HTMLElement).closest(".message-actions")) return;
    closeAll();
  });
}

function openMobileSettings(): void {
  const el = document.getElementById("mobile-settings");
  if (el) {
    // 用 hidden 属性控制显隐：CSS 里只写 `.mobile-settings:not([hidden]){display:block}`，
    // 避免和全局 `[hidden]{display:none!important}` 互相打架导致「点了设置不弹面板」。
    el.hidden = false;
    el.classList.add("is-open");
    // 上次关闭时可能停在中段，重新打开从顶部开始，标题和分组条才可见。
    el.scrollTop = 0;
  }
  // 恢复备份 / 桌面端改动后，手机设置页里的模型列表可能是旧的，打开时重画一次。
  refreshMobileProviderList?.();
  renderCapabilitySettings();
  renderMemoryEntries();
  sidebar.closeDrawer();
  setMobileView("settings");
  const status = document.getElementById("mobile-sync-status");
  if (status) {
    status.textContent = "未同步";
    status.classList.remove("is-synced");
  }
  void refreshMobileBackupTime();
  void refreshMobileLicense();
  void refreshMobileStorageInfo();
  void refreshMobileTrashCount();
  void refreshMobileAttachmentStats();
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
 * 移动端主区域空状态：没有已保存对话、也没有正在编辑的草稿时给引导。
 * 有草稿时必须让开，否则会盖住输入框，表现为「不导入数据就没法聊天」。
 */
function updateMobileEmptyState(): void {
  document.querySelectorAll(`#${MOBILE_EMPTY_ID}`).forEach((node) => node.remove());
  const app = document.getElementById("app");
  if (!app) return;
  const hasDraft = tabs.some((tab) => tab.kind === "conversation" && tab.draft);
  if (!shouldShowMobileEmptyState({
    isMobile: isMobileLayout(),
    view: app.dataset.mobileView ?? "conversation",
    conversationCount: conversations.length,
    hasDraft,
  })) return;

  const state = document.createElement("div");
  state.id = MOBILE_EMPTY_ID;
  state.className = "mobile-empty-state";
  const providerReady = Boolean(activeProvider()?.apiKey.trim());
  state.innerHTML = `
    <div class="empty-icon"><svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></div>
    <div class="empty-title">开始你的第一条对话</div>
    <div class="empty-desc">${providerReady ? "直接新建对话就能用；也可以从电脑端扫码同步，把历史一起带过来。" : "先配置一个模型提供商，就能直接开始聊天；也可以从电脑端扫码同步历史。"}</div>
    <div class="empty-actions">
      ${providerReady
        ? '<button class="button primary empty-action" type="button" data-empty-action="new-chat">新建对话</button>'
        : '<button class="button primary empty-action" type="button" data-empty-action="settings">配置模型</button>'}
      <button class="button empty-action" type="button" data-empty-action="scan-sync">扫码同步电脑端</button>
      ${providerReady
        ? ""
        : '<button class="button empty-action" type="button" data-empty-action="new-chat">仍然新建对话</button>'}
    </div>
  `;
  state.querySelectorAll<HTMLElement>('[data-empty-action="new-chat"]').forEach((button) => {
    button.addEventListener("click", () => {
      createDraftTab();
      setMobileView("conversation");
    });
  });
  state.querySelector<HTMLElement>('[data-empty-action="settings"]')?.addEventListener("click", () => {
    openMobileSettings();
  });
  state.querySelector<HTMLElement>('[data-empty-action="scan-sync"]')?.addEventListener("click", () => {
    void startMobileScanSync();
  });
  app.appendChild(state);
}

async function startMobileScanSync(): Promise<void> {
  const buttons = ["mobile-scan-btn", "mobile-scan-fab", "mobile-drawer-scan"]
    .map((id) => document.getElementById(id) as HTMLButtonElement | null)
    .filter((button): button is HTMLButtonElement => Boolean(button));
  buttons.forEach((button) => { button.disabled = true; });
  showToast("正在打开扫码…", "info");
  try {
    const result = await runScanSync();
    if (!result) {
      showToast("已取消扫码", "info");
      return;
    }
    const status = document.getElementById("mobile-sync-status");
    if (status) {
      status.textContent = "已同步";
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
    buttons.forEach((button) => { button.disabled = false; });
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
  if (sidebar.isOpen()) {
    sidebar.closeDrawer();
    return true;
  }
  if (document.getElementById("app")?.dataset.readToc === "open") {
    document.getElementById("app")!.dataset.readToc = "";
    return true;
  }
  if (document.getElementById("app")?.dataset.mobileView === "conversation") {
    setMobileView("chats");
    renderMobileHome();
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
    if (!sidebar.isOpen()) {
      sidebar.openDrawer();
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
  const skeleton = document.getElementById("boot-skeleton");
  try {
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
    try {
      await bootStep("读取设置", async () => {
        const nativeSettings = await loadNativeSettings().catch(() => null);
        if (nativeSettings) settings = normalizeSettings(nativeSettings);
      });
      await bootStep("读取密钥仓", async () => {
        if (isTauriRuntime()) return;
        const vault = await loadEncryptedApiKeyVault();
        settings = mergeApiKeysFromVault(settings, vault);
      });
      await bootStep("绑定界面", () => {
        applyResponsiveSidebar();        // 壁纸层让 #app 成为 z-index:1 的层叠上下文；抽屉遮罩若留在根层会盖住侧栏。
        // 把遮罩移进 #app，让遮罩(510)与侧栏(520)共享同一上下文。
        const drawerBackdrop = document.getElementById("drawer-backdrop");
        if (drawerBackdrop && drawerBackdrop.parentElement !== app) app.appendChild(drawerBackdrop);
        // 1024 是 compact 断点（桌面壳内部密度），与换壳断点无关。
        window.matchMedia("(max-width: 1024px)").addEventListener("change", applyResponsiveSidebar);
        // 非 Tauri 才监听断点；Tauri 恒 desktop，窄窗只走 compact。
        watchShell(switchShell);
        bindEvents();
        applyTheme();
        applyVisualAttributes();
        updateModelBadge();
        updateProviderSelects();
        if (!isTauriRuntime() && !isEncryptedVaultAvailable()) {
          showToast("当前浏览器不支持加密存储：API Key 只在本次打开期间有效，刷新后需重新填写。", "info");
        }
      });
      await bootStep("读取提示词模板", async () => {
        templates = await listPromptTemplates().catch(() => []);
      });
      await bootStep("应用壁纸", async () => {
        await applyWallpaperSettings();
        await refreshWallpaperLibrary();
        syncWallpaperQueue();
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
        const interrupted = await markInterruptedStreams().catch(() => 0);
        await reloadConversations(false);
        if (interrupted > 0) {
          showToast(`上次有 ${interrupted} 条回答生成到一半，已保留写出的部分`, "info");
        }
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
        sidebar.renderList();
        // 启动落在洞察页；不预建对话草稿，用户从侧栏「对话」进入时才建。
        openView("dashboard");
        updateTabTitles();
        renderTabs();
        initMobileShell();
      });
    }
  } catch (error) {
    // 激活校验 / 渲染本身抛错：错误态可见，骨架也不能留在屏幕上。
    console.error("[boot] 启动失败：", error);
  } finally {
    // 骨架默认可见，数据就绪或失败后都移除；它的 z-index(2000) 低于激活遮罩(3000)，
    // 因此未激活时不会盖住 license-gate。
    skeleton?.classList.add("hidden");
  }
}

// 全局捕获未处理的 Promise 错误，输出详细信息便于排查
window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  console.error("[unhandledrejection]", reason?.message ?? reason?.toString?.() ?? reason, reason?.stack ?? "");
});

void setupWindowChrome();
void boot().catch((error) => console.error("[boot] 启动失败：", error));
