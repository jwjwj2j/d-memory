/**
 * 手机端扫码同步里与平台无关的纯逻辑：解析二维码 URL、解压、挑出对话列表。
 * 单独抽出来是为了能在 Node（vitest）里直接测，不依赖 Tauri / WebView。
 */

export interface SyncTarget {
  /** 同步地址（含 token），可直接 GET */
  url: string;
  token: string;
  licenseCode?: string;
  /** 电脑端机器 ID：手机端授权被旧设备绑定时，用它作为配对主机 */
  hostMachine?: string;
  /** 电脑端对 code + host + token 的 HMAC 签名，手机端先验签再决定是否走配对 */
  pairSig?: string;
}

/** 解析二维码里的同步地址；不是合法同步地址时抛错。 */
export function parseSyncUrl(raw: string): SyncTarget {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error("二维码不是有效的同步地址，请在电脑端重新生成");
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error("二维码协议不受支持");
  const token = parsed.searchParams.get("token")?.trim();
  if (!token) throw new Error("二维码里没有同步令牌，请在电脑端重新生成");
  const licenseCode = parsed.searchParams.get("license_code")?.trim() || undefined;
  const hostMachine = parsed.searchParams.get("host_machine")?.trim() || undefined;
  const pairSig = parsed.searchParams.get("pair_sig")?.trim() || undefined;
  return { url: parsed.toString(), token, licenseCode, hostMachine, pairSig };
}

/** gzip 解压；不是 gzip 就按纯文本解码（兼容旧版电脑端）。 */
export async function gunzip(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buffer);
  if (!(bytes.length > 1 && bytes[0] === 0x1f && bytes[1] === 0x8b)) {
    return new TextDecoder().decode(bytes);
  }
  const ctor = (globalThis as { DecompressionStream?: typeof DecompressionStream }).DecompressionStream;
  if (!ctor) throw new Error("当前系统不支持解压同步数据，请升级 WebView");
  const stream = new Blob([buffer]).stream().pipeThrough(new ctor("gzip"));
  return await new Response(stream).text();
}

/** 从电脑端 payload 里取出对话数组：`{conversations}` / `{data}` / 直接数组都认。 */
export function pickConversations(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.conversations)) return record.conversations;
    if (Array.isArray(record.data)) return record.data;
  }
  throw new Error("同步数据格式不正确");
}

export function conversationId(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const id = (value as Record<string, unknown>).id;
  return typeof id === "string" && id ? id : null;
}
