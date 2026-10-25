import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import type { DeepSeekConversation } from "../src/types";
import { createEmptyLibrary } from "../src/web/library";
import type { WebDataset } from "../src/web/dataset";
import { buildCategoryMarkdownZip, buildFullBackupZip, readFullBackup } from "../src/web/export-output";

function conversation(overrides: Partial<DeepSeekConversation> = {}): DeepSeekConversation {
  return {
    sessionId: "session-1",
    title: "测试对话",
    messages: [
      { role: "user", content: "你好", createdAt: 1 },
      { role: "assistant", content: "你好，有什么可以帮你？", createdAt: 2 },
    ],
    createdAt: Date.UTC(2026, 8, 15, 8, 0, 0),
    updatedAt: Date.UTC(2026, 8, 15, 9, 0, 0),
    ...overrides,
  };
}

function dataset(conversations: DeepSeekConversation[]): WebDataset {
  return {
    conversations,
    duplicates: 0,
    sources: [
      {
        id: "source-1",
        fileName: "conversations.json",
        importedAt: Date.UTC(2026, 8, 15),
        conversations,
      },
    ],
  };
}

async function readZip(blob: Blob): Promise<JSZip> {
  return JSZip.loadAsync(await blob.arrayBuffer());
}

describe("固定 output 导出 ZIP", () => {
  it("完整备份包含 README/database/manifest，并保留分类与标签", async () => {
    const item = conversation({ title: "带标签的会话" });
    const library = createEmptyLibrary();
    library.meta[item.sessionId] = { category: "编程开发", tags: ["测试"], starred: true };
    const built = await buildFullBackupZip(dataset([item]), library);
    expect(built.fileName).toMatch(/^AIMemory_Backup_\d{4}-\d{2}-\d{2}_\d{4}\.zip$/);
    const zip = await readZip(built.blob);
    expect(zip.file("README.md")).toBeTruthy();
    expect(zip.file("database.json")).toBeTruthy();
    expect(zip.file("manifest.json")).toBeTruthy();
    const database = JSON.parse(await zip.file("database.json")!.async("string"));
    expect(database.conversations[0].title).toBe("带标签的会话");
    expect(database.library.meta[item.sessionId].category).toBe("编程开发");
    expect(database.library.meta[item.sessionId].tags).toEqual(["测试"]);
    const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
    expect(manifest.conversationCount).toBe(1);
    expect(manifest.messageCount).toBe(2);
  });

  it("完整备份可被 readFullBackup 恢复并校验 library", async () => {
    const item = conversation({ title: "可恢复会话" });
    const library = createEmptyLibrary();
    library.meta[item.sessionId] = { category: "学术研究", tags: ["备份"], starred: true };
    const built = await buildFullBackupZip(dataset([item]), library);
    const restored = await readFullBackup(built.blob);
    expect(restored.conversations).toHaveLength(1);
    expect(restored.conversations[0].title).toBe("可恢复会话");
    expect(restored.sourceCount).toBe(1);
    expect((restored.library as typeof library).meta[item.sessionId].category).toBe("学术研究");
    expect((restored.library as typeof library).meta[item.sessionId].tags).toEqual(["备份"]);
  });

  it("非完整备份 ZIP 会明确报错", async () => {
    const zip = new JSZip();
    zip.file("hello.txt", "not a backup");
    const blob = await zip.generateAsync({ type: "blob" });
    await expect(readFullBackup(blob)).rejects.toThrow(/database\.json/);
  });

  it("分类 Markdown 按平台/月份分目录并生成 index.md", async () => {
    const deepseek = conversation({ title: "DeepSeek 对话", platform: "deepseek" });
    const chatgpt = conversation({
      sessionId: "session-2",
      title: "ChatGPT 对话",
      platform: "chatgpt",
      updatedAt: Date.UTC(2026, 9, 1, 9, 0, 0),
    });
    const built = await buildCategoryMarkdownZip([deepseek, chatgpt], "编程开发");
    expect(built.fileName).toMatch(/^Markdown导出_编程开发_\d{4}-\d{2}-\d{2}_\d{4}\.zip$/);
    const zip = await readZip(built.blob);
    const files = Object.keys(zip.files);
    expect(files.some((name) => name.startsWith("DeepSeek/2026-09/"))).toBe(true);
    expect(files.some((name) => name.startsWith("ChatGPT/2026-10/"))).toBe(true);
    expect(files).toContain("index.md");
    const index = await zip.file("index.md")!.async("string");
    expect(index).toContain("DeepSeek 对话");
    expect(index).toContain("ChatGPT 对话");
  });
});
