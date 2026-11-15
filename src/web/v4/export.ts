import { getOutputDir, writeOutputZip } from "../native-storage";
import { openLocalPath } from "../tauri";
import { isTauriRuntime } from "./data";
import type { UniversalConversation, UniversalMessage } from "./types";

/** 单篇导出支持的三种格式。 */
export type ExportFormat = "json" | "markdown" | "word";
export type ExportFormatChoice = ExportFormat | "all";

export const EXPORT_EXTENSIONS: Record<ExportFormat, string> = {
  json: "json",
  markdown: "md",
  word: "docx",
};

export const EXPORT_LABELS: Record<ExportFormat, string> = {
  json: "JSON",
  markdown: "Markdown",
  word: "Word",
};

const WINDOWS_ILLEGAL = /[\\/:*?"<>|\u0000-\u001f]/g;
const MAX_TITLE_CP = 80;

/**
 * 文件标题安全化：去掉 Windows 非法字符与首尾空格，超长按字符截断 80，
 * 空标题回退 untitled。
 */
export function sanitizeFileName(title: string): string {
  const cleaned = (title ?? "")
    .replace(WINDOWS_ILLEGAL, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "untitled";
  const truncated = Array.from(cleaned).slice(0, MAX_TITLE_CP).join("").trim();
  return truncated || "untitled";
}

/** `YYYYMMDD_HHmm`，用于文件名。 */
export function exportStamp(date: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}`;
}

export function exportFileName(title: string, format: ExportFormat, stamp = exportStamp()): string {
  return `${sanitizeFileName(title)}_${stamp}.${EXPORT_EXTENSIONS[format]}`;
}

/* ------------------------------- 内容构建 ------------------------------- */

export function buildJson(conversation: UniversalConversation): string {
  return `${JSON.stringify(conversation, null, 2)}\n`;
}

export function buildMarkdown(conversation: UniversalConversation): string {
  const title = conversation.title.trim() || "未命名对话";
  const blocks: string[] = [`# ${title}`];
  for (const message of conversation.messages) {
    const label =
      message.role === "user" ? "**User**" : message.role === "assistant" ? "**Assistant**" : "**System**";
    blocks.push(label, "", message.content.trim());
  }
  return `${blocks.join("\n\n").trimEnd()}\n`;
}

export interface ContentSegment {
  code: boolean;
  lang: string;
  text: string;
}

/** 把 Markdown 内容拆成「普通文本 / 代码块」，供 Word 导出分配样式。 */
export function splitCodeFences(content: string): ContentSegment[] {
  const segments: ContentSegment[] = [];
  const pattern = /```([^\n`]*)\n([\s\S]*?)```/g;
  let cursor = 0;
  let match = pattern.exec(content);
  while (match) {
    if (match.index > cursor) {
      segments.push({ code: false, lang: "", text: content.slice(cursor, match.index) });
    }
    segments.push({ code: true, lang: match[1].trim(), text: match[2] });
    cursor = pattern.lastIndex;
    match = pattern.exec(content);
  }
  if (cursor < content.length) {
    segments.push({ code: false, lang: "", text: content.slice(cursor) });
  }
  return segments;
}

/** Word：一级标题 + 用户加粗/浅色底 + AI 正常段落 + 代码等宽字体。 */
async function buildDocxBlob(conversation: UniversalConversation): Promise<Blob> {
  // 按需加载，避免把 docx 打进首屏包。
  const docx = await import("docx");
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, ShadingType } = docx;
  const paragraphs: InstanceType<typeof Paragraph>[] = [];
  const title = conversation.title.trim() || "未命名对话";
  paragraphs.push(new Paragraph({ text: title, heading: HeadingLevel.HEADING_1 }));

  for (const message of conversation.messages) {
    const label =
      message.role === "user" ? "User" : message.role === "assistant" ? "Assistant" : "System";
    paragraphs.push(
      new Paragraph({
        spacing: { before: 200, after: 80 },
        children: [new TextRun({ text: label, bold: true, size: 20 })],
      }),
    );
    const segments = splitCodeFences(message.content.trim()) as ContentSegment[];
    if (segments.length === 0) segments.push({ code: false, lang: "", text: "" });
    for (const segment of segments) {
      if (segment.code) {
        paragraphs.push(
          new Paragraph({
            spacing: { before: 60, after: 120 },
            shading: { type: ShadingType.CLEAR, fill: "F2F4F7" },
            children: [new TextRun({ text: segment.text.replace(/\n$/, ""), font: "Consolas", size: 18 })],
          }),
        );
        continue;
      }
      const text = segment.text.trim();
      if (!text) continue;
      for (const line of text.split(/\n{2,}/)) {
        paragraphs.push(
          new Paragraph({
            spacing: { after: 80 },
            shading:
              message.role === "user" ? { type: ShadingType.CLEAR, fill: "EEF3F8" } : undefined,
            children: [new TextRun({ text: line.trim(), bold: message.role === "user", size: 21 })],
          }),
        );
      }
    }
  }

  const doc = new Document({ sections: [{ children: paragraphs }] });
  return Packer.toBlob(doc);
}

function mimeOf(format: ExportFormat): string {
  if (format === "json") return "application/json;charset=utf-8";
  if (format === "markdown") return "text/markdown;charset=utf-8";
  return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
}

export async function buildExportBlob(
  conversation: UniversalConversation,
  format: ExportFormat,
): Promise<Blob> {
  if (format === "json") return new Blob([buildJson(conversation)], { type: mimeOf(format) });
  if (format === "markdown") return new Blob([buildMarkdown(conversation)], { type: mimeOf(format) });
  return buildDocxBlob(conversation);
}

/* ------------------------------- 写盘/打开目录 ------------------------------- */

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("读取导出数据失败"));
    reader.readAsDataURL(blob);
  });
}

function downloadInBrowser(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * 桌面端写入 `<数据根目录>/output/`（Rust 侧会 create_dir_all 并原子替换），
 * 浏览器端退化为普通下载。
 */
export async function saveExportFile(fileName: string, blob: Blob): Promise<string | null> {
  if (!isTauriRuntime()) {
    downloadInBrowser(fileName, blob);
    return null;
  }
  const base64 = await blobToBase64(blob);
  return writeOutputZip(fileName, base64);
}

/** 打开 `<数据根目录>/output/`；目录不存在时 Rust 会先创建。 */
export async function openOutputFolder(): Promise<string | null> {
  const dir = await getOutputDir();
  if (!dir) throw new Error("读取输出目录失败");
  if (isTauriRuntime()) await openLocalPath(dir);
  return dir;
}

/* ------------------------------- 批量导出 ------------------------------- */

export interface ExportFailure {
  title: string;
  format: ExportFormat;
  reason: string;
}

export interface ExportResult {
  success: number;
  failures: ExportFailure[];
  paths: string[];
}

function resolveFormats(choice: ExportFormatChoice): ExportFormat[] {
  return choice === "all" ? ["json", "markdown", "word"] : [choice];
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return String(error);
}

/**
 * 导出若干对话：
 * - 单篇单格式 → 直接写一个文件；
 * - 多篇或多格式 → 打进 `<批次>_<YYYYMMDD_HHmm>.zip`，内含每个文件 + manifest.json + index.md。
 * 单个文件失败不中断整批，失败项逐个记录。
 */
export async function exportConversations(
  items: UniversalConversation[],
  choice: ExportFormatChoice,
  batchLabel = "批量导出",
): Promise<ExportResult> {
  const stamp = exportStamp();
  const formats = resolveFormats(choice);
  const failures: ExportFailure[] = [];
  const paths: string[] = [];

  if (items.length === 1 && formats.length === 1) {
    const conversation = items[0];
    const format = formats[0];
    const fileName = exportFileName(conversation.title, format, stamp);
    try {
      const blob = await buildExportBlob(conversation, format);
      const path = await saveExportFile(fileName, blob);
      if (path) paths.push(path);
      return { success: 1, failures, paths };
    } catch (error) {
      failures.push({ title: conversation.title, format, reason: describeError(error) });
      return { success: 0, failures, paths };
    }
  }

  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const used = new Set<string>();
  const manifest: Array<{ id: string; title: string; createdAt: number; files: string[] }> = [];
  const unique = (base: string, ext: string): string => {
    let candidate = `${base}.${ext}`;
    let index = 2;
    while (used.has(candidate.toLowerCase())) {
      candidate = `${base}-${index}.${ext}`;
      index += 1;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  };

  let success = 0;
  for (const conversation of items) {
    const base = sanitizeFileName(conversation.title);
    const files: string[] = [];
    for (const format of formats) {
      try {
        const blob = await buildExportBlob(conversation, format);
        const fileName = unique(base, EXPORT_EXTENSIONS[format]);
        zip.file(fileName, await blob.arrayBuffer());
        files.push(fileName);
        success += 1;
      } catch (error) {
        failures.push({ title: conversation.title, format, reason: describeError(error) });
      }
    }
    if (files.length > 0) {
      manifest.push({ id: conversation.id, title: conversation.title, createdAt: conversation.createdAt, files });
    }
  }

  if (manifest.length === 0) return { success: 0, failures, paths };

  zip.file("manifest.json", JSON.stringify({ exportedAt: new Date().toISOString(), conversations: manifest }, null, 2));
  const indexMd = [
    "# 导出清单",
    "",
    `导出时间：${new Date().toLocaleString("zh-CN")}`,
    "",
    ...manifest.map((entry) => {
      const title = entry.title.trim() || "未命名对话";
      return `- ${title}\n${entry.files.map((file) => `  - \`${file}\``).join("\n")}`;
    }),
    "",
  ].join("\n");
  zip.file("index.md", indexMd);

  const zipName = `${sanitizeFileName(batchLabel)}_${stamp}.zip`;
  try {
    const bytes = await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
    const path = await saveExportFile(zipName, new Blob([bytes], { type: "application/zip" }));
    if (path) paths.push(path);
  } catch (error) {
    failures.push({ title: zipName, format: formats[0], reason: describeError(error) });
    return { success: 0, failures, paths };
  }
  return { success, failures, paths };
}

/** 给 UI 用的一句话结果。 */
export function summarizeExportResult(result: ExportResult): string {
  if (result.failures.length === 0) return `成功 ${result.success} 个`;
  const reason = result.failures[0]?.reason ?? "未知错误";
  return `成功 ${result.success} 个，失败 ${result.failures.length} 个（${reason}）`;
}

/** 消息正文按行截断，给 manifest/摘要用。 */
export function firstLinePreview(message: UniversalMessage, limit = 60): string {
  return message.content.replace(/\s+/g, " ").trim().slice(0, limit);
}
