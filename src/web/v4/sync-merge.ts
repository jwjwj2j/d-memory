import type { UniversalConversation } from "./types";

export interface SyncDiffSummary {
  /** 远端新增、本机没有的对话 */
  added: UniversalConversation[];
  /** 远端更新（updatedAt 更大或消息数更多），会更新本机 */
  updated: UniversalConversation[];
  /** 本机较新（updatedAt 更大），本机保留且可推回对方 */
  localNewer: UniversalConversation[];
  /** 两边一致，无需写入 */
  identicalCount: number;
}

/** 按增量游标过滤出在 `sinceMs` 之后变更过的对话。 */
export function filterConversationsSince(
  conversations: readonly UniversalConversation[],
  sinceMs: number,
): UniversalConversation[] {
  if (!Number.isFinite(sinceMs) || sinceMs <= 0) return [...conversations];
  return conversations.filter((item) => (item.updatedAt || item.createdAt || 0) > sinceMs);
}

/** 比较本地与远端对话集合，不覆盖本地较新编辑。 */
export function computeSyncDiff(
  local: readonly UniversalConversation[],
  remote: readonly UniversalConversation[],
): SyncDiffSummary {
  const localById = new Map<string, UniversalConversation>();
  for (const item of local) {
    if (item?.id) localById.set(item.id, item);
  }
  const remoteById = new Map<string, UniversalConversation>();
  for (const item of remote) {
    if (item?.id) remoteById.set(item.id, item);
  }

  const added: UniversalConversation[] = [];
  const updated: UniversalConversation[] = [];
  const localNewer: UniversalConversation[] = [];
  let identicalCount = 0;

  for (const [id, remoteItem] of remoteById) {
    const localItem = localById.get(id);
    if (!localItem) {
      added.push(remoteItem);
      continue;
    }
    const localTs = localItem.updatedAt || 0;
    const remoteTs = remoteItem.updatedAt || 0;
    const localCount = localItem.messages?.length ?? 0;
    const remoteCount = remoteItem.messages?.length ?? 0;
    if (remoteTs > localTs || (remoteTs === localTs && remoteCount > localCount)) {
      updated.push(remoteItem);
    } else if (localTs > remoteTs || (localTs === remoteTs && localCount > remoteCount)) {
      localNewer.push(localItem);
    } else {
      identicalCount += 1;
    }
  }

  for (const [id, localItem] of localById) {
    if (!remoteById.has(id)) {
      localNewer.push(localItem);
    }
  }

  return { added, updated, localNewer, identicalCount };
}

/** 增量合并：保留本机较新版本，只写入远端新增与更新项。 */
export function mergeIncrementalConversations(
  local: readonly UniversalConversation[],
  remote: readonly UniversalConversation[],
): { merged: UniversalConversation[]; diff: SyncDiffSummary } {
  const diff = computeSyncDiff(local, remote);
  const map = new Map<string, UniversalConversation>();
  for (const item of local) {
    if (item?.id) map.set(item.id, item);
  }
  for (const item of diff.added) map.set(item.id, item);
  for (const item of diff.updated) map.set(item.id, item);
  const merged = [...map.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return { merged, diff };
}

export function formatSyncDiffSummary(diff: SyncDiffSummary): string {
  return `新增 ${diff.added.length} · 更新 ${diff.updated.length} · 保留本地较新 ${diff.localNewer.length} · 相同 ${diff.identicalCount}`;
}
