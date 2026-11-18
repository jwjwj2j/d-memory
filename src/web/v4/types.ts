import type { ChatPlatform } from "../../types";

export type UniversalRole = "user" | "assistant" | "system";

export interface MemoryReference {
  conversationId: string;
  title: string;
  snippet: string;
  score: number;
}

export type InheritMode = "recent10" | "all";

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface UsageDay {
  date: string;
  promptTokens: number;
  completionTokens: number;
  requests: number;
  models: Record<string, number>;
}

export interface UsageStats {
  promptTokens: number;
  completionTokens: number;
  requests: number;
  daily: Record<string, UsageDay>;
  models: Record<string, number>;
  updatedAt: number;
}

export interface UniversalAttachment {
  name: string;
  /** 字节数；官方导出缺省时为空。 */
  size?: number;
  /** 已写入附件库的键；有值时阅读界面直接懒加载原图。 */
  key?: string;
}

export interface UniversalMessage {
  id: string;
  role: UniversalRole;
  content: string;
  createdAt: number;
  thinking?: string;
  /** 官方导出里的附件元数据；二进制原文件不会随导出包导入。 */
  attachments?: UniversalAttachment[];
  /** 这条消息是否由 V4 的 API 对话生成。 */
  source?: "import" | "api";
  model?: string;
  /** 生成这条回答时使用的提供商别名，用于历史溯源。 */
  providerName?: string;
  /** 助手回答时挂载的本地历史记忆；用于结果溯源。 */
  memoryRefs?: MemoryReference[];
  usage?: TokenUsage;
  /** 分支对话里，这条消息被复制到哪个分支（fork 的批次 id）。 */
  forkId?: string;
  /** 分支对话里，这条消息复制自父对话的哪条消息。 */
  forkFromMessageId?: string;
  /**
   * 同一条提问的多条回答（重新生成产生的候选）。存在 2 条以上时，
   * 气泡底部显示 `< 1/2 >` 切换器；content 始终保存当前展示的那一版。
   */
  alternatives?: MessageAlternative[];
  /** 当前展示 alternatives 里的第几个（0 基）。 */
  activeVariant?: number;
}

export interface MessageAlternative {
  id: string;
  content: string;
  createdAt: number;
  model?: string;
}

/**
 * V4 的唯一对话模型。API 生成与历史 JSON 导入都收敛到这里，
 * 存储和 UI 不再区分来源格式。
 */
export interface UniversalConversation {
  id: string;
  title: string;
  platform: ChatPlatform;
  source: "import" | "api";
  model?: string;
  messages: UniversalMessage[];
  createdAt: number;
  updatedAt: number;
  category?: string;
  starred?: boolean;
  /** 导入来源文件名，便于用户理解数据从哪里来。 */
  importedFrom?: string;
  /** 是否置顶到“置顶”分组。 */
  pinned?: boolean;
  /** 发送新问题时携带的历史范围。 */
  inheritMode?: InheritMode;
  /** 分支对话指向的父对话 id；用于“已派生分支 / 跳回父对话”。 */
  parentSessionId?: string;
  /** 软删除标记：true 时进入回收站，不在主列表显示。 */
  isDeleted?: boolean;
  /** 软删除时间戳（ms）；超过 3 天启动时自动物理清理。 */
  deletedAt?: number;
}

export interface PromptTemplate {
  id: string;
  title: string;
  content: string;
  createdAt: number;
  sourceConversationId?: string;
}

export interface ApiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export type ProviderPreset = "deepseek" | "kimi" | "custom";
export type ProviderStatus = "unknown" | "ok" | "error";

/** 本地保存的一套模型连接。API Key 不进入对话内容，只在本机配置中。 */
export interface ProviderConfig extends ApiConfig {
  id: string;
  preset: ProviderPreset;
  /** 用户可读别名，例如”我的主力机”。 */
  alias: string;
  status: ProviderStatus;
  lastTestedAt?: number;
  /** 是否启用（仅启用的模型在聊天下拉中显示）。 */
  enabled: boolean;
}

export type ThemeMode = "dark" | "light" | "system";

export type WallpaperMode = "off" | "soft" | "native";
export type WallpaperSource = "builtin" | "upload";
export type BuiltinWallpaperId = "paper" | "grid" | "grain";

/** 壁纸只存设置，不存图片本身；图片在独立 IndexedDB。 */
export interface WallpaperSettings {
  mode: WallpaperMode;
  source: WallpaperSource;
  builtinId?: BuiltinWallpaperId;
  imageId?: string;
  /** 轻透遮罩浓度，0–60（百分比）；原生模式忽略。 */
  veil: number;
}

export type VisualSystem = "index" | "legacy";
export type AccentTone = "verdigris" | "rust" | "indigo" | "ochre";
export type PaperTexture = "grain" | "plain";
export type DensityMode = "comfortable" | "compact";
export type CornerStyle = "sharp" | "soft";
export type MotionMode = "full" | "reduced";

export interface AppearanceSettings {
  wallpaper: WallpaperSettings;
  accent: AccentTone;
  paper: PaperTexture;
  density: DensityMode;
  corners: CornerStyle;
  motion: MotionMode;
}

export interface AppSettings {
  providers: ProviderConfig[];
  activeProviderId: string | null;
  theme: ThemeMode;
  /** 视觉体系：INDEX 为默认，legacy 保留一个版本可回退。 */
  visual: VisualSystem;
  appearance: AppearanceSettings;
}

export interface TabState {
  id: string;
  kind: "dashboard" | "conversation" | "search" | "settings";
  title: string;
  conversationId?: string;
  /** 新对话但尚未发送消息时使用。 */
  draft?: boolean;
  /** 每标签独立草稿，切换标签不丢失。 */
  inputDraft?: string;
  /** KeepAlive 滚动位置。 */
  scrollTop?: number;
  /** 是否挂载本地历史记忆，默认开启。 */
  memoryMounted?: boolean;
  /** 意图搜索标签的查询词。 */
  searchQuery?: string;
  /** 已生成摘要对应的查询词；用于命中缓存、避免切回标签重复付费。 */
  searchCachedQuery?: string;
  /** 已生成摘要的 HTML；与 searchCachedQuery 一起构成结果缓存。 */
  searchCachedHtml?: string;
}

/**
 * DeepSeek 现役默认模型。
 * 旧名 `deepseek-chat` / `deepseek-reasoner` 官方已于 2026-07-24 停止使用，
 * 现役只有 `deepseek-flash`（原生多模态、支持工具调用）与 `deepseek-v4-pro`（不支持图像）。
 */
export const DEFAULT_DEEPSEEK_MODEL = "deepseek-flash";

/** 旧配置里的模型名 → 现役模型；设置加载时做一次性迁移，不丢用户已有 Key。 */
export const LEGACY_DEEPSEEK_MODELS: Record<string, string> = {
  "deepseek-chat": DEFAULT_DEEPSEEK_MODEL,
  "deepseek-reasoner": DEFAULT_DEEPSEEK_MODEL,
};

export const DEFAULT_API_CONFIG: ApiConfig = {
  baseUrl: "https://api.deepseek.com",
  apiKey: "",
  model: DEFAULT_DEEPSEEK_MODEL,
};

export interface ProviderPresetInfo {
  label: string;
  baseUrl: string;
  model: string;
}

export const PROVIDER_PRESETS: Record<ProviderPreset, ProviderPresetInfo> = {
  deepseek: { label: "DeepSeek", baseUrl: "https://api.deepseek.com", model: DEFAULT_DEEPSEEK_MODEL },
  kimi: { label: "Kimi", baseUrl: "https://api.moonshot.cn/v1", model: "kimi-k2-0905-preview" },
  custom: { label: "自定义", baseUrl: "", model: "" },
};

export const DEFAULT_WALLPAPER_SETTINGS: WallpaperSettings = {
  mode: "soft",
  source: "builtin",
  builtinId: "paper",
  veil: 18,
};

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = {
  wallpaper: { ...DEFAULT_WALLPAPER_SETTINGS },
  accent: "verdigris",
  paper: "grain",
  density: "comfortable",
  corners: "sharp",
  motion: "full",
};

export const DEFAULT_SETTINGS: AppSettings = {
  providers: [],
  activeProviderId: null,
  theme: "system",
  visual: "index",
  appearance: { ...DEFAULT_APPEARANCE_SETTINGS, wallpaper: { ...DEFAULT_WALLPAPER_SETTINGS } },
};

export function emptyUsageStats(): UsageStats {
  return {
    promptTokens: 0,
    completionTokens: 0,
    requests: 0,
    daily: {},
    models: {},
    updatedAt: 0,
  };
}
