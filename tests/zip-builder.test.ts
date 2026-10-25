import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { addTextFile, buildZip, sanitizeFilename } from "../src/core/zip-builder";
import type { DeepSeekConversation } from "../src/types";

function makeConversation(overrides: Partial<DeepSeekConversation> = {}): DeepSeekConversation {
  return {
    sessionId: "2d12fcb2-2428-4b91-9a4c-97df1958a0f3",
    title: "接口联调 / 报错",
    createdAt: 1730000000500,
    updatedAt: 1730000100000,
    messages: [
      { role: "user", content: "帮我看看这个 API 报错", createdAt: 1730000001500 },
      { role: "assistant", content: "先检查请求头里的 Authorization", createdAt: 1730000005000 },
    ],
    ...overrides,
  };
}

describe("sanitizeFilename", () => {
  it("替换文件系统非法字符", () => {
    const result = sanitizeFilename('a/b\\c:d*e?f"g<h>i|j');
    expect(result).not.toMatch(/[\\/:*?"<>|]/);
    expect(result).toContain("a_b");
  });

  it("去掉结尾的点与空格，并兜底未命名", () => {
    expect(sanitizeFilename("name...  ")).toBe("name");
    expect(sanitizeFilename("...")).toBe("未命名");
  });

  it("限制长度", () => {
    expect(sanitizeFilename("a".repeat(200)).length).toBe(80);
  });
});

describe("addTextFile", () => {
  it("16KB 分块边界上的 emoji 不会被写成替换字符", async () => {
    const zip = new JSZip();
    // JSZip 按 16384 个 UTF-16 单元分块；让代理对正好跨在边界上。
    const text = "a".repeat(16383) + "🤖" + "b".repeat(100);
    addTextFile(zip, "x.md", text);

    const buffer = await zip.generateAsync({ type: "nodebuffer" });
    const loaded = await JSZip.loadAsync(buffer);
    const restored = await loaded.file("x.md")!.async("string");

    expect(restored).not.toContain("\uFFFD");
    expect(restored).toBe(text);
  });
});

describe("buildZip", () => {
  it("生成分类目录、Markdown、README 与 manifest", async () => {
    const result = await buildZip([
      makeConversation(),
      makeConversation({
        sessionId: "9b0d8669-3ac4-4e56-8f1f-e0fd95738f22",
        title: "论文开题",
        messages: [{ role: "user", content: "论文开题报告怎么写" }],
      }),
    ]);

    expect(result.filename).toMatch(/^deepseek-export-\d{4}-\d{2}-\d{2}\.zip$/);
    expect(result.totalConversations).toBe(2);
    expect(result.categories).toBe(2);

    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
    const names = Object.keys(zip.files).filter((name) => !zip.files[name].dir);

    expect(names).toContain("README.md");
    expect(names).toContain("manifest.json");

    const markdownFiles = names.filter((name) => name.endsWith(".md") && name !== "README.md");
    expect(markdownFiles).toHaveLength(2);
    expect(markdownFiles.some((name) => name.startsWith("编程开发/"))).toBe(true);
    expect(markdownFiles.some((name) => name.startsWith("学术研究/"))).toBe(true);

    const markdown = await zip.file(markdownFiles[0])!.async("string");
    expect(markdown).toContain("# ");
    expect(markdown).toContain("🧑 用户");
    expect(markdown).toContain("🤖 DeepSeek");

    const manifest = JSON.parse(await zip.file("manifest.json")!.async("string")) as {
      schemaVersion: number;
      totalConversations: number;
      categories: Array<{ name: string; count: number }>;
      conversations: Array<{ id: string; path: string }>;
    };
    expect(manifest.schemaVersion).toBe(2);
    expect(manifest.totalConversations).toBe(2);
    expect(manifest.categories).toHaveLength(2);
    expect(manifest.conversations).toHaveLength(2);
    expect(manifest.conversations[0].path).toMatch(/\.md$/);
  });

  it("同名文件自动追加序号，避免互相覆盖", async () => {
    const result = await buildZip([
      makeConversation({ sessionId: "abcdefgh-1", title: "重复标题" }),
      makeConversation({ sessionId: "abcdefgh-2", title: "重复标题" }),
    ]);

    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
    const markdownFiles = Object.keys(zip.files).filter(
      (name) => name.endsWith(".md") && name !== "README.md"
    );

    expect(markdownFiles).toHaveLength(2);
    expect(markdownFiles.some((name) => name.endsWith("-2.md"))).toBe(true);
  });

  it("导出 data.json 时写入来源与 provenance，重新导入可还原来源", async () => {
    const first = makeConversation();
    const second = makeConversation({
      sessionId: "9b0d8669-3ac4-4e56-8f1f-e0fd95738f22",
      title: "论文开题",
      messages: [{ role: "user", content: "论文开题报告怎么写" }],
    });
    const result = await buildZip(
      [first, second],
      undefined,
      {
        sources: [
          {
            id: "source-a",
            fileName: "conversations-2025.json",
            importedAt: 1730000000000,
            conversationIds: [first.sessionId],
          },
          {
            id: "source-b",
            fileName: "conversations-2026.json",
            importedAt: 1740000000000,
            conversationIds: [second.sessionId],
          },
        ],
      },
    );

    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
    const manifest = JSON.parse(await zip.file("manifest.json")!.async("string")) as {
      totalSources: number;
      sources: Array<{ id: string; fileName: string }>;
    };
    const data = JSON.parse(await zip.file("data.json")!.async("string")) as {
      schemaVersion: number;
      sources: Array<{ id: string; conversationIds: string[] }>;
      provenance: Record<string, string[]>;
    };

    expect(manifest.totalSources).toBe(2);
    expect(manifest.sources.map((source) => source.fileName)).toEqual([
      "conversations-2025.json",
      "conversations-2026.json",
    ]);
    expect(data.schemaVersion).toBe(2);
    expect(data.sources).toHaveLength(2);
    expect(data.provenance[first.sessionId]).toEqual(["source-a"]);
    expect(data.provenance[second.sessionId]).toEqual(["source-b"]);
  });
});
