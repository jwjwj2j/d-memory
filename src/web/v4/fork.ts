import type { UniversalConversation, UniversalMessage } from "./types";
import { remapSummariesForBranch } from "./summary";

/** 分支要携带的上下文范围：最近 10 条（默认，省 Token）/ 全部历史。 */
export type BranchMode = "recent10" | "all";

export const BRANCH_TITLE_PREFIX = "[分支] ";
/** 最近 10 条模式下最多复制的消息数量（含被点击的那条）。 */
export const BRANCH_RECENT_LIMIT = 10;

/** 去掉所有旧的 “[分支] / [继承]” 前缀，避免层层嵌套。 */
export function stripBranchPrefix(title: string): string {
  let result = title.trim();
  while (true) {
    const stripped = result.replace(/^\[(?:分支|继承)\]\s*/u, "").trimStart();
    if (stripped === result) break;
    result = stripped;
  }
  return result;
}

export function branchTitle(source: UniversalConversation): string {
  const base = stripBranchPrefix(source.title) || "未命名对话";
  return `${BRANCH_TITLE_PREFIX}${base}`;
}

/** 深拷贝，保证新分支的 messages 不是对父对话对象的引用。 */
function cloneMessages<T>(value: T): T {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * 从 source 的第 messageIndex 条消息（通常是 AI 回复）处派生分支。
 * - 只复制到该消息为止，原对话不会被修改，也不会追加任何消息；
 * - recent10 取“该消息及之前最近 10 条”，all 取该消息及之前全部；
 * - 每条复制出来的消息带 forkId / forkFromMessageId，对话带 parentSessionId。
 */
export function buildBranchConversation(
  source: UniversalConversation,
  messageIndex: number,
  mode: BranchMode,
  now: number = Date.now(),
): UniversalConversation {
  const end = Math.min(Math.max(messageIndex + 1, 1), source.messages.length);
  const start = mode === "all" ? 0 : Math.max(0, end - BRANCH_RECENT_LIMIT);
  const copied = source.messages.slice(start, end);
  const forkId = `fork-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const messages: UniversalMessage[] = cloneMessages(copied).map((message) => ({
    ...message,
    id: `${forkId}:${message.id}`,
    forkId,
    forkFromMessageId: message.id,
  }));
  const summaries = remapSummariesForBranch(source.summaries, messages);
  return {
    ...cloneMessages(source),
    id: `branch-${forkId}`,
    title: branchTitle(source),
    messages,
    summaries: summaries.length ? summaries : undefined,
    createdAt: now,
    updatedAt: now,
    pinned: false,
    // 分支是新的可继续对话；不要继承“导入来源”与旧继承模式，否则会显示成阅读记录。
    importedFrom: undefined,
    inheritMode: undefined,
    source: "api",
    parentSessionId: source.id,
  };
}
