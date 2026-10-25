import { describe, expect, it } from "vitest";
import type { DeepSeekConversation } from "../src/types";
import { writeDirectory, type DirectoryHandleLike } from "../src/web/export";

/** 内存目录，模拟 File System Access API 的目录/文件句柄。 */
class MemoryDirectory implements DirectoryHandleLike {
  readonly directories = new Map<string, MemoryDirectory>();
  readonly files = new Map<string, string>();

  constructor(readonly name: string) {}

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<MemoryDirectory> {
    const existing = this.directories.get(name);
    if (existing) return existing;
    if (!options?.create) throw new Error(`目录不存在: ${name}`);
    const created = new MemoryDirectory(name);
    this.directories.set(name, created);
    return created;
  }

  async getFileHandle(name: string, options?: { create?: boolean }) {
    if (!this.files.has(name) && !options?.create) throw new Error(`文件不存在: ${name}`);
    if (!this.files.has(name)) this.files.set(name, "");
    const files = this.files;
    return {
      async createWritable() {
        let buffer = "";
        return {
          async write(data: string | Uint8Array) {
            buffer += typeof data === "string" ? data : new TextDecoder().decode(data);
          },
          async close() {
            files.set(name, buffer);
          },
        };
      },
    };
  }
}

const conversations: DeepSeekConversation[] = [
  {
    sessionId: "aaaaaaaa-1111-2222-3333-444444444444",
    title: "学习/计划: 第一课",
    category: "学习教育",
    messages: [
      { role: "user", content: "帮我制定学习计划" },
      { role: "assistant", content: "好的", thinking: "先拆成周计划" },
    ],
  },
  {
    sessionId: "bbbbbbbb-1111-2222-3333-444444444444",
    title: "写一个函数",
    messages: [
      { role: "user", content: "帮我写一段 Python 代码" },
      { role: "assistant", content: "可以" },
    ],
  },
];

describe("writeDirectory（文件夹导出）", () => {
  it("按分类建目录并写入 Markdown、README、manifest、data.json", async () => {
    const root = new MemoryDirectory("root");
    const progress: number[] = [];
    await writeDirectory(root, conversations, (ratio) => progress.push(ratio));

    expect([...root.directories.keys()].sort()).toEqual(["学习教育", "编程开发"]);
    expect([...root.files.keys()].sort()).toEqual(["README.md", "data.json", "manifest.json"]);

    const learning = root.directories.get("学习教育")!;
    expect([...learning.files.keys()]).toHaveLength(1);
    const markdown = [...learning.files.values()][0];
    expect(markdown).toContain("# 学习/计划: 第一课");
    expect(markdown).toContain("先拆成周计划");
    expect(markdown).toContain("帮我制定学习计划");

    const manifest = JSON.parse(root.files.get("manifest.json")!);
    expect(manifest.totalConversations).toBe(2);
    expect(manifest.dataFile).toBe("data.json");
    expect(manifest.categories).toEqual(
      expect.arrayContaining([
        { name: "学习教育", count: 1 },
        { name: "编程开发", count: 1 },
      ]),
    );
    expect(manifest.conversations[0].path).toMatch(/\.md$/);

    const data = JSON.parse(root.files.get("data.json")!);
    expect(data.conversations).toHaveLength(2);
    expect(data.conversations[0].category).toBe("学习教育");

    // 文件名里的 / 和 : 已被清理
    expect([...learning.files.keys()][0]).not.toMatch(/[\\/:*?"<>|]/);
    expect(progress.at(-1)).toBe(1);
  });

  it("同名对话会追加序号，不覆盖已有文件", async () => {
    const root = new MemoryDirectory("root");
    const sameTitle: DeepSeekConversation[] = [
      { ...conversations[1], sessionId: "11111111-0000-0000-0000-000000000000" },
      { ...conversations[1], sessionId: "22222222-0000-0000-0000-000000000000" },
    ];
    await writeDirectory(root, sameTitle);
    const files = [...root.directories.get("编程开发")!.files.keys()];
    expect(files).toHaveLength(2);
    expect(new Set(files).size).toBe(2);
  });
});
