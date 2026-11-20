/**
 * 导出包内嵌图片的解码工具。
 *
 * 起因：JSON 导出只写 `attachments[].key`，而 key 指向导出设备自己的附件库，
 * 换设备/重装后导入就没有原图（用户看到的正是「导出再导入后图片空白」）。
 * 导出时把原图内联成 data URL，导入时再解回字节写进附件库，这条环才闭合。
 * 这里只做纯字符串/字节转换，不碰 IndexedDB，方便单测。
 */

const DATA_URL = /^data:([^;,]*)(?:;base64)?,(.*)$/s;

export interface DecodedDataUrl {
  bytes: Uint8Array;
  mime: string;
}

/** `data:image/png;base64,xxx` → 字节 + MIME；非 data URL 或解码失败返回 null。 */
export function decodeDataUrl(value: string | undefined): DecodedDataUrl | null {
  if (!value || typeof value !== "string") return null;
  const match = DATA_URL.exec(value.trim());
  if (!match) return null;
  const mime = match[1] || "application/octet-stream";
  const payload = match[2] ?? "";
  if (!payload) return null;
  try {
    // 非 base64 的 data URL（少见）按百分号编码解。
    if (!value.includes(";base64,")) {
      const decoded = decodeURIComponent(payload);
      return { bytes: new Uint8Array(new TextEncoder().encode(decoded)), mime };
    }
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes.byteLength > 0 ? { bytes, mime } : null;
  } catch {
    return null;
  }
}

function fnv1a(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/** 内嵌图没有 key 时给一个稳定的库键：同一张图重复导入会复用同一条记录。 */
export function inlineAttachmentKey(dataUrl: string): string {
  return `inline/${fnv1a(dataUrl)}`;
}
