/**
 * 手机端「扫码同步电脑端数据与授权」。
 *
 * 流程：
 * 1. 调 Tauri barcode-scanner 扫电脑端二维码；
 * 2. 二维码是 `http://<ip>:<port>/api/sync/export?token=...&license_code=...`；
 * 3. 取出 license_code，写成本机 license.json（`save_license_code` 命令）；
 *    二维码同时带 host_machine / pair_sig，重装后被旧设备绑定时可走电脑主机配对；
 * 4. 用同一个 URL 下载 gzip JSON（电脑端 payload：`{ schemaVersion, conversations }`）；
 * 5. 解压、解析、与本地数据库按 id 合并，写回 `database.json`。
 *
 * 所有网络请求都走 Tauri http 插件（安卓端不受 mixed-content 限制）。
 */
import { isTauriRuntime, tauriInvoke } from "../tauri";
import { loadDatabase } from "./data";
import { gunzip, parseSyncUrl, pickConversations, type SyncTarget } from "./sync-format";
import { formatSyncDiffSummary, mergeIncrementalConversations } from "./sync-merge";
import type { UniversalConversation } from "./types";

const SYNC_TIMEOUT_MS = 30_000;

export interface SyncResult {
  licenseCode?: string;
  imported: number;
  total: number;
  added: number;
  updated: number;
  pushed: number;
  summary: string;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** 调起扫码界面，返回二维码原始文本；用户取消返回 null。 */
export async function scanSyncQr(): Promise<string | null> {
  if (!isTauriRuntime()) throw new Error("扫码同步仅在手机客户端中可用");
  const module = await import("@tauri-apps/plugin-barcode-scanner");
  try {
    // 摄像头权限：安卓首次会弹系统授权
    const status = await module.checkPermissions();
    if (status !== "granted") {
      const asked = await module.requestPermissions();
      if (asked !== "granted") throw new Error("需要相机权限才能扫码，请在系统设置中允许");
    }
    const result = await module.scan({ formats: [module.Format.QRCode], windowed: false });
    const content = result?.content?.trim();
    return content ? content : null;
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error ?? "");
    if (/cancel/i.test(text)) return null;
    throw error;
  }
}

/** 下载同步数据并与本地增量合并（保护本机较新编辑，并将较新条目回推桌面端）。 */
export async function importSyncData(target: SyncTarget): Promise<SyncResult> {
  const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
  const pullUrl = new URL(target.url);
  pullUrl.searchParams.set("bidirectional", "1");
  const response = await withTimeout(
    tauriFetch(pullUrl.toString(), { method: "GET", connectTimeout: SYNC_TIMEOUT_MS }),
    SYNC_TIMEOUT_MS,
    "下载同步数据超时，请确认手机与电脑在同一 Wi-Fi",
  );
  if (!response.ok) {
    const hint = response.status === 403 ? "同步令牌已过期，请在电脑端重新生成二维码" : `下载同步数据失败（${response.status}）`;
    throw new Error(hint);
  }
  const raw = await withTimeout(response.arrayBuffer(), SYNC_TIMEOUT_MS, "下载同步数据超时");
  const text = await gunzip(raw);
  const remoteConversations = pickConversations(JSON.parse(text)) as UniversalConversation[];

  const local = await loadDatabase().catch(() => null);
  const localConversations = (local?.conversations ?? []) as UniversalConversation[];
  const { merged, diff } = mergeIncrementalConversations(localConversations, remoteConversations);
  await tauriInvoke("save_conversations", { conversations: merged });

  let pushed = 0;
  if (diff.localNewer.length > 0) {
    try {
      const pushUrl = new URL(target.url);
      pushUrl.pathname = "/api/sync/push";
      pushUrl.search = `?token=${encodeURIComponent(target.token)}`;
      const pushResp = await withTimeout(
        tauriFetch(pushUrl.toString(), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ conversations: diff.localNewer }),
          connectTimeout: 10_000,
        }),
        10_000,
        "回推本地更新超时",
      );
      if (pushResp.ok) pushed = diff.localNewer.length;
    } catch {
      /* 旧版桌面端不支持回推时静默降级为单向增量合并，不阻断本次同步。 */
    }
  }

  return {
    licenseCode: target.licenseCode,
    imported: diff.added.length + diff.updated.length,
    total: remoteConversations.length,
    added: diff.added.length,
    updated: diff.updated.length,
    pushed,
    summary: formatSyncDiffSummary(diff),
  };
}

/** 扫码 → 保存授权码 → 下载并合并数据。取消扫码返回 null。 */
export async function runScanSync(): Promise<SyncResult | null> {
  const raw = await scanSyncQr();
  if (!raw) return null;
  const target = parseSyncUrl(raw);
  if (target.licenseCode) {
    // save_license_code 由 Rust 侧写 app_data_dir/license.json（与 activate 同一份文件）。
    // host_machine + pair_sig 是电脑端给手机端的配对凭证：重装后服务端仍绑旧设备时，
    // 手机端验签通过就用电脑主机身份继续，不再被「已绑定其他设备」卡死。
    const args: Record<string, unknown> = { code: target.licenseCode };
    if (target.hostMachine && target.pairSig) {
      args.hostMachineId = target.hostMachine;
      args.pairSig = target.pairSig;
      args.pairToken = target.token;
    }
    await tauriInvoke("save_license_code", args);
  }
  return await importSyncData(target);
}
