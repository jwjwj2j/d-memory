export const WALLPAPER_QUEUE_MAX = 24;

/** 把 items[from] 移到 to；返回新数组，不修改原数组。 */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (items.length === 0) return [];
  const safeFrom = Math.min(items.length - 1, Math.max(0, from));
  const safeTo = Math.min(items.length - 1, Math.max(0, to));
  if (safeFrom === safeTo) return [...items];
  const next = [...items];
  const [item] = next.splice(safeFrom, 1);
  next.splice(safeTo, 0, item);
  return next;
}

/** 当前播放下标在队列重排后的新位置。 */
export function reindexAfterMove(current: number, from: number, to: number, length: number): number {
  if (length <= 0) return 0;
  const safeCurrent = Math.min(length - 1, Math.max(0, current));
  const safeFrom = Math.min(length - 1, Math.max(0, from));
  const safeTo = Math.min(length - 1, Math.max(0, to));
  if (safeFrom === safeTo) return safeCurrent;
  if (safeCurrent === safeFrom) return safeTo;
  if (safeFrom < safeCurrent && safeTo >= safeCurrent) return safeCurrent - 1;
  if (safeFrom > safeCurrent && safeTo <= safeCurrent) return safeCurrent + 1;
  return safeCurrent;
}

/** 循环队列前进一格；空队列返回 0。 */
export function nextQueueIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return (Math.min(length - 1, Math.max(0, index)) + 1) % length;
}

export interface QueueRemoval {
  queue: string[];
  index: number;
  removedCurrent: boolean;
}

/** 删除一项；删当前项时优先指向下一项，没有下一项则前一投标。 */
export function removeQueueItem(queue: readonly string[], index: number, currentIndex: number): QueueRemoval {
  if (queue.length === 0) return { queue: [], index: 0, removedCurrent: false };
  const safeIndex = Math.min(queue.length - 1, Math.max(0, index));
  const safeCurrent = Math.min(queue.length - 1, Math.max(0, currentIndex));
  const next = queue.filter((_, itemIndex) => itemIndex !== safeIndex);
  if (next.length === 0) return { queue: [], index: 0, removedCurrent: true };
  if (safeIndex === safeCurrent) {
    return { queue: next, index: Math.min(safeIndex, next.length - 1), removedCurrent: true };
  }
  const adjusted = safeIndex < safeCurrent ? safeCurrent - 1 : safeCurrent;
  return { queue: next, index: Math.min(next.length - 1, Math.max(0, adjusted)), removedCurrent: false };
}

/** 追加到队尾并去重；已经存在时返回原顺序。 */
export function addQueueItem(queue: readonly string[], id: string): string[] {
  const trimmed = id.trim();
  if (!trimmed || queue.includes(trimmed)) return [...queue];
  if (queue.length >= WALLPAPER_QUEUE_MAX) return [...queue];
  return [...queue, trimmed];
}

export function clampQueueIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return Math.min(length - 1, Math.max(0, index));
}
