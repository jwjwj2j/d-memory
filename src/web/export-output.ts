import type JSZip from "jszip";

/** JSZip 只在真正打包/解包时加载，避免把压缩库打进首屏。 */
async function loadJSZip(): Promise<{ default: JSZip }> {
  return import("jszip");
}
import type { DeepSeekConversation } from "../types";
import { PLATFORM_META, conversationPlatform } from "../types";
import { formatAsMarkdown, sanitizeFilename } from "../core/zip-builder";
import { classifyConversation } from "../core/classifier-rules";
import type { WebDataset } from "./dataset";
import type { LibraryState } from "./library";
import { downloadBlob } from "./export";
import { getOutputDir, writeOutputZip } from "./native-storage";
import { isTauriRuntime } from "./tauri";

export const APP_VERSION = "1.13.0";

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function exportStamp(date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
}

function messageCount(conversations: DeepSeekConversation[]): number {
  return conversations.reduce((total, conversation) => total + conversation.messages.length, 0);
}

function categoryOf(conversation: DeepSeekConversation): string {
  return conversation.category?.trim() || classifyConversation(conversation).category;
}

export interface BuiltZip {
  blob: Blob;
  fileName: string;
}

/** 完整备份：给用户看的说明 + 给软件恢复的完整 database.json + 元信息。 */
export async function buildFullBackupZip(dataset: WebDataset, library: LibraryState): Promise<BuiltZip> {
  const now = new Date();
  const conversations = dataset.conversations;
  const categories = [...new Set(conversations.map(categoryOf))].sort();
  const database = {
    schemaVersion: 3,
    app: "ai-memory-center",
    exportedAt: now.toISOString(),
    conversations,
    sources: dataset.sources.map(({ conversations: _conversations, ...source }) => source),
    library: {
      meta: library.meta,
      customCategories: library.customCategories,
      settings: library.settings,
      preferredSources: library.preferredSources,
    },
  };
  const manifest = {
    app: "AI 记忆中枢",
    version: APP_VERSION,
    backupAt: now.toISOString(),
    conversationCount: conversations.length,
    messageCount: messageCount(conversations),
    sourceCount: dataset.sources.length,
    categories,
    platforms: [...new Set(conversations.map((item) => conversationPlatform(item)))],
  };
  const readme = [
    "# AI 记忆中枢 · 完整备份",
    "",
    "这是您的 AI 记忆库完整备份。",
    "",
    "如需恢复数据，请在软件设置中点击「导入备份」并选择此文件。",
    "",
    `- 备份时间：${now.toLocaleString("zh-CN")}`,
    `- 对话数量：${conversations.length}`,
    `- 消息数量：${messageCount(conversations)}`,
    `- 来源文件：${dataset.sources.length}`,
    "",
    "请不要手动修改 database.json，否则可能导致恢复失败。",
  ].join("\n");
  const { default: JSZip } = await loadJSZip();
  const zip = new JSZip();
  zip.file("README.md", readme);
  zip.file("database.json", JSON.stringify(database, null, 2));
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  const blob = await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  return { blob, fileName: `AIMemory_Backup_${exportStamp(now)}.zip` };
}

/** 阅读分享用：平台/月份目录 + 精美 Markdown + index.md。 */
export async function buildCategoryMarkdownZip(
  conversations: DeepSeekConversation[],
  categoryName: string,
): Promise<BuiltZip> {
  const now = new Date();
  const { default: JSZip } = await loadJSZip();
  const zip = new JSZip();
  const used = new Set<string>();
  const indexRows: string[] = [];
  const sorted = [...conversations].sort((a, b) => {
    const at = a.updatedAt ?? a.createdAt ?? 0;
    const bt = b.updatedAt ?? b.createdAt ?? 0;
    return bt - at;
  });
  for (const conversation of sorted) {
    const platform = conversationPlatform(conversation);
    const platformLabel = PLATFORM_META.find((item) => item.id === platform)?.label ?? "未知平台";
    const time = conversation.updatedAt ?? conversation.createdAt;
    const date = time ? new Date(time) : now;
    const month = `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
    const base = sanitizeFilename(conversation.title || "未命名对话").slice(0, 80) || "未命名对话";
    let name = `${base}.md`;
    let suffix = 2;
    const folder = `${platformLabel}/${month}`;
    while (used.has(`${folder}/${name}`.toLowerCase())) {
      name = `${base}-${suffix}.md`;
      suffix += 1;
    }
    used.add(`${folder}/${name}`.toLowerCase());
    zip.file(`${folder}/${name}`, formatAsMarkdown(conversation, categoryOf(conversation), {
      includeThinking: true,
      includeTimestamps: true,
    }));
    indexRows.push(`- [${conversation.title || "未命名对话"}](./${encodeURI(folder)}/${encodeURI(name)}) · ${date.toLocaleDateString("zh-CN")} · ${conversation.messages.length} 条消息`);
  }
  const index = [
    `# ${categoryName} · Markdown 导出`,
    "",
    `导出时间：${now.toLocaleString("zh-CN")}`,
    `对话数量：${conversations.length}`,
    "",
    "## 目录",
    "",
    ...indexRows,
  ].join("\n");
  zip.file("index.md", index);
  const blob = await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  return { blob, fileName: `Markdown导出_${sanitizeFilename(categoryName)}_${exportStamp(now)}.zip` };
}

export interface SavedExport {
  fileName: string;
  path: string | null;
  downloaded: boolean;
}

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("读取 ZIP 失败"));
    reader.onload = () => {
      const text = String(reader.result ?? "");
      const comma = text.indexOf(",");
      resolve(comma >= 0 ? text.slice(comma + 1) : text);
    };
    reader.readAsDataURL(blob);
  });

/** 桌面端静默写入 <数据目录>/output；网页版回退到浏览器下载。 */
export async function saveBlobToOutput(fileName: string, blob: Blob): Promise<SavedExport> {
  if (isTauriRuntime()) {
    const dir = await getOutputDir();
    if (dir) {
      const path = await writeOutputZip(fileName, await blobToBase64(blob));
      return { fileName, path, downloaded: false };
    }
  }
  downloadBlob(blob, fileName);
  return { fileName, path: null, downloaded: true };
}

export async function getOutputFolder(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return getOutputDir();
}


export interface BackupRestoreData {
  schemaVersion: number;
  exportedAt?: string;
  conversations: DeepSeekConversation[];
  library?: unknown;
  sourceCount: number;
}

/**
 * 读取本工具生成的完整备份 ZIP。
 * 备份里的 database.json 是唯一恢复依据；不执行任何网络或脚本内容。
 */
export async function readFullBackup(file: Blob): Promise<BackupRestoreData> {
  const { default: JSZip } = await loadJSZip();
  const zip = await JSZip.loadAsync(file);
  const entry = zip.file("database.json");
  if (!entry) {
    throw new Error("这不是完整备份：ZIP 内缺少 database.json。");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(await entry.async("string"));
  } catch {
    throw new Error("备份内的 database.json 已损坏，无法解析。");
  }
  if (!raw || typeof raw !== "object") throw new Error("备份格式不正确。");
  const value = raw as {
    schemaVersion?: unknown;
    exportedAt?: unknown;
    conversations?: unknown;
    sources?: unknown;
    library?: unknown;
  };
  if (!Array.isArray(value.conversations)) throw new Error("备份缺少 conversations 数组。");
  const conversations = value.conversations.filter((item): item is DeepSeekConversation => {
    if (!item || typeof item !== "object") return false;
    const conversation = item as Partial<DeepSeekConversation>;
    return (
      typeof conversation.sessionId === "string" &&
      conversation.sessionId.length > 0 &&
      typeof conversation.title === "string" &&
      Array.isArray(conversation.messages)
    );
  });
  if (conversations.length === 0) throw new Error("备份里没有可恢复的对话。");
  return {
    schemaVersion: typeof value.schemaVersion === "number" ? value.schemaVersion : 3,
    exportedAt: typeof value.exportedAt === "string" ? value.exportedAt : undefined,
    conversations,
    library: value.library,
    sourceCount: Array.isArray(value.sources) ? value.sources.length : 0,
  };
}
