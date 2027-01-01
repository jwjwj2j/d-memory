import type { ChatPlatform } from "../../../../types";
import type { BookmarkedMessage } from "../../bookmarks";
import type { InsightsRange } from "../../components/insights-data";
import { clipQuoteText } from "../../quote";
import {
  DEFAULT_MODEL_PARAMETERS,
  normalizeModelParameters,
  type AccentTone,
  type ModelParameters,
  type ProviderConfig,
  type ThemeMode,
  type UniversalConversation,
  type UniversalMessage,
} from "../../types";

export interface OutlineItem {
  index: number;
  id: string;
  label: string;
  createdAt: number;
}

export interface QuickPromptChip {
  label: string;
  prompt: string;
}

export const QUICK_PROMPTS: readonly QuickPromptChip[] = [
  {
    label: "梳理最近要点与待办",
    prompt: "帮我梳理最近讨论过的核心要点和待办事项",
  },
  {
    label: "精简与润色文本",
    prompt: "把下面这段内容改写得更简洁、有条理：\n\n",
  },
  {
    label: "技术方案评审",
    prompt: "请从架构、边界和风险三个角度帮我评估这个方案：\n\n",
  },
  {
    label: "/search 检索历史记忆",
    prompt: "/search ",
  },
];

export const PLATFORM_LABELS: Record<ChatPlatform | "all", string> = {
  all: "全部平台",
  deepseek: "DeepSeek",
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  kimi: "Kimi",
  qwen: "通义千问",
  doubao: "豆包",
  yuanbao: "元宝",
  glm: "智谱清言",
};

export const INSIGHTS_RANGE_OPTIONS: readonly { value: InsightsRange; label: string }[] = [
  { value: "all", label: "全部时间" },
  { value: "7", label: "近 7 天" },
  { value: "30", label: "近 30 天" },
  { value: "365", label: "近 365 天" },
];

export const THEME_OPTIONS: readonly { value: ThemeMode; label: string }[] = [
  { value: "dark", label: "暗色" },
  { value: "light", label: "亮色" },
  { value: "system", label: "跟随系统" },
];

export const ACCENT_OPTIONS: readonly { value: AccentTone; label: string }[] = [
  { value: "appleBlue", label: "液态蓝" },
  { value: "verdigris", label: "青绿" },
  { value: "rust", label: "赭红" },
  { value: "indigo", label: "靛蓝" },
  { value: "ochre", label: "赭黄" },
  { value: "azureRose", label: "蔚蓝玫粉" },
];

export const AUTO_BACKUP_OPTIONS: readonly { value: number; label: string }[] = [
  { value: 0, label: "关闭" },
  { value: 30, label: "每 30 分钟" },
  { value: 60, label: "每 1 小时" },
  { value: 180, label: "每 3 小时" },
];

/** token 计量统一千分位，避免页眉数字跳动时宽度突变。 */
export function formatTokenCount(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return Math.max(0, Math.round(value)).toLocaleString("en-US");
}

/** 附件大小格式化；缺省时返回空串。 */
export function formatFileSize(bytes?: number): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 非正常结束的尾部提示文本；正常 stop 返回空串。 */
export function terminalNoticeText(terminal: UniversalMessage["terminal"]): string {
  switch (terminal) {
    case "empty":
      return "本轮已结束，但没有可显示的答复。";
    case "refusal":
      return "服务方拒绝了本次请求，已生成的部分保留。";
    case "content_filter":
      return "内容被安全过滤，回答可能不完整。";
    case "length":
      return "输出达到上限，回答可能不完整。";
    default:
      return "";
  }
}

/** 为右侧大纲提取对话中的用户提问节点。 */
export function buildOutlineItems(messages: readonly UniversalMessage[], maxLength = 36): OutlineItem[] {
  const items: OutlineItem[] = [];
  messages.forEach((message, index) => {
    if (message.role !== "user") return;
    const singleLine = message.content.replace(/\s+/g, " ").trim();
    if (!singleLine) return;
    const label =
      singleLine.length > maxLength ? `${singleLine.slice(0, maxLength)}…` : singleLine;
    items.push({
      index,
      id: message.id,
      label,
      createdAt: message.createdAt,
    });
  });
  return items;
}

/** 过滤精选摘录列表（支持按标题或正文关键字检索）。 */
export function filterBookmarkedByQuery(
  items: readonly BookmarkedMessage[],
  query: string,
): BookmarkedMessage[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [...items];
  return items.filter(
    (item) =>
      item.conversationTitle.toLowerCase().includes(trimmed) ||
      item.content.toLowerCase().includes(trimmed) ||
      (item.model?.toLowerCase().includes(trimmed) ?? false),
  );
}

/** 收集当前对话集合中实际出现过的平台（固定顺序 + 全部）。 */
export function collectAvailablePlatforms(
  conversations: readonly UniversalConversation[],
): Array<ChatPlatform | "all"> {
  const present = new Set<ChatPlatform>();
  for (const conv of conversations) {
    if (!conv.isDeleted && conv.platform) present.add(conv.platform);
  }
  const order: ChatPlatform[] = [
    "deepseek",
    "chatgpt",
    "claude",
    "gemini",
    "kimi",
    "qwen",
    "doubao",
    "yuanbao",
    "glm",
  ];
  return ["all", ...order.filter((platform) => present.has(platform))];
}

/** 格式化回收站剩余天数。 */
export function remainingTrashDays(deletedAt?: number, now = Date.now(), retentionDays = 3): number {
  if (!deletedAt || !Number.isFinite(deletedAt)) return retentionDays;
  const elapsedMs = Math.max(0, now - deletedAt);
  const remainingMs = retentionDays * 24 * 60 * 60 * 1000 - elapsedMs;
  return Math.max(0, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
}

/** 格式化上次备份时间戳（秒或毫秒）。 */
export function formatBackupTimestamp(timestamp?: number | null): string {
  if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) return "从未备份";
  const ms = timestamp < 1e12 ? timestamp * 1000 : timestamp;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 把提供商的模型参数摘要成紧凑展示串。 */
export function formatModelParamsSummary(params?: Partial<ModelParameters>): string {
  const p = normalizeModelParameters(params ?? DEFAULT_MODEL_PARAMETERS);
  const parts = [`T=${p.temperature}`, `P=${p.topP}`];
  if (p.maxTokens > 0) parts.push(`Max=${p.maxTokens}`);
  if (p.contextTokens > 0) parts.push(`Ctx=${p.contextTokens}`);
  return parts.join(" · ");
}

/** 提供商的展示标签。 */
export function providerDisplayLabel(provider: ProviderConfig): string {
  return provider.alias.trim() || provider.model.trim() || provider.id;
}

/** 复制文本到剪贴板，带 execCommand 回退。 */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.append(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** 附件对象 URL 缓存上限（防止长会话无限泄漏 Blob URL）。 */
export const ATTACHMENT_URL_CACHE_LIMIT = 64;

/** 超过该滚动距离（px）时展示悬浮“回到底部”按钮。 */
export const SCROLL_BOTTOM_THRESHOLD_PX = 120;

/** 助手回复快速精修指令预设。 */
export interface RefinePreset {
  label: string;
  instruction: string;
}

export const REFINE_PRESETS: readonly RefinePreset[] = [
  { label: "更简短", instruction: "请用更简短精炼的语言重写上一条回答，保留核心结论。" },
  { label: "更详细", instruction: "请展开说明上一条回答的细节、依据与示例。" },
  { label: "换成列表", instruction: "请将上一条回答整理为清晰的结构化要点列表。" },
  { label: "翻译成英文", instruction: "Please translate the previous response into clear, natural English." },
];

/** 通用定长 LRU 缓存；淘汰旧项时触发 onEvict（用于回收 URL.revokeObjectURL）。 */
export class LruCache<K, V> {
  private readonly maxEntries: number;
  private readonly map = new Map<K, V>();
  private readonly onEvict?: (key: K, value: V) => void;

  constructor(maxEntries: number, onEvict?: (key: K, value: V) => void) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
    this.onEvict = onEvict;
  }

  get size(): number {
    return this.map.size;
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const value = this.map.get(key) as V;
    // 移到 Map 末尾表示最近使用。
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    if (this.map.has(key)) {
      const prev = this.map.get(key) as V;
      this.map.delete(key);
      if (prev !== value) {
        this.onEvict?.(key, prev);
      }
    }
    this.map.set(key, value);
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.entries().next();
      if (oldest.done) break;
      const [evictKey, evictVal] = oldest.value;
      this.map.delete(evictKey);
      this.onEvict?.(evictKey, evictVal);
    }
  }

  delete(key: K): boolean {
    if (!this.map.has(key)) return false;
    const val = this.map.get(key) as V;
    this.map.delete(key);
    this.onEvict?.(key, val);
    return true;
  }

  clear(): void {
    if (this.onEvict) {
      for (const [k, v] of this.map.entries()) {
        this.onEvict(k, v);
      }
    }
    this.map.clear();
  }
}

/** 获取消息当前展示版本的正文（多候选版本兼容）。 */
export function getMessageDisplayContent(message: UniversalMessage): string {
  const alternatives = message.alternatives ?? [];
  if (alternatives.length === 0) return message.content;
  const activeVariant = Math.min(
    Math.max(message.activeVariant ?? Math.max(0, alternatives.length - 1), 0),
    Math.max(alternatives.length - 1, 0),
  );
  return alternatives[activeVariant]?.content ?? message.content;
}

/**
 * 计算滚动联动下的高亮大纲索引。
 * 返回最后一个 index <= anchorMessageIndex 的大纲节点；若尚未滚到首个节点，则返回首个节点。
 */
export function computeActiveOutlineIndex(
  outlineItems: readonly OutlineItem[],
  anchorMessageIndex: number,
): number | null {
  if (outlineItems.length === 0) return null;
  if (!Number.isFinite(anchorMessageIndex)) return outlineItems[0].index;
  let active = outlineItems[0].index;
  for (const item of outlineItems) {
    if (item.index <= anchorMessageIndex) {
      active = item.index;
    } else {
      break;
    }
  }
  return active;
}

export interface ChatFindMatch {
  messageIndex: number;
  messageId: string;
  occurrenceInMessage: number;
  startOffset: number;
  length: number;
}

/** 会话内大小写不敏感查找，返回全部命中位置（供 N/M 计数与跳转高亮）。 */
export function findInChatMatches(
  messages: readonly UniversalMessage[],
  rawQuery: string,
): ChatFindMatch[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [];
  const matches: ChatFindMatch[] = [];
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (!msg) continue;
    const text = getMessageDisplayContent(msg).toLowerCase();
    if (!text) continue;
    let from = 0;
    let occurrence = 0;
    while (from <= text.length - query.length) {
      const idx = text.indexOf(query, from);
      if (idx === -1) break;
      matches.push({
        messageIndex: i,
        messageId: msg.id,
        occurrenceInMessage: occurrence,
        startOffset: idx,
        length: query.length,
      });
      occurrence += 1;
      from = idx + Math.max(1, query.length);
    }
  }
  return matches;
}

/**
 * 引用文本裁切：优先使用选区文本（非空），否则回退整条消息正文；
 * 统一走 emoji 安全的 clipQuoteText（默认 500 码点）。
 */
export function resolveQuoteText(
  messageContent: string,
  selectedText?: string | null,
  maxCodePoints?: number,
): string {
  const candidate = selectedText && selectedText.trim().length > 0 ? selectedText : messageContent;
  return clipQuoteText(candidate, maxCodePoints);
}

/** 格式化记忆引用的相关度百分比标签。 */
export function formatMemoryRefScore(score?: number): string {
  if (score === undefined || !Number.isFinite(score) || score <= 0) return "";
  const pct = score <= 1 ? Math.round(score * 100) : Math.round(score);
  return `${Math.min(100, Math.max(1, pct))}% 相关`;
}
