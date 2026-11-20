import type { PendingFile } from "./types";
import { sliceByCodePoints } from "./text-boundary";

/** 单个文本文件最多带多少字；超出只带前 N 字，提示里说明。 */
export const MAX_FILE_CHARS = 20_000;
/** 一条消息最多带几个文本文件。 */
export const MAX_PENDING_FILES = 4;
/** 多个文件合计上限；再大就先把上下文撑爆了。 */
export const MAX_TOTAL_FILE_CHARS = 60_000;

export interface ClippedFileText {
  text: string;
  clipped: boolean;
  chars: number;
}

/** 按字数上限截断；chars 记录截断前的真实长度。 */
export function clipFileText(raw: string, limit = MAX_FILE_CHARS): ClippedFileText {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/^﻿/, "");
  const chars = normalized.trim().length;
  if (normalized.length <= limit) return { text: normalized, clipped: false, chars };
  return { text: sliceByCodePoints(normalized, limit), clipped: true, chars };
}

/** 发送时的正文：用户输入在前，每个文件一段带文件名的块。 */
export function composePromptWithFiles(text: string, files: PendingFile[]): string {
  const typed = text.trim();
  const blocks = files
    .filter((file) => file.text.trim())
    .map((file) => `${FILE_BLOCK_OPEN}${file.name}】\n${file.text.trim()}`);
  return [typed, ...blocks].filter(Boolean).join("\n\n");
}

/** 文件条上的字数说明：`12 KB · 3,204 字`。 */
export function pendingFileMeta(file: PendingFile): string {
  const size = file.size < 1024 ? `${file.size} B` : `${(file.size / 1024).toFixed(1)} KB`;
  const chars = `${file.chars.toLocaleString("zh-CN")} 字`;
  return `${size} · ${chars}${file.clipped ? "（已截断）" : ""}`;
}

/** 气泡正文只留用户自己打的字：拼进去的文件块以 `【文件：名字】` 开头。 */
export function stripPromptFileBlocks(content: string): string {
  const index = content.indexOf(FILE_BLOCK_OPEN);
  if (index < 0) return content;
  return content.slice(0, index).trim();
}

/** 文件块的开头标记；composePromptWithFiles 用它拼正文，气泡用同一标记剥离。 */
export const FILE_BLOCK_OPEN = "【文件：";
