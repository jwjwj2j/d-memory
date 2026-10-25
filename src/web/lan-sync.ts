import type { DeepSeekConversation } from "../types";
import { isTauriRuntime, listenTauriEvent, tauriInvoke } from "./tauri";

export interface LanSyncInfo {
  token: string;
  ip: string;
  port: number;
  url: string;
  bytes: number;
  compressedBytes: number;
}

export interface LanSyncStatus {
  phase: "listening" | "connected" | "sent" | "error";
  bytes?: number;
  client?: string;
  port?: number;
  message?: string;
}

export interface LanSyncSession {
  info: LanSyncInfo;
  stop: () => Promise<void>;
}

/**
 * 把前端选中的数据交给 Rust 端持有并压缩，然后启动 0.0.0.0:8081 起的局域网服务。
 * 数据只存在于当前进程内存，关闭弹窗或退出应用后消失。
 */
export async function startLanSync(
  conversations: DeepSeekConversation[],
  onStatus: (status: LanSyncStatus) => void,
): Promise<LanSyncSession> {
  if (!isTauriRuntime()) {
    throw new Error("手机同步仅在桌面客户端中可用");
  }
  if (!conversations.length) {
    throw new Error("当前没有可同步的对话");
  }

  const payload = JSON.stringify({
    schemaVersion: 1,
    app: "AI 记忆中枢",
    exportedAt: new Date().toISOString(),
    count: conversations.length,
    conversations,
  });

  let unlisten: () => void = () => {};
  try {
    unlisten = await listenTauriEvent<LanSyncStatus>("lan-sync-status", onStatus);
  } catch {
    // 事件监听失败不阻止导出，只影响状态提示。
  }

  let info: LanSyncInfo;
  try {
    info = await tauriInvoke<LanSyncInfo>("start_lan_sync", { payload });
  } catch (error) {
    unlisten();
    throw error;
  }

  let stopped = false;
  return {
    info,
    stop: async () => {
      if (stopped) return;
      stopped = true;
      try {
        unlisten();
      } catch {
        /* ignore */
      }
      try {
        await tauriInvoke("stop_lan_sync");
      } catch {
        /* server 可能已退出 */
      }
    },
  };
}

export function formatSyncBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
