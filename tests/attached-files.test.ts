import { describe, expect, it } from "vitest";
import {
  clipFileText,
  composePromptWithFiles,
  MAX_FILE_CHARS,
  pendingFileMeta,
  stripPromptFileBlocks,
  type ClippedFileText,
} from "../src/web/v4/attached-files";
import type { PendingFile } from "../src/web/v4/types";

function pending(overrides: Partial<PendingFile> = {}): PendingFile {
  return {
    key: "file-1",
    name: "回归用文档.md",
    size: 2048,
    text: "# 标题\n\n正文",
    clipped: false,
    chars: 12,
    ...overrides,
  };
}

describe("文件附件", () => {
  it("用户输入在前，每个文件一段带文件名的块", () => {
    const text = composePromptWithFiles("帮我总结", [
      pending({ name: "a.md", text: "第一段" }),
      pending({ name: "b.txt", text: "第二段" }),
    ]);
    expect(text).toBe("帮我总结\n\n【文件：a.md】\n第一段\n\n【文件：b.txt】\n第二段");
  });

  it("只带文件时不留空行，空文件被跳过", () => {
    const text = composePromptWithFiles("   ", [pending({ text: "  " }), pending({ name: "b.md", text: "正文" })]);
    expect(text).toBe("【文件：b.md】\n正文");
  });

  it("超过单文件上限时截断并标记，chars 记的是原文长度", () => {
    const raw = "字".repeat(MAX_FILE_CHARS + 500);
    const clipped: ClippedFileText = clipFileText(raw);
    expect(clipped.clipped).toBe(true);
    expect(clipped.text.length).toBe(MAX_FILE_CHARS);
    expect(clipped.chars).toBe(MAX_FILE_CHARS + 500);
  });

  it("统一换行并去掉 BOM，避免正文里出现 \\r", () => {
    const clipped = clipFileText("﻿第一行\r\n第二行");
    expect(clipped.text).toBe("第一行\n第二行");
    expect(clipped.clipped).toBe(false);
  });

  it("文件条文案带体积、字数与截断提示", () => {
    expect(pendingFileMeta(pending({ size: 2048, chars: 3204 }))).toBe("2.0 KB · 3,204 字");
    expect(pendingFileMeta(pending({ size: 512, chars: 40, clipped: true }))).toBe("512 B · 40 字（已截断）");
  });

  it("气泡正文剥掉文件块，只留用户输入；没有文件块时原样返回", () => {
    const composed = composePromptWithFiles("帮我总结重点", [pending({ name: "a.md", text: "第一段\n第二段" })]);
    expect(stripPromptFileBlocks(composed)).toBe("帮我总结重点");
    expect(stripPromptFileBlocks(composePromptWithFiles("", [pending({ text: "只有附件" })]))).toBe("");
    expect(stripPromptFileBlocks("普通提问")).toBe("普通提问");
  });
});
