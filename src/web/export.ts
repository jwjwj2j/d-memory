import type { DeepSeekConversation } from "../types";
import { buildZip, formatAsMarkdown, sanitizeFilename, type ExportSourceInfo } from "../core/zip-builder";
import { classifyConversation } from "../core/classifier-rules";

export type ExportProgress = (ratio: number, text: string) => void;

export interface DirectoryHandleLike {
  name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandleLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
}

interface FileHandleLike {
  createWritable(): Promise<{
    write(data: string | Uint8Array): Promise<void>;
    close(): Promise<void>;
  }>;
}

interface WindowWithDirectoryPicker {
  showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<DirectoryHandleLike>;
}

export function supportsDirectoryExport(): boolean {
  return typeof (window as unknown as WindowWithDirectoryPicker).showDirectoryPicker === "function";
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function exportZip(
  conversations: DeepSeekConversation[],
  onProgress?: ExportProgress,
  sources?: ExportSourceInfo[],
) {
  const result = await buildZip(conversations, (ratio, text) => onProgress?.(ratio, text), { sources });
  downloadBlob(result.blob, result.filename);
  return result;
}

/** 单条对话导出：Markdown 适合阅读，JSON 适合备份/再处理。 */
export function exportConversation(conversation: DeepSeekConversation, format: "md" | "json"): string {
  const base = `${sanitizeFilename(conversation.title || "未命名对话")}_${sanitizeFilename(
    conversation.sessionId.slice(0, 8) || "session",
  )}`;
  if (format === "json") {
    downloadBlob(
      new Blob([JSON.stringify(conversation, null, 2)], { type: "application/json;charset=utf-8" }),
      `${base}.json`,
    );
    return `${base}.json`;
  }
  downloadBlob(
    new Blob([formatAsMarkdown(conversation, conversation.category?.trim() || "未分类")], {
      type: "text/markdown;charset=utf-8",
    }),
    `${base}.md`,
  );
  return `${base}.md`;
}

function uniqueName(used: Set<string>, base: string): string {
  let candidate = `${base}.md`;
  let index = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${base}-${index}.md`;
    index += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

async function writeTextFile(directory: DirectoryHandleLike, name: string, text: string): Promise<void> {
  const handle = await directory.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(text);
  await writable.close();
}

function categoryOf(conversation: DeepSeekConversation): string {
  return conversation.category?.trim() || classifyConversation(conversation).category;
}

function relevantSources(
  conversations: DeepSeekConversation[],
  sources: ExportSourceInfo[] = [],
): { sources: ExportSourceInfo[]; provenance: Record<string, string[]> } {
  const exportedIds = new Set(conversations.map((conversation) => conversation.sessionId));
  const kept = sources
    .map((source) => ({
      ...source,
      conversationIds: source.conversationIds.filter((id) => exportedIds.has(id)),
    }))
    .filter((source) => source.conversationIds.length > 0);
  const provenance: Record<string, string[]> = {};
  for (const source of kept) {
    for (const id of source.conversationIds) (provenance[id] ??= []).push(source.id);
  }
  return { sources: kept, provenance };
}

/**
 * 把分类 Markdown 树写入一个已经拿到的目录句柄。拆出来便于用内存目录做单测。
 */
export async function writeDirectory(
  root: DirectoryHandleLike,
  conversations: DeepSeekConversation[],
  onProgress?: ExportProgress,
  sources?: ExportSourceInfo[],
): Promise<void> {
  const total = conversations.length || 1;
  const categories = new Map<string, DeepSeekConversation[]>();
  for (const conversation of conversations) {
    const category = categoryOf(conversation);
    const items = categories.get(category) ?? [];
    items.push(conversation);
    categories.set(category, items);
  }

  const manifest: Array<Record<string, unknown>> = [];
  const sourceInfo = relevantSources(conversations, sources);
  let processed = 0;

  for (const [category, items] of categories) {
    const folderName = sanitizeFilename(category);
    const folder = await root.getDirectoryHandle(folderName, { create: true });
    const used = new Set<string>();

    for (const conversation of items) {
      const base = `${sanitizeFilename(conversation.title || "未命名对话")}_${sanitizeFilename(
        conversation.sessionId.slice(0, 8) || "session",
      )}`;
      const filename = uniqueName(used, base);
      await writeTextFile(folder, filename, formatAsMarkdown(conversation, category));
      manifest.push({
        id: conversation.sessionId,
        title: conversation.title,
        category,
        messageCount: conversation.messages.length,
        path: `${folderName}/${filename}`,
      });
      processed += 1;
      onProgress?.(0.05 + (processed / total) * 0.85, `正在写入 ${category}/${filename}`);
    }
  }

  const now = new Date();
  const categorySummary = Array.from(categories.entries()).map(([name, items]) => ({
    name,
    count: items.length,
  }));

  await writeTextFile(
    root,
    "README.md",
    [
      "# DeepSeek 对话导出",
      "",
      `导出时间: ${now.toLocaleString("zh-CN", { hour12: false })}`,
      `对话总数: ${conversations.length}`,
      `分类数: ${categories.size}`,
      ...(sourceInfo.sources.length ? [`来源数: ${sourceInfo.sources.length}`] : []),
      "",
      "## 分类目录",
      "",
      ...categorySummary.map((item) => `- **${item.name}** — ${item.count} 条对话`),
      "",
      "本文件夹由 AI 记忆中枢在本地生成，未上传任何数据。",
      "data.json 是完整结构化数据，可重新导入网页版继续搜索。",
    ].join("\n"),
  );

  await writeTextFile(
    root,
    "manifest.json",
    JSON.stringify(
      {
        schemaVersion: 2,
        app: "deepseek-organizer",
        generatedAt: now.toISOString(),
        totalConversations: conversations.length,
        totalSources: sourceInfo.sources.length,
        categories: categorySummary,
        sources: sourceInfo.sources,
        conversations: manifest,
        dataFile: "data.json",
      },
      null,
      2,
    ),
  );

  onProgress?.(0.95, "正在写入 data.json…");
  await writeTextFile(
    root,
    "data.json",
    JSON.stringify(
      {
        schemaVersion: 2,
        app: "deepseek-organizer",
        generatedAt: now.toISOString(),
        sources: sourceInfo.sources,
        provenance: sourceInfo.provenance,
        conversations,
      },
      null,
      2,
    ),
  );

  onProgress?.(1, "导出完成");
}

/**
 * 通过 File System Access API 直接写入用户选择的文件夹，效果对齐 Android 的 SAF 导出：
 * 自动按分类建子目录，并写 README / manifest / data.json。
 */
export async function exportToDirectory(
  conversations: DeepSeekConversation[],
  onProgress?: ExportProgress,
  sources?: ExportSourceInfo[],
): Promise<void> {
  const picker = (window as unknown as WindowWithDirectoryPicker).showDirectoryPicker;
  if (!picker) {
    throw new Error("当前浏览器不支持直接写入文件夹，请改用 ZIP 导出（Chrome / Edge 支持文件夹导出）。");
  }

  const root = await picker({ mode: "readwrite" });
  await writeDirectory(root, conversations, onProgress, sources);
}
