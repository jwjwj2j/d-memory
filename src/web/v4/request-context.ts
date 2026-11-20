/**
 * 请求消息组装：把本地记忆并入本次提问，保持历史前缀逐字不变。
 *
 * 为什么不是「记忆作为独立 system 插在历史和提问之间」：
 * DeepSeek 的缓存单元是上一轮请求的全部消息 + 模型输出；记忆不落库，
 * 一旦夹在历史与提问之间，下一轮的真实历史就与上一轮的请求前缀错位，
 * 整段缓存失效。并入本次 user 正文后，每次请求的前缀都等于已存历史，
 * 与上一轮请求的尾部单元完全对齐。
 */
import {
  compactMessagesToContext,
  normalizeMessageRoles,
  type ChatContentPart,
  type ChatMessage,
  type ContextCompactionResult,
} from "./api";

/** 记忆块与提问之间的分隔线；只在请求里出现，不写入会话。 */
const MEMORY_SEPARATOR = "\n\n---\n\n";

export interface ComposeRequestInput {
  /** 已存历史（不含本次提问）。 */
  history: ChatMessage[];
  /** 本次提问正文；带图时为多模态 parts。 */
  userContent: string | ChatContentPart[];
  /** 本地记忆 system 提示；空串表示不挂载。 */
  memoryPrompt?: string;
  /** 较早对话的滚动摘要；与记忆同位置并入提问。 */
  summaryPrompt?: string;
  /** 放在提问之后的长期记忆（position=after）；与提问同一条 user。 */
  memoryAfterPrompt?: string;
  /** 对话级系统提示 / 作者注；固定放在最前，修改时只失效一次前缀。 */
  systemPrompt?: string;
  /** 客户端上下文预算（tokens）；0 表示不裁剪。 */
  contextTokens?: number;
}

export interface ComposeRequestResult {
  messages: ChatMessage[];
  compaction: ContextCompactionResult;
  /** 本次是否把记忆并入了 user 正文。 */
  memoryApplied: boolean;
  /** 本次是否把滚动摘要并入了 user 正文。 */
  summaryApplied: boolean;
  /** 本次是否挂载了对话级系统提示。 */
  systemApplied: boolean;
}

/** 把记忆块拼到提问正文前后；多模态时并入第一个 text part，图片原样保留。 */
export function withMemoryBlock(
  content: string | ChatContentPart[],
  memoryBlock: string,
  afterBlock = "",
): string | ChatContentPart[] {
  const before = memoryBlock.trim();
  const after = afterBlock.trim();
  if (!before && !after) return content;
  const prefix = before ? `${before}${MEMORY_SEPARATOR}` : "";
  const suffix = after ? `${MEMORY_SEPARATOR}${after}` : "";
  if (typeof content === "string") return `${prefix}${content}${suffix}`;
  const text = content
    .filter((part): part is { type: "text"; text: string } => part.type === "text")
    .map((part) => part.text)
    .join("\n");
  const images = content.filter((part) => part.type === "image_url");
  return [{ type: "text", text: `${prefix}${text}${suffix}` }, ...images];
}

/**
 * 组装一次请求：历史 → 压缩 → 角色归一 → 并入记忆的提问。
 * 记忆必须在归一之后并入；`normalizeMessageRoles` 会把所有 system 提到最前，
 * 先插再归一会把记忆搬回头部，等于没改。
 */
export function composeRequestMessages(input: ComposeRequestInput): ComposeRequestResult {
  const compaction = compactMessagesToContext(input.history, input.contextTokens ?? 0);
  const normalized = normalizeMessageRoles(compaction.messages);
  const memoryBlock = input.memoryPrompt?.trim() ?? "";
  const summaryBlock = input.summaryPrompt?.trim() ?? "";
  const memoryAfter = input.memoryAfterPrompt?.trim() ?? "";
  const systemPrompt = input.systemPrompt?.trim() ?? "";
  // 摘要与记忆都是「每轮派生」的材料：放在同一条 user 正文里，
  // 不要把摘要另起一条 system，否则归一/下一轮前缀又会错位。
  const contextBlock = [summaryBlock, memoryBlock].filter(Boolean).join("\n\n");
  const userContent = withMemoryBlock(input.userContent, contextBlock, memoryAfter);
  const messages: ChatMessage[] = [...normalized, { role: "user", content: userContent }];
  // 对话级系统提示放在最前：内容固定时它是稳定前缀；用户改动后才失效一次。
  if (systemPrompt) messages.unshift({ role: "system", content: systemPrompt });
  return {
    messages,
    compaction,
    memoryApplied: memoryBlock.length > 0,
    summaryApplied: summaryBlock.length > 0,
    systemApplied: systemPrompt.length > 0,
  };
}
