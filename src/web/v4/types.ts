import type { ChatPlatform } from "../../types";
import type { SearchHit } from "./search";

export type UniversalRole = "user" | "assistant" | "system";

export interface MemoryReference {
  conversationId: string;
  title: string;
  snippet: string;
  score: number;
  /** 片段里命中度最高的消息索引；用于精确跳转并高亮原消息。 */
  messageIndex?: number;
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
  /** MIME 类型；API 多模态请求需要它拼 data URL。 */
  mime?: string;
  /** 图片 / 文档；旧数据缺失时按文件名回退。 */
  kind?: "image" | "document";
  /** 文档页数；非负整数，仅 kind=document 有意义。 */
  pages?: number;
}

/** 输入区待发送图片；只活在当前标签的草稿里，发送后转为 UniversalAttachment。 */
export interface PendingImage {
  key: string;
  name: string;
  mime: string;
  size: number;
  /** 压缩后的 data URL，用于预览与本次请求体。 */
  dataUrl: string;
}

/** 一条联网来源。startIndex / endIndex 指向正文的字符区间，角标插在段尾。 */
export interface WebSource {
  url: string;
  title: string;
  /** 站点名；官方载荷只给 URL 时由渲染层回退成域名。 */
  site?: string;
  /** 发布时间（ISO 字符串）。 */
  publishedAt?: string;
  /** 搜索结果的正文摘要；官方载荷没给时不显示。 */
  snippet?: string;
  /** 正文区间起点（0 基）；历史消息可能缺省。 */
  startIndex?: number;
  /** 正文区间终点；角标插在这里。 */
  endIndex?: number;
}

/** 一次联网工具步骤；只描述过程，不参与正文引用编号。 */
export interface ToolStep {
  step: number;
  kind: "search" | "read";
  queries?: string[];
  url?: string;
  title?: string;
  status: "running" | "done" | "failed";
  /** 失败原因（服务端给什么就显示什么，不在这里另写中文）。 */
  error?: string;
}

export interface UniversalMessage {
  id: string;
  role: UniversalRole;
  content: string;
  createdAt: number;
  thinking?: string;
  /** 联网回答的来源；有值时正文里的 [n] 角标与来源行一一对应。 */
  sources?: WebSource[];
  /** 联网工具过程；没有工具事件时不写，旧消息不受影响。 */
  toolSteps?: ToolStep[];
  /** 官方导出里的附件元数据；二进制原文件不会随导出包导入。 */
  attachments?: UniversalAttachment[];
  /** 这条消息是否由 V4 的 API 对话生成。 */
  source?: "import" | "api";
  /** 非对话生成的消息类型；界面据此标注 OCR / 语音转写。 */
  origin?: "ocr" | "asr";
  /** OCR 结果元信息；不挂原文件。 */
  ocr?: { pages: number; chars: number };
  /** OCR 进行中的页级进度；完成后清除。 */
  ocrProgress?: { page: number; total: number };
  /** OCR 失败占位；只在内存里提供重试入口，不落库。 */
  ocrError?: { message: string; retryable: boolean };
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

/**
 * 模型采样与上下文参数。全部按「一套模型连接」保存，切换模型时一起切换。
 * `maxTokens` / `contextTokens` 为 0 表示交给服务端或本机默认，不下发/不裁剪。
 */
export interface ModelParameters {
  /** 温度，0–2；越高越发散。 */
  temperature: number;
  /** Top P，0–1。 */
  topP: number;
  /** 单次回答最大输出 tokens，0 表示不发送该字段。 */
  maxTokens: number;
  /** 客户端上下文预算（tokens，估算），0 表示不裁剪历史。 */
  contextTokens: number;
}

export const DEFAULT_MODEL_PARAMETERS: ModelParameters = {
  temperature: 0.7,
  topP: 1,
  maxTokens: 0,
  contextTokens: 0,
};

export const MODEL_PARAMETER_LIMITS = {
  temperature: { min: 0, max: 2 },
  topP: { min: 0, max: 1 },
  maxTokens: { min: 0, max: 8192 },
  contextTokens: { min: 0, max: 131072 },
} as const;

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

/** 表单/旧配置传入的原始值，字段类型未知，由 normalize 统一收口。 */
export type ModelParameterInput = { [K in keyof ModelParameters]?: unknown };

/** 只认四个已知字段；旧配置缺字段补默认，越界值夹到合法范围。 */
export function normalizeModelParameters(raw?: ModelParameterInput | null): ModelParameters {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    temperature: clampNumber(
      source.temperature,
      MODEL_PARAMETER_LIMITS.temperature.min,
      MODEL_PARAMETER_LIMITS.temperature.max,
      DEFAULT_MODEL_PARAMETERS.temperature,
    ),
    topP: clampNumber(
      source.topP,
      MODEL_PARAMETER_LIMITS.topP.min,
      MODEL_PARAMETER_LIMITS.topP.max,
      DEFAULT_MODEL_PARAMETERS.topP,
    ),
    maxTokens: Math.round(
      clampNumber(
        source.maxTokens,
        MODEL_PARAMETER_LIMITS.maxTokens.min,
        MODEL_PARAMETER_LIMITS.maxTokens.max,
        DEFAULT_MODEL_PARAMETERS.maxTokens,
      ),
    ),
    contextTokens: Math.round(
      clampNumber(
        source.contextTokens,
        MODEL_PARAMETER_LIMITS.contextTokens.min,
        MODEL_PARAMETER_LIMITS.contextTokens.max,
        DEFAULT_MODEL_PARAMETERS.contextTokens,
      ),
    ),
  };
}

export interface ApiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** 可选采样参数；不传时按默认值处理，兼容旧调用点。 */
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  contextTokens?: number;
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
export type BuiltinWallpaperId =
  | "builtin-1"
  | "builtin-2"
  | "builtin-3"
  | "builtin-4"
  | "builtin-5"
  | "builtin-6"
  | "builtin-7"
  | "builtin-8"
  | "builtin-9"
  | "builtin-10";

/** 壁纸只存设置，不存图片本身；图片在独立 IndexedDB。 */
export interface WallpaperSettings {
  mode: WallpaperMode;
  source: WallpaperSource;
  builtinId?: BuiltinWallpaperId;
  imageId?: string;
  /** 播放队列，只存自定义图 id；顺序即播放顺序。 */
  queue: string[];
  queueEnabled: boolean;
  queueIndex: number;
  /** 每张停留分钟数，1–10；默认 2。 */
  queueDurationMin: number;
  /** 浅色外观的雾层浓度，0–100（百分比）；原生模式忽略。 */
  veilLight: number;
  /** 深色外观的遮罩浓度，0–100（百分比）；原生模式忽略。 */
  veilDark: number;
  /** 背景模糊度，0–20 px；原生模式仍生效。 */
  blur: number;
  /** 背景亮度，50–150（百分比）；原生模式仍生效。 */
  brightness: number;
  /** 安全放大，100–110（百分比）；UI 显示 0–10%。 */
  scale: number;
  /** 在顶部标题区显示原生背景快捷开关。 */
  headerQuickToggle: boolean;
}

export type VisualSystem = "index" | "legacy";
export type AccentTone = "verdigris" | "rust" | "indigo" | "ochre" | "azureRose";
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

/** 全家桶能力开关。只对 DeepSeek 官方地址生效；默认全关，按次计费的能力必须手动打开。 */
export interface CapabilitySettings {
  webSearch: boolean;
  readUrl: boolean;
  deepSearch: boolean;
  vision: boolean;
  ocr: boolean;
  tts: boolean;
  asr: boolean;
  voiceId: "stella" | "tide";
  autoRead: boolean;
}

export const DEFAULT_CAPABILITY_SETTINGS: CapabilitySettings = {
  webSearch: false,
  readUrl: false,
  deepSearch: false,
  vision: false,
  ocr: false,
  tts: false,
  asr: false,
  voiceId: "stella",
  autoRead: false,
};

/** 只认白名单字段：旧配置缺字段时补默认值，未知字段直接忽略。 */
export function normalizeCapabilitySettings(raw?: Partial<CapabilitySettings> | null): CapabilitySettings {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    webSearch: source.webSearch === true,
    readUrl: source.readUrl === true,
    deepSearch: source.deepSearch === true,
    vision: source.vision === true,
    ocr: source.ocr === true,
    tts: source.tts === true,
    asr: source.asr === true,
    voiceId: source.voiceId === "tide" ? "tide" : "stella",
    autoRead: source.autoRead === true,
  };
}

export interface AppSettings {
  providers: ProviderConfig[];
  activeProviderId: string | null;
  theme: ThemeMode;
  /** 视觉体系：INDEX 为默认；legacy 仅旧配置兼容层，不提供 UI 回退入口。 */
  visual: VisualSystem;
  appearance: AppearanceSettings;
  capabilities: CapabilitySettings;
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
  /** 会话级联网开关；undefined 表示沿用设置默认值。 */
  webSearch?: boolean;
  /** 会话级深度思考开关；undefined 视为开启（与服务端默认一致）。 */
  thinking?: boolean;
  /** 待发送图片；发送成功或清空草稿时移除。 */
  pendingImages?: PendingImage[];
  /** 意图搜索标签的查询词。 */
  searchQuery?: string;
  /** 已生成摘要对应的查询词；用于命中缓存、避免切回标签重复付费。 */
  searchCachedQuery?: string;
  /** 查询词 + 筛选签名；筛选变了就不能复用旧摘要。 */
  searchCachedKey?: string;
  /** 已生成摘要的 HTML；与 searchCachedQuery 一起构成结果缓存。 */
  searchCachedHtml?: string;
  /** 筛选变过但摘要未重跑：切回标签时也只提示，不自动产生模型费用。 */
  searchSummaryDirty?: boolean;
  /** 网页检索结果缓存；与 searchWebQuery 一起避免重复付费。 */
  searchWebQuery?: string;
  searchWebHits?: SearchHit[];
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
  ...DEFAULT_MODEL_PARAMETERS,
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
  builtinId: "builtin-1",
  queue: [],
  queueEnabled: false,
  queueIndex: 0,
  queueDurationMin: 2,
  veilLight: 55,
  veilDark: 13,
  blur: 0,
  brightness: 100,
  scale: 101,
  headerQuickToggle: false,
};

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = {
  wallpaper: { ...DEFAULT_WALLPAPER_SETTINGS },
  accent: "azureRose",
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
  capabilities: { ...DEFAULT_CAPABILITY_SETTINGS },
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
