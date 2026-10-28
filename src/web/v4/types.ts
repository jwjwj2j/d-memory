import type { ChatPlatform } from "../../types";

export type UniversalRole = "user" | "assistant" | "system";

export interface MemoryReference {
  conversationId: string;
  title: string;
  snippet: string;
  score: number;
}

export interface UniversalMessage {
  id: string;
  role: UniversalRole;
  content: string;
  createdAt: number;
  thinking?: string;
  /** 这条消息是否由 V4 的 API 对话生成。 */
  source?: "import" | "api";
  model?: string;
  /** 助手回答时挂载的本地历史记忆；用于结果溯源。 */
  memoryRefs?: MemoryReference[];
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

export interface AppSettings extends ApiConfig {
  /** 首次使用时是否已经完成基础配置。 */
  configured: boolean;
}

export interface TabState {
  id: string;
  kind: "dashboard" | "conversation";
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
}

export const DEFAULT_API_CONFIG: ApiConfig = {
  baseUrl: "https://api.deepseek.com",
  apiKey: "",
  model: "deepseek-chat",
};

export const DEFAULT_SETTINGS: AppSettings = {
  ...DEFAULT_API_CONFIG,
  configured: false,
};
