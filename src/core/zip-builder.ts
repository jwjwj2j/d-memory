import JSZip from "jszip";
import type { DeepSeekConversation } from "../types";
import { classifyConversation } from "./classifier-rules";

/**
 * 纯 ZIP 构建逻辑：不触碰 browser.* / DOM，可在 Popup 和 Node 单测中运行。
 */

export interface ZipProgress {
  (ratio: number, text: string): void;
}

export interface ZipBuildResult {
  blob: Blob;
  filename: string;
  totalConversations: number;
  categories: number;
}

/** 导出时附带来源信息；核心层只依赖这个最小结构，避免依赖网页端类型。 */
export interface ExportSourceInfo {
  id: string;
  fileName: string;
  importedAt: number;
  sourceSize?: number;
  skipped?: number;
  conversationIds: string[];
}

export interface ZipExportOptions {
  sources?: ExportSourceInfo[];
  /** 是否写入思考过程，默认 true。 */
  includeThinking?: boolean;
  /** 是否写入创建/更新/消息时间，默认 true。 */
  includeTimestamps?: boolean;
}

export interface MarkdownOptions {
  includeThinking?: boolean;
  includeTimestamps?: boolean;
}

const ROLE_LABELS: Record<string, string> = {
  user: "🧑 用户",
  assistant: "🤖 DeepSeek",
  system: "⚙️ 系统",
  other: "💬 其他",
};

/**
 * 以 UTF-8 字节写入文本。
 *
 * 不能直接传 string：JSZip 会按 16KB 分块做 utf8encode，如果代理对（emoji）
 * 恰好跨在分块边界上，两半会各自变成 U+FFFD。先编码成 Uint8Array 再以
 * binary 写入，分块发生在字节层，不会切断字符。
 */
export function addTextFile(zip: JSZip, path: string, text: string): void {
  zip.file(path, new TextEncoder().encode(text), { binary: true });
}

/** 格式化时间戳（毫秒），带秒级兼容 */
export function formatTimestamp(timestamp?: number): string {
  if (!timestamp) return "";
  const ms = timestamp < 1e12 ? timestamp * 1000 : timestamp;
  try {
    return new Date(ms).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return String(timestamp);
  }
}

/** 格式化文件大小 */
function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 清洗文件名：去掉文件系统非法字符，避免 Windows / Android 写入失败 */
export function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 80)
    .trim();
  return cleaned || "未命名";
}

/** 单条对话 → Markdown */
export function formatAsMarkdown(
  conversation: DeepSeekConversation,
  category?: string,
  options: MarkdownOptions = {},
): string {
  const includeThinking = options.includeThinking !== false;
  const includeTimestamps = options.includeTimestamps !== false;
  const lines: string[] = [];
  lines.push(`# ${(conversation.title || "未命名对话").replace(/\s+/g, " ").trim()}`);
  lines.push("");

  const meta: string[] = [`- 会话 ID: ${conversation.sessionId}`];
  if (category) meta.push(`- 分类: ${category}`);
  if (includeTimestamps) {
    if (conversation.createdAt) meta.push(`- 创建时间: ${formatTimestamp(conversation.createdAt)}`);
    if (conversation.updatedAt) meta.push(`- 更新时间: ${formatTimestamp(conversation.updatedAt)}`);
  }
  meta.push(`- 消息数: ${conversation.messages.length}`);
  lines.push(meta.join("\n"));
  lines.push("");
  lines.push("---");
  lines.push("");

  for (const message of conversation.messages) {
    const label = ROLE_LABELS[message.role] ?? ROLE_LABELS.other;
    const time = includeTimestamps ? formatTimestamp(message.createdAt) : "";
    lines.push(`## ${label}${time ? ` · ${time}` : ""}`);
    lines.push("");

    if (message.thinking && includeThinking) {
      lines.push("<details>");
      lines.push("<summary>思考过程</summary>");
      lines.push("");
      lines.push(message.thinking);
      lines.push("");
      lines.push("</details>");
      lines.push("");
    }

    if (message.content) {
      lines.push(message.content);
      lines.push("");
    }

    if (message.sources && message.sources.length > 0) {
      lines.push("**参考来源**");
      lines.push("");
      for (const source of message.sources) {
        const title = source.title.replace(/[\[\]]/g, "").trim() || source.url;
        lines.push(`- [${title}](${source.url})`);
      }
      lines.push("");
    }

    if (message.attachments && message.attachments.length > 0) {
      lines.push("**附件**");
      lines.push("");
      for (const attachment of message.attachments) {
        const size = attachment.size ? ` (${formatFileSize(attachment.size)})` : "";
        lines.push(`- ${attachment.name}${size}`);
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}

function uniqueFilename(used: Set<string>, base: string): string {
  let candidate = `${base}.md`;
  let index = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${base}-${index}.md`;
    index += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function dateStamp(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * 生成分类目录 + Markdown + manifest.json 的 ZIP。
 */
export async function buildZip(
  conversations: DeepSeekConversation[],
  onProgress?: ZipProgress,
  options: ZipExportOptions = {}
): Promise<ZipBuildResult> {
  onProgress?.(0.05, "正在分类对话…");

  const exportedIds = new Set(conversations.map((conversation) => conversation.sessionId));
  const sources: ExportSourceInfo[] = (options.sources ?? [])
    .map((source) => ({
      ...source,
      conversationIds: source.conversationIds.filter((id) => exportedIds.has(id)),
    }))
    .filter((source) => source.conversationIds.length > 0);
  const provenance: Record<string, string[]> = {};
  for (const source of sources) {
    for (const id of source.conversationIds) {
      (provenance[id] ??= []).push(source.id);
    }
  }

  // 优先使用 conversation.category（网页端手动调整过），否则现场分类。
  const grouped = new Map<string, DeepSeekConversation[]>();
  for (const conversation of conversations) {
    const category = conversation.category?.trim() || classifyConversation(conversation).category;
    const items = grouped.get(category) ?? [];
    items.push(conversation);
    grouped.set(category, items);
  }
  const zip = new JSZip();
  const total = conversations.length || 1;
  let processed = 0;

  onProgress?.(0.12, `分类完成，共 ${grouped.size} 个类别`);

  const manifestConversations: Array<Record<string, unknown>> = [];

  for (const [category, items] of grouped.entries()) {
    const folder = zip.folder(sanitizeFilename(category)) ?? zip;
    const used = new Set<string>();

    for (const conversation of items) {
      const base = `${sanitizeFilename(conversation.title || "未命名对话")}_${sanitizeFilename(
        conversation.sessionId.slice(0, 8) || "session"
      )}`;
      const filename = uniqueFilename(used, base);
      addTextFile(
        folder,
        filename,
        formatAsMarkdown(conversation, category, {
          includeThinking: options.includeThinking !== false,
          includeTimestamps: options.includeTimestamps !== false,
        }),
      );

      manifestConversations.push({
        id: conversation.sessionId,
        title: conversation.title,
        category,
        messageCount: conversation.messages.length,
        createdAt: conversation.createdAt ?? null,
        updatedAt: conversation.updatedAt ?? null,
        path: `${sanitizeFilename(category)}/${filename}`,
      });

      processed += 1;
      onProgress?.(0.12 + (processed / total) * 0.55, `正在生成 ${category}/${filename}`);
    }
  }

  const now = new Date();
  const categorySummary = Array.from(grouped.entries()).map(([name, items]) => ({
    name,
    count: items.length,
  }));

  const readmeLines = [
    "# DeepSeek 对话导出",
    "",
    `导出时间: ${now.toLocaleString("zh-CN", { hour12: false })}`,
    `对话总数: ${conversations.length}`,
    `分类数: ${grouped.size}`,
    ...(sources.length ? [`来源数: ${sources.length}`] : []),
    "",
    "## 分类目录",
    "",
    ...categorySummary.map((item) => `- **${item.name}** — ${item.count} 条对话`),
    "",
    "## 说明",
    "",
    "本压缩包由 AI 记忆中枢在浏览器本地生成，未上传任何数据。",
    "manifest.json 内含机器可读的索引；data.json 是完整结构化数据，",
    "可在电脑端网页版重新导入，保留消息全文和手动分类，无需再次解析。",
  ];
  addTextFile(zip, "README.md", readmeLines.join("\n"));

  addTextFile(
    zip,
    "manifest.json",
    JSON.stringify(
      {
        schemaVersion: 2,
        app: "deepseek-organizer",
        generatedAt: now.toISOString(),
        totalConversations: conversations.length,
        totalSources: sources.length,
        categories: categorySummary,
        sources,
        conversations: manifestConversations,
        dataFile: "data.json",
      },
      null,
      2
    )
  );

  // 完整规范化数据：供网页端重新导入 / Android 端全文搜索。
  // 这是有意的冗余（Markdown 面向阅读，data.json 面向再处理）。
  addTextFile(
    zip,
    "data.json",
    JSON.stringify(
      {
        schemaVersion: 2,
        app: "deepseek-organizer",
        generatedAt: now.toISOString(),
        sources,
        provenance,
        conversations,
      },
      null,
      2
    )
  );

  onProgress?.(0.7, "正在打包 ZIP…");
  const blob = await zip.generateAsync(
    { type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } },
    (metadata) => {
      onProgress?.(0.7 + (metadata.percent / 100) * 0.28, `压缩中 ${metadata.percent.toFixed(0)}%`);
    }
  );

  onProgress?.(1, "ZIP 生成完成");
  return {
    blob,
    filename: `deepseek-export-${dateStamp(now)}.zip`,
    totalConversations: conversations.length,
    categories: grouped.size,
  };
}
