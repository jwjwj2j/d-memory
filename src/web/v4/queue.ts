/**
 * 生成中的消息队列（纯函数）：不落库、不碰 DOM。
 * 队列顺序就是发送顺序；「立即发送」把该项提到队首。
 */
import type { QueuedSend } from "./types";

export const QUEUE_MAX = 10;

export type EnqueueResult =
  | { ok: true; queue: QueuedSend[] }
  | { ok: false; queue: QueuedSend[]; reason: "empty" | "full" };

export function enqueueSend(
  queue: QueuedSend[] | undefined,
  text: string,
  id: string,
  now: number,
  max = QUEUE_MAX,
): EnqueueResult {
  const current = queue ?? [];
  const cleaned = text.trim();
  if (!cleaned) return { ok: false, queue: current, reason: "empty" };
  if (current.length >= max) return { ok: false, queue: current, reason: "full" };
  return {
    ok: true,
    queue: [...current, { id, text: cleaned, createdAt: now }],
  };
}

/** 取队首；返回的 rest 已移除该项。 */
export function dequeueSend(queue: QueuedSend[] | undefined): {
  next: QueuedSend | null;
  rest: QueuedSend[];
} {
  const current = queue ?? [];
  if (current.length === 0) return { next: null, rest: [] };
  return { next: current[0], rest: current.slice(1) };
}

export function removeQueuedSend(queue: QueuedSend[] | undefined, id: string): QueuedSend[] {
  return (queue ?? []).filter((item) => item.id !== id);
}

/** 立即发送：把指定项移到队首，其余保持原有顺序。 */
export function promoteQueuedSend(queue: QueuedSend[] | undefined, id: string): QueuedSend[] {
  const current = queue ?? [];
  const target = current.find((item) => item.id === id);
  if (!target) return current;
  return [target, ...current.filter((item) => item.id !== id)];
}
