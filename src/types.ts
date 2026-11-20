// 共享类型定义

/** 消息角色（DeepSeek 原始值是大写 USER / ASSISTANT） */
export type MessageRole = "user" | "assistant" | "system" | "other";

/** 搜索来源（官方导出里的 SEARCH / TOOL_SEARCH 片段） */
export interface MessageSource {
  title: string;
  url: string;
  /** 站点名；官方载荷给 `site_name`，缺省时渲染层回退成域名。 */
  site?: string;
  /** 站点图标直链（官方载荷的 `site_icon`）。 */
  siteIcon?: string;
  /** 发布时间（ISO 字符串）。 */
  publishedAt?: string;
  /** 结果摘要；载荷没给就不显示。 */
  snippet?: string;
}

/** 附件（官方导出里的 FILE 片段） */
export interface MessageAttachment {
  name: string;
  size?: number;
  /** 官方导出 ZIP 内的相对路径（FILE 片段的 export_path）。 */
  path?: string;
  /** 官方导出的文件 id；包内按 id 命名时用它兜底找到原图。 */
  fileId?: string;
  /** 已写入本地附件库的键；有值时前端可懒加载原图。 */
  key?: string;
  /** MIME 类型；图片请求需要它拼 data URL。 */
  mime?: string;
  /** 附件类型白名单；缺失时按文件名回退。 */
  kind?: "image" | "document";
  /** 文档页数；仅 kind=document 有意义，非负整数。 */
  pages?: number;
  /** 导出包内嵌的原图（data URL）；导入时换写成附件库 key。 */
  dataUrl?: string;
}

/** 支持导入的 AI 平台。 */
export type ChatPlatform =
  | "deepseek"
  | "chatgpt"
  | "claude"
  | "gemini"
  | "kimi"
  | "doubao"
  | "yuanbao"
  | "qwen"
  | "glm";

/** AI 对话中的单条消息 */
export interface DeepSeekMessage {
  id?: string;
  role: MessageRole;
  content: string;
  /** 毫秒时间戳 */
  createdAt?: number;
  /** 思考过程（官方导出里的 THINK 片段） */
  thinking?: string;
  /** 联网搜索来源 */
  sources?: MessageSource[];
  /** 附件列表 */
  attachments?: MessageAttachment[];
}

/** 一条完整对话会话 */
export interface DeepSeekConversation {
  sessionId: string;
  title: string;
  messages: DeepSeekMessage[];
  /** 毫秒时间戳 */
  createdAt?: number;
  /** 毫秒时间戳 */
  updatedAt?: number;
  /**
   * 分类（可选）。
   * 官方导出没有这个字段；桌面网页端导入后会写入分类，
   * 并在导出时优先使用它，从而保留用户手动调整的结果。
   */
  category?: string;
  /** 多分类：一个对话可以同时属于多个分类；category 保留首个分类以兼容旧逻辑。 */
  categories?: string[];
  /** 用户整理信息：星标、隐藏、自定义标签。网页端写入，导出时一并保留。 */
  starred?: boolean;
  tags?: string[];
  /** 内容去重时合并了多少份（2 表示合并过一个重复项） */
  mergedFrom?: number;
  /** 合并原因：完全重复，或保留消息更完整的版本 */
  mergeKind?: "exact" | "partial";
  /** DeepSeek 当前活动分支的叶子消息 id（IndexedDB 原始记录里的 current_message_id） */
  currentMessageId?: string;
  /** 来源平台；旧数据没有该字段时视为 deepseek。 */
  platform?: ChatPlatform;
}

/** 统一后的 AI 对话；字段与原 DeepSeekConversation 兼容。 */
export type ChatConversation = DeepSeekConversation;

/** 平台导航元信息。 */
export interface PlatformMeta {
  id: ChatPlatform | "all";
  label: string;
  short: string;
  color: string;
}

export const PLATFORM_META: readonly PlatformMeta[] = [
  { id: "all", label: "全部来源", short: "ALL", color: "#4d6bfe" },
  { id: "deepseek", label: "DeepSeek", short: "DS", color: "#4d6bfe" },
  { id: "chatgpt", label: "ChatGPT", short: "GPT", color: "#10a37f" },
  { id: "claude", label: "Claude", short: "C", color: "#d97757" },
  { id: "gemini", label: "Gemini", short: "G", color: "#4285f4" },
  { id: "kimi", label: "Kimi", short: "K", color: "#7c5cff" },
  { id: "doubao", label: "豆包", short: "豆", color: "#2f8cff" },
  { id: "yuanbao", label: "元宝", short: "YB", color: "#07c160" },
  { id: "qwen", label: "通义千问", short: "通", color: "#615ced" },
  { id: "glm", label: "GLM", short: "GLM", color: "#111827" },
] as const;

/** 取对话平台；旧 DeepSeek 数据没有字段。 */
export function conversationPlatform(conversation: { platform?: ChatPlatform }): ChatPlatform {
  return conversation.platform ?? "deepseek";
}

/** 分类结果 */
export interface ClassifiedConversation {
  conversation: DeepSeekConversation;
  category: string;
}

/** 读取诊断信息：只包含结构元数据，不包含对话正文 */
export interface DiagnosticInfo {
  databases: string[];
  databaseListSupported: boolean;
  targetDatabaseFound: boolean;
  stores: string[];
  recordCount: number;
  conversationCount: number;
  skippedCount: number;
  notes: string[];
  rawText: string;
}

/** Popup → Content Script 的消息类型 */
export const MessageType = {
  REQUEST_READ: "DEEPSEEK_REQUEST_READ",
  /** Popup 打开/点击读取时要求 Content Script 丢弃旧快照并抓取最新活动分支 */
  RESET_READ: "DEEPSEEK_RESET_READ",
} as const;

export type MessageTypeValue = (typeof MessageType)[keyof typeof MessageType];

export interface RuntimeMessage<T = unknown> {
  type: MessageTypeValue;
  payload?: T;
}

/** Content Script 返回的读取结果 */
export interface ReadSuccess {
  ok: true;
  conversations: DeepSeekConversation[];
  diagnostic: DiagnosticInfo;
}

export interface ReadFailure {
  ok: false;
  error: string;
  diagnostic?: DiagnosticInfo;
}

export type ReadResponse = ReadSuccess | ReadFailure;
