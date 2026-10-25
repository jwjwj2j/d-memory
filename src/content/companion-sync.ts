import type { DeepSeekConversation } from "../types";

export const COMPANION_ORIGINS = [
  "http://127.0.0.1:34567",
  "http://localhost:34567",
] as const;
export const COMPANION_ORIGIN = COMPANION_ORIGINS[0];

interface CompanionSession {
  token: string;
  key?: string;
}

export interface CompanionSendResult {
  ok: boolean;
  error?: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function statusMessage(status: number): string {
  if (status === 403) {
    return "桌面客户端拒绝了连接，请确认客户端是最新版本且已开启本地服务";
  }
  return `桌面客户端返回 ${status}`;
}

/**
 * 把对话以明文 JSON POST 到本机桌面端（仅回环地址）。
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
    let lastError = "";
    for (const candidate of candidates) {
      try {
        const sessionResponse = await fetch(`${candidate}/api/session`, {
          cache: "no-store",
          mode: "cors",
          credentials: "omit",
          headers: { accept: "application/json" },
        });
        if (!sessionResponse.ok) {
          lastError = `${candidate}：${statusMessage(sessionResponse.status)}`;
          continue;
        }
        session = (await sessionResponse.json()) as CompanionSession;
        origin = candidate;
        break;
      } catch (error) {
        lastError = `${candidate} 连接失败：${errorMessage(error)}`;
      }
    }
    if (!session) throw new Error(`无法连接桌面端（${lastError || "请确认桌面客户端已启动"}）`);
    const fileName =
      options.fileName ??
      `deepseek-extension-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}.json`;
    const response = await fetch(`${origin}/api/import`, {
      method: "POST",
      mode: "cors",
      credentials: "omit",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        token: session.token,
        fileName,
        conversations,
      }),
    });
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(detail.error ?? statusMessage(response.status));
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}
