/**
 * 流式渲染节奏：决定这一帧要「整段重排 Markdown」还是「只追加纯文本尾段」。
 *
 * 背景：旧实现每帧都对全文跑一次 marked 解析 + DOMPurify 净化 + innerHTML 替换，
 * 回答越长单帧越贵，总成本按字数平方增长，手机上表现为生成期掉帧、输入延迟。
 * 这里把「贵操作」压到块边界或固定间隔，其余帧只写一个文本节点。
 */

/** 两次完整重排之间的最小间隔（毫秒）。 */
export const STREAM_FULL_RENDER_INTERVAL_MS = 150;

export type StreamRenderMode = "append" | "full";

export interface StreamRenderInput {
  /** 距上一次完整重排的毫秒数。 */
  sinceFullRenderMs: number;
  /** 自上一帧以来新到的文本，用于块边界判定。 */
  delta: string;
  /** 已经以 Markdown 形式渲染过的字符长度。 */
  renderedLength: number;
  /** 当前累计文本长度。 */
  latestLength: number;
}

/** 空行、标题、代码围栏、分隔线、列表块开头：这些位置做整段重排，视觉不会跳。 */
export function endsOnBlockBoundary(delta: string): boolean {
  if (!delta) return false;
  const tail = delta.slice(-6);
  if (/\n[ \t]*\n/.test(tail)) return true;
  if (/(^|\n)[ \t]*(```|~~~)/.test(tail)) return true;
  if (/(^|\n)[ \t]*#{1,6}[ \t]/.test(delta)) return true;
  if (/(^|\n)[ \t]*(-{3,}|\*{3,}|_{3,})/.test(delta)) return true;
  return false;
}

/**
 * 纯函数：给定时间与文本状态，返回本帧该走哪条路径。
 *
 * - 还没有渲染过（renderedLength 为 0）→ full，首屏必须有 Markdown 结构；
 * - 新文本落在块边界 → full，避免把半个标题/半段代码当纯文本；
 * - 距上次整段重排超过间隔 → full，兜住长段落内的持续增长；
 * - 其余 → append，只追加文本，不解析。
 */
export function planStreamRender(input: StreamRenderInput): StreamRenderMode {
  const { sinceFullRenderMs, delta, renderedLength, latestLength } = input;
  if (latestLength <= 0) return "append";
  if (renderedLength <= 0) return "full";
  if (latestLength <= renderedLength) return "append";
  if (endsOnBlockBoundary(delta)) return "full";
  if (!Number.isFinite(sinceFullRenderMs)) return "full";
  if (sinceFullRenderMs >= STREAM_FULL_RENDER_INTERVAL_MS) return "full";
  return "append";
}

/** 距底部不超过该距离视为「贴着底部」，此时才跟随滚动。 */
export const STREAM_PIN_THRESHOLD_PX = 48;

/** 纯函数：用户是否仍停在内容底部（决定流式期间要不要跟着往下滚）。 */
export function isPinnedToBottom(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  threshold = STREAM_PIN_THRESHOLD_PX,
): boolean {
  if (!Number.isFinite(scrollTop) || !Number.isFinite(scrollHeight) || !Number.isFinite(clientHeight)) {
    return true;
  }
  const distance = scrollHeight - scrollTop - clientHeight;
  return distance <= threshold;
}
