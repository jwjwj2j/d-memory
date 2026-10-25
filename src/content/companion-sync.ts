import type { DeepSeekConversation } from "../types";

export const COMPANION_ORIGINS = [
  "http://127.0.0.1:34567",
  "http://localhost:34567",
] as const;
export const COMPANION_ORIGIN = COMPANION_ORIGINS[0];

interface CompanionSession {
  token: string;
  key: string;
}

export interface CompanionSendResult {
  ok: boolean;
  error?: string;
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 把对话用 WebCrypto AES-256-GCM 加密后 POST 到本机桌面端。
 *
 * - 扩展 Popup 的「读取并发送」和 Content Script 的自动增量同步共用；
 * - 自动同步失败必须静默，不能打扰用户；显式点击时把错误返回给 UI。
 */
export async function sendConversationsToCompanion(
  conversations: DeepSeekConversation[],
  options: { origin?: string; fileName?: string } = {},
): Promise<CompanionSendResult> {
  try {
    const candidates = options.origin ? [options.origin] : [...COMPANION_ORIGINS];
    let origin = candidates[0];
    let session: CompanionSession | undefined;
    for (const candidate of candidates) {
      try {
        const sessionResponse = await fetch(`${candidate}/api/session`, { cache: "no-store" });
        if (!sessionResponse.ok) continue;
        session = (await sessionResponse.json()) as CompanionSession;
        origin = candidate;
        break;
      } catch {
        // 换下一个本机地址（localhost / 127.0.0.1）。
      }
    }
    if (!session) throw new Error("请先启动桌面客户端");
    const key = await crypto.subtle.importKey(
      "raw",
      base64ToBytes(session.key) as unknown as BufferSource,
      { name: "AES-GCM" },
      false,
      ["encrypt"],
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const fileName =
      options.fileName ??
      `deepseek-extension-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}.json`;
    const plaintext = new TextEncoder().encode(JSON.stringify(conversations));
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
    const response = await fetch(`${origin}/api/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        token: session.token,
        fileName,
        iv: bytesToBase64(iv),
        data: bytesToBase64(new Uint8Array(ciphertext)),
      }),
    });
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(detail.error ?? `桌面客户端返回 ${response.status}`);
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}
