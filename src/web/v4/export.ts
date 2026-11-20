import { getOutputDir, writeOutputZip } from "../native-storage";
import { openLocalPath } from "../tauri";
import { isTauriRuntime } from "./data";
import { sliceByCodePoints } from "./text-boundary";
import type { UniversalAttachment, UniversalConversation, UniversalMessage } from "./types";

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

/** 单张图片内联上限：超过就不塞进 JSON（避免导出文件无上限膨胀）。 */
const MAX_INLINE_BYTES = 12 * 1024 * 1024;

/** Blob → base64（不依赖 FileReader，Node 单测与浏览器都能用）。 */
async function blobToBase64Bytes(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

/**
 * 导出 JSON 时把图片原图内联进附件（`dataUrl`）。
 * 只带 `key` 的导出换设备后就是死链接——这正是「导出再导入图片空白」的根因。
 * 取不到字节（附件库已清、key 失效）或体积超限时保持原样，导入侧会显示为「原图未随包」。
 */
export async function buildJsonWithAttachments(
  conversation: UniversalConversation,
  load: (key: string) => Promise<Blob | undefined>,
): Promise<string> {
  const messages: typeof conversation.messages = [];
  for (const message of conversation.messages) {
    if (!message.attachments?.length) {
      messages.push(message);
      continue;
    }
    const attachments: UniversalAttachment[] = [];
    for (const attachment of message.attachments) {
      if (attachment.dataUrl || !attachment.key) {
        attachments.push(attachment);
        continue;
      }
      const blob = await load(attachment.key).catch(() => undefined);
      if (!blob || blob.size === 0 || blob.size > MAX_INLINE_BYTES) {
        attachments.push(attachment);
        continue;
      }
      const mime = blob.type || attachment.mime || "application/octet-stream";
      const dataUrl = `data:${mime};base64,${await blobToBase64Bytes(blob)}`;
      attachments.push({ ...attachment, mime, size: attachment.size ?? blob.size, dataUrl });
    }
    messages.push({ ...message, attachments });
  }
  return `${JSON.stringify({ ...conversation, messages }, null, 2)}\n`;
}

/** 附件体积：导出里没有格式化函数可用，避免 0 B / NaN。 */
function formatAttachmentSize(bytes?: number): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * 导出时的附件说明行。此前导出的 Markdown/Word 只有正文，
 * 图片、上传的文件、联网来源全部消失，导出再导入就变成「什么都没有」——
 * 这里至少把「有哪些附件、有没有原图」写进文件，让导出件可读、可核对。
 */
function attachmentLines(message: UniversalMessage): string[] {
  return (message.attachments ?? []).map((attachment) => {
    const size = formatAttachmentSize(attachment.size);
    const state = attachment.key ? "原图可显示" : "原图未随导出包保存";
    return `附件：${attachment.name}${size ? ` · ${size}` : ""} · ${state}`;
  });
}

function sourceLines(message: UniversalMessage): string[] {
  return (message.sources ?? []).map((source) => {
    const site = source.site ? `${source.site} — ` : "";
    return `来源：${site}${source.url}`;
  });
}

export function buildMarkdown(conversation: UniversalConversation): string {
  const title = conversation.title.trim() || "未命名对话";
  const blocks: string[] = [`# ${title}`];
  for (const message of conversation.messages) {
    const label =
      message.role === "user" ? "**User**" : message.role === "assistant" ? "**Assistant**" : "**System**";
    blocks.push(label, "", message.content.trim());
    const thinking = message.thinking?.trim();
    if (thinking) blocks.push("", "> 思考过程", "", ...thinking.split(/\n/).map((line) => `> ${line}`));
    for (const line of [...attachmentLines(message), ...sourceLines(message)]) {
      blocks.push("", `> ${line}`);
    }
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
    const thinking = message.thinking?.trim();
    if (thinking) {
      paragraphs.push(
        new Paragraph({
          spacing: { before: 120, after: 40 },
          children: [new TextRun({ text: "思考过程", bold: true, size: 18 })],
        }),
      );
      for (const line of thinking.split(/\n{2,}/)) {
        const text = line.trim();
        if (!text) continue;
        paragraphs.push(
          new Paragraph({
            spacing: { after: 60 },
            children: [new TextRun({ text, italics: true, size: 18 })],
          }),
        );
      }
    }
    // 附件与来源同样写进 Word，否则导出的文档读不出「这条回答参考了什么、带没带图」。
    for (const line of [...attachmentLines(message), ...sourceLines(message)]) {
      paragraphs.push(
        new Paragraph({
          spacing: { after: 40 },
          children: [new TextRun({ text: line, size: 18, color: "6B7280" })],
        }),
      );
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
  if (format === "json") {
    const { getAttachment } = await import("./db");
    return new Blob([await buildJsonWithAttachments(conversation, async (key) => (await getAttachment(key))?.blob)], {
      type: mimeOf(format),
    });
  }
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
  return sliceByCodePoints(message.content.replace(/\s+/g, " ").trim(), limit);
}
