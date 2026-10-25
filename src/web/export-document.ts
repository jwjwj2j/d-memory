import type { DeepSeekConversation, DeepSeekMessage } from "../types";
import { buildZip, formatTimestamp, sanitizeFilename, type ExportSourceInfo } from "../core/zip-builder";
import { escapeHtml } from "./html";
import { renderMarkdown } from "./markdown";
import { downloadBlob } from "./export";
import { saveNativeFile } from "./tauri";

export interface DocumentExportOptions {
  includeThinking: boolean;
  includeTimestamps: boolean;
}

export type BatchExportFormat = "zip" | "doc";

const ROLE_LABELS: Record<string, string> = {
  user: "用户",
  assistant: "DeepSeek",
  system: "系统",
  other: "其他",
};

function roleLabel(role: DeepSeekMessage["role"]): string {
  return ROLE_LABELS[role] ?? ROLE_LABELS.other;
}

function messageHtml(message: DeepSeekMessage, options: DocumentExportOptions): string {
  const time =
    options.includeTimestamps && message.createdAt
      ? `<span class="doc-time">${escapeHtml(formatTimestamp(message.createdAt))}</span>`
      : "";
  const thinking =
    options.includeThinking && message.thinking?.trim()
      ? `<div class="doc-thinking"><div class="doc-thinking-label">思考过程</div>${renderMarkdown(message.thinking.trim())}</div>`
      : "";
  const content = message.content?.trim();
  const sources = (message.sources ?? []).filter((source) => /^https?:\/\//i.test(source.url));
  const sourceHtml = sources.length
    ? `<div class="doc-sources"><strong>参考来源</strong><ul>${sources
        .map((source) => `<li><a href="${escapeHtml(source.url)}">${escapeHtml(source.title || source.url)}</a></li>`)
        .join("")}</ul></div>`
    : "";
  return `<section class="doc-message doc-message-${message.role}">
    <div class="doc-message-head"><strong>${escapeHtml(roleLabel(message.role))}</strong>${time}</div>
    ${thinking}
    <div class="doc-message-body">${content ? renderMarkdown(content) : `<p class="doc-muted">（无正文）</p>`}</div>
    ${sourceHtml}
  </section>`;
}

function conversationHtml(conversation: DeepSeekConversation, options: DocumentExportOptions): string {
  const metadata: string[] = [];
  if (options.includeTimestamps) {
    if (conversation.createdAt) metadata.push(`创建 ${escapeHtml(formatTimestamp(conversation.createdAt))}`);
    if (conversation.updatedAt) metadata.push(`更新 ${escapeHtml(formatTimestamp(conversation.updatedAt))}`);
  }
  metadata.push(`${conversation.messages.length.toLocaleString()} 条消息`);
  return `<article class="doc-conversation">
    <h1>${escapeHtml(conversation.title || "未命名对话")}</h1>
    <p class="doc-meta">${metadata.join(" · ")}</p>
    ${conversation.messages.map((message) => messageHtml(message, options)).join("")}
  </article>`;
}

export function buildDocumentHtml(
  conversations: DeepSeekConversation[],
  options: DocumentExportOptions,
): string {
  const generatedAt = new Date().toLocaleString("zh-CN");
  const body = conversations.map((conversation) => conversationHtml(conversation, options)).join("");
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>AI 记忆中枢 · 导出文档</title>
<style>
  @page { size: A4; margin: 24mm 16mm 20mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    color: #172033;
    font-family: "Noto Sans SC", "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
    font-size: 12.5pt;
    line-height: 1.78;
  }
  .print-header {
    position: fixed; top: -17mm; left: 0; right: 0;
    display: flex; justify-content: space-between;
    border-bottom: 1px solid #d8e0ef; padding-bottom: 2mm;
    color: #6b7a93; font-size: 8.5pt;
  }
  .print-footer {
    position: fixed; bottom: -15mm; left: 0; right: 0;
    display: flex; justify-content: space-between;
    border-top: 1px solid #d8e0ef; padding-top: 2mm;
    color: #7b879d; font-size: 8pt;
  }
  .doc-conversation { page-break-after: always; }
  .doc-conversation:last-child { page-break-after: auto; }
  .doc-conversation > h1 {
    margin: 0 0 2mm; padding-bottom: 2mm;
    border-bottom: 2px solid #3150d8;
    font-size: 21pt; line-height: 1.3;
  }
  .doc-meta { margin: 0 0 6mm; color: #6b7a93; font-size: 9pt; }
  .doc-message { margin: 0 0 6mm; padding: 3mm 4mm; border-radius: 3mm; page-break-inside: auto; }
  .doc-message-user { background: #f2f6ff; border-left: 3px solid #3150d8; }
  .doc-message-assistant { background: #f7f9fc; border-left: 3px solid #9aa9c2; }
  .doc-message-head { display: flex; justify-content: space-between; color: #52637e; font-size: 9pt; margin-bottom: 2mm; }
  .doc-time { color: #7b879d; font-size: 8.5pt; }
  .doc-message-body > :first-child { margin-top: 0; }
  .doc-message-body > :last-child { margin-bottom: 0; }
  .doc-message-body p { margin: 0 0 .7em; }
  .doc-message-body pre {
    overflow-wrap: anywhere; white-space: pre-wrap;
    background: #f4f6fa; border: 1px solid #e2e8f0; border-radius: 2mm;
    padding: 2.5mm; font-size: 9pt; line-height: 1.55;
  }
  .doc-message-body code { font-family: "Cascadia Code", Consolas, monospace; font-size: .92em; }
  .doc-message-body blockquote { margin: .6em 0; padding-left: 3mm; border-left: 2px solid #c7d2fe; color: #52637e; }
  .doc-thinking { margin: 0 0 3mm; padding: 2.5mm; background: #fffaf0; border: 1px dashed #e7c98c; border-radius: 2mm; color: #6b5a3c; font-size: 10pt; }
  .doc-thinking-label { margin-bottom: 1mm; font-weight: 700; color: #9a6b14; }
  .doc-sources { margin-top: 2mm; font-size: 9pt; color: #52637e; }
  .doc-sources ul { margin: 1mm 0 0; padding-left: 5mm; }
  .doc-sources a { color: #3150d8; text-decoration: none; }
  .doc-muted { color: #8a97ab; }
  img { max-width: 100%; }
</style>
</head>
<body>
  <div class="print-header"><span>AI 记忆中枢 · 离线导出</span><span>${escapeHtml(generatedAt)}</span></div>
  <div class="print-footer"><span>由 AI 记忆中枢生成 · 本文件仅保存在本机</span><span>AI Memory Hub</span></div>
  ${body}
</body>
</html>`;
}

export function buildWordDocument(conversations: DeepSeekConversation[], options: DocumentExportOptions): Blob {
  const html = buildDocumentHtml(conversations, options);
  const wordHtml = html
    .replace(
      "<html lang=\"zh-CN\">",
      '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40" lang="zh-CN">',
    )
    .replace(
      "<head>",
      `<head>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->`,
    );
  return new Blob(["\ufeff", wordHtml], { type: "application/msword;charset=utf-8" });
}


function documentBaseName(conversations: DeepSeekConversation[]): string {
  if (conversations.length === 1) {
    return sanitizeFilename(conversations[0].title || "对话");
  }
  return `DeepSeek对话导出_${new Date().toISOString().slice(0, 10)}`;
}

export interface BatchFileResult {
  filename: string;
  bytes: number;
  cancelled: boolean;
  native: boolean;
}

export async function exportSelectedZip(
  conversations: DeepSeekConversation[],
  options: DocumentExportOptions,
  sources: ExportSourceInfo[],
  onProgress?: (ratio: number, text: string) => void,
): Promise<BatchFileResult> {
  const result = await buildZip(conversations, onProgress, {
    sources,
    includeThinking: options.includeThinking,
    includeTimestamps: options.includeTimestamps,
  });
  const bytes = new Uint8Array(await result.blob.arrayBuffer());
  const outcome = await saveNativeFile(bytes, result.filename, [{ name: "ZIP 压缩包", extensions: ["zip"] }]);
  if (outcome === "saved") {
    return { filename: result.filename, bytes: bytes.byteLength, cancelled: false, native: true };
  }
  if (outcome === "cancelled") {
    return { filename: result.filename, bytes: bytes.byteLength, cancelled: true, native: true };
  }
  downloadBlob(result.blob, result.filename);
  return { filename: result.filename, bytes: bytes.byteLength, cancelled: false, native: false };
}

export async function exportSelectedWord(
  conversations: DeepSeekConversation[],
  options: DocumentExportOptions,
): Promise<BatchFileResult> {
  const blob = buildWordDocument(conversations, options);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const filename = `${documentBaseName(conversations)}.doc`;
  const outcome = await saveNativeFile(bytes, filename, [{ name: "Word 文档", extensions: ["doc"] }]);
  if (outcome === "saved") return { filename, bytes: bytes.byteLength, cancelled: false, native: true };
  if (outcome === "cancelled") return { filename, bytes: bytes.byteLength, cancelled: true, native: true };
  downloadBlob(blob, filename);
  return { filename, bytes: bytes.byteLength, cancelled: false, native: false };
}
