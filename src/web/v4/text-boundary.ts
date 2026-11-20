/**
 * 文本边界：按 Unicode 码点裁剪，避免把 emoji / 代理对切成半个。
 *
 * 口径与 dsh-Go 一致：组合字符与 ZWJ 仍按多个码点计，不做字素归一化。
 */

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** UTF-16 长度减去相邻有效代理对数；不构造中间数组。 */
export function codePointLength(text: string): number {
  let length = text.length;
  for (let index = 0; index < text.length - 1; index += 1) {
    if (isHighSurrogate(text.charCodeAt(index)) && isLowSurrogate(text.charCodeAt(index + 1))) {
      length -= 1;
      index += 1;
    }
  }
  return length;
}

/** 把切点从半个代理对中间退回到 pair 起点；越界时夹到 0..length。 */
export function safeCutIndex(text: string, index: number): number {
  if (!Number.isFinite(index)) return 0;
  const clamped = Math.min(Math.max(Math.trunc(index), 0), text.length);
  if (clamped <= 0 || clamped >= text.length) return clamped;
  return isHighSurrogate(text.charCodeAt(clamped - 1)) && isLowSurrogate(text.charCodeAt(clamped))
    ? clamped - 1
    : clamped;
}

/** 按码点取前 max 个码点，不加省略号。 */
export function sliceByCodePoints(text: string, max: number): string {
  if (!Number.isFinite(max) || max <= 0) return "";
  if (codePointLength(text) <= max) return text;
  let count = 0;
  let index = 0;
  while (index < text.length && count < max) {
    index += isHighSurrogate(text.charCodeAt(index)) && isLowSurrogate(text.charCodeAt(index + 1)) ? 2 : 1;
    count += 1;
  }
  return text.slice(0, index);
}

/** 按码点截断；超限才加省略号，短文本逐字返回。 */
export function truncateByCodePoints(text: string, max: number, ellipsis = "…"): string {
  if (!Number.isFinite(max) || max <= 0) return "";
  if (codePointLength(text) <= max) return text;
  return `${sliceByCodePoints(text, max)}${ellipsis}`;
}
