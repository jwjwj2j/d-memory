/**
 * 滚动摘要：只覆盖「较早」的对话，最近 `SUMMARY_KEEP_RECENT` 条永远保留原文。
 *
 * 锚点用消息 id 而不是下标：编辑/删除/分支都会让下标漂移，id 不会。
 * 摘要本身不写进消息数组，而是像本地记忆一样并入当轮 user 正文，
 * 这样下一轮的历史前缀仍然可缓存。
 */
import type { ChatMessage } from "./api";
import type { ConversationSummary, UniversalConversation, UniversalMessage } from "./types";
import { sliceByCodePoints } from "./text-boundary";

/** 最近这么多条消息永不摘要。 */
export const SUMMARY_KEEP_RECENT = 6;
/** 距上次摘要新增的对话消息达到这个数就触发。 */
export const SUMMARY_TRIGGER_MESSAGES = 12;
/** 或新增正文达到这么多字符就触发。 */
export const SUMMARY_TRIGGER_CHARS = 6000;
/** 送给摘要模型的原文上限（字符）。 */
export const SUMMARY_MAX_INPUT_CHARS = 6000;
export const SUMMARY_HEADER = "【较早对话摘要】";

export interface SummaryPlan {
  /** 待摘要区间（含首尾）在 messages 里的下标。 */
  startIndex: number;
  endIndex: number;
  /** 区间内真正参与摘要的 user/assistant 消息条数。 */
  messageCount: number;
  charCount: number;
}

function isMaterial(message: UniversalMessage): boolean {
  return (message.role === "user" || message.role === "assistant") && Boolean(message.content.trim());
}

function findAnchorIndex(messages: UniversalMessage[], summary: ConversationSummary): number {
  return messages.findIndex((message) => message.id === summary.coveredThroughMessageId);
}

/** 最新一条锚点仍存在的摘要；锚点消息被删掉就视为失效。 */
export function latestValidSummary(
  messages: UniversalMessage[],
  summaries: ConversationSummary[] | undefined,
): { summary: ConversationSummary; anchorIndex: number } | null {
  if (!summaries?.length) return null;
  for (let index = summaries.length - 1; index >= 0; index -= 1) {
    const summary = summaries[index];
    const anchorIndex = findAnchorIndex(messages, summary);
    if (anchorIndex >= 0) return { summary, anchorIndex };
  }
  return null;
}

export function filterSummariesForMessages(
  summaries: ConversationSummary[] | undefined,
  messages: UniversalMessage[],
): ConversationSummary[] {
  if (!summaries?.length) return [];
  return summaries.filter((summary) => messages.some((message) => message.id === summary.coveredThroughMessageId));
}

/**
 * 计算本次能摘要的区间。
 * - 自动：新增 ≥12 条或 ≥6000 字才触发；
 * - 手动（force）：只要有 2 条以上可摘要内容就做，便于 `/compact`；
 * - 永不越过「最近 6 条」边界；已有有效摘要时从锚点下一条继续。
 */
export function planSummary(
  messages: UniversalMessage[],
  summaries: ConversationSummary[] | undefined,
  options: { force?: boolean; keepRecent?: number } = {},
): SummaryPlan | null {
  const keepRecent = options.keepRecent ?? SUMMARY_KEEP_RECENT;
  const endIndex = messages.length - 1 - keepRecent;
  if (endIndex < 0) return null;
  const anchor = latestValidSummary(messages, summaries);
  const startIndex = anchor ? anchor.anchorIndex + 1 : 0;
  if (startIndex > endIndex) return null;

  const range = messages.slice(startIndex, endIndex + 1).filter(isMaterial);
  const charCount = range.reduce((sum, message) => sum + message.content.length, 0);
  if (range.length === 0) return null;
  if (!options.force) {
    if (range.length < SUMMARY_TRIGGER_MESSAGES && charCount < SUMMARY_TRIGGER_CHARS) return null;
  } else if (range.length < 2) {
    return null;
  }
  return { startIndex, endIndex, messageCount: range.length, charCount };
}

export function buildSummaryPrompt(
  messages: UniversalMessage[],
  plan: SummaryPlan,
  previousText?: string,
): ChatMessage[] {
  let transcript = messages
    .slice(plan.startIndex, plan.endIndex + 1)
    .filter(isMaterial)
    .map((message) => `${message.role === "user" ? "用户" : "助手"}：${message.content.replace(/\s+/g, " ").trim()}`)
    .join("\n");
  if (transcript.length > SUMMARY_MAX_INPUT_CHARS) {
    // 按码点截断：UTF-16 下标落在代理对中间会产出半个 emoji。
    transcript = `${sliceByCodePoints(transcript, SUMMARY_MAX_INPUT_CHARS)}…（后略）`;
  }
  const system =
    "你是对话摘要器。把下面的较早对话压成不超过 200 字的事实摘要：保留人物、目标、已定约定、关键数字与未完成事项；" +
    "不评价、不推测、不编造。只输出摘要正文，不要标题。";
  const user = previousText?.trim()
    ? `已有摘要（可能不完整）：\n${previousText.trim()}\n\n新增对话：\n${transcript}`
    : `待摘要对话：\n${transcript}`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/** 摘要开始时的对话快照：生成期间对话变了，这次摘要就不能落库。 */
export interface SummaryContextSnapshot {
  conversationId: string;
  messageCount: number;
  lastMessageId: string | undefined;
  updatedAt: number;
}

export function summaryContextSnapshot(conversation: UniversalConversation): SummaryContextSnapshot {
  return {
    conversationId: conversation.id,
    messageCount: conversation.messages.length,
    lastMessageId: conversation.messages.at(-1)?.id,
    updatedAt: conversation.updatedAt,
  };
}

/** 条数、末条消息或更新时间任一变化，都说明摘要期间对话被改动过。 */
export function isSummaryContextStale(
  snapshot: SummaryContextSnapshot,
  conversation: UniversalConversation,
): boolean {
  return (
    conversation.id !== snapshot.conversationId ||
    conversation.messages.length !== snapshot.messageCount ||
    conversation.messages.at(-1)?.id !== snapshot.lastMessageId ||
    conversation.updatedAt !== snapshot.updatedAt
  );
}

/** 生成新摘要数组：保留锚点仍有效的旧摘要，再追加一条。 */
export function applySummary(
  conversation: UniversalConversation,
  plan: SummaryPlan,
  text: string,
  now: number,
  model?: string,
): ConversationSummary[] {
  const cleaned = text.replace(/\s+/g, " ").trim();
  const anchorMessage = conversation.messages[plan.endIndex];
  if (!cleaned || !anchorMessage) return filterSummariesForMessages(conversation.summaries, conversation.messages);
  const kept = filterSummariesForMessages(conversation.summaries, conversation.messages);
  return [
    ...kept,
    {
      id: `summary-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      text: cleaned,
      coveredThroughMessageId: anchorMessage.id,
      coveredCount: plan.messageCount,
      createdAt: now,
      model,
    },
  ];
}

/** 注入到当轮 user 正文的摘要块；没有有效摘要时返回空串。 */
export function buildSummaryInsertion(
  messages: UniversalMessage[],
  summaries: ConversationSummary[] | undefined,
): string {
  const latest = latestValidSummary(messages, summaries);
  if (!latest) return "";
  return `${SUMMARY_HEADER}（覆盖较早的 ${latest.summary.coveredCount ?? "若干"} 条消息）\n${latest.summary.text}`;
}

/**
 * 分支复制：只保留锚点在复制范围内仍存在的摘要，并把锚点 id 换成新消息 id。
 * 分支消息带 `forkFromMessageId` 指回原 id。
 */
export function remapSummariesForBranch(
  summaries: ConversationSummary[] | undefined,
  branchMessages: UniversalMessage[],
): ConversationSummary[] {
  if (!summaries?.length) return [];
  const result: ConversationSummary[] = [];
  for (const summary of summaries) {
    const copied = branchMessages.find((message) => message.forkFromMessageId === summary.coveredThroughMessageId);
    if (!copied) continue;
    result.push({ ...summary, coveredThroughMessageId: copied.id });
  }
  return result;
}
