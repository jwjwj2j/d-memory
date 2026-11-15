import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { importDatasetFile, sniffJsonAdapter } from "../src/web/dataset";
import type { ImportedAttachment } from "../src/web/dataset";
import {
  importHistoryFile,
  IMPORT_FORMAT_ERROR_TEXT,
  mergeImportedConversations,
} from "../src/web/v4/import";
import type { UniversalConversation } from "../src/web/v4/types";

function jsonFile(name: string, value: unknown): File {
  return new File([JSON.stringify(value)], name, { type: "application/json" });
}

async function zipFile(
  name: string,
  entries: Record<string, unknown>,
  type = "application/zip",
): Promise<File> {
  const zip = new JSZip();
  for (const [path, value] of Object.entries(entries)) {
    if (value instanceof Uint8Array || typeof value === "string") {
      zip.file(path, value);
    } else {
      zip.file(path, JSON.stringify(value));
    }
  }
  const bytes = await zip.generateAsync({ type: "uint8array" });
  return new File([bytes.buffer as ArrayBuffer], name, { type });
}

describe("多平台导入适配器", () => {
  it("解析新版 DeepSeek ZIP：索引标题、活动分支、fragments 与坏会话跳过", async () => {
    const session = {
      id: "s1",
      title: "",
      pinned: false,
      current_message_id: 3,
      inserted_at: "2026-11-01T00:00:00.000Z",
      updated_at: "2026-11-01T00:10:00.000Z",
      messages: [
        {
          id: 1,
          parent_id: null,
          role: "USER",
          fragments: [{ type: "REQUEST", content: "剪映怎么撑满屏幕" }],
        },
        {
          id: 2,
          parent_id: 1,
          role: "ASSISTANT",
          fragments: [
            { type: "THINK", content: "先判断视频比例" },
            { type: "TOOL_OPEN", url: "https://example.com/tool", title: "剪映教程" },
            { type: "SEARCH", results: [{ url: "https://example.com/a", title: "示例来源" }] },
            { type: "RESPONSE", content: "调整项目比例即可" },
            { type: "FILE", files: [{ file_name: "demo.png", file_size: 123 }] },
            { type: "CONTENT_RISK", content: "AI generated" },
          ],
        },
        { id: 3, parent_id: 2, role: "USER", fragments: [{ type: "REQUEST", content: "竖屏呢" }] },
        // 重新生成产生的废弃分支，不应导入
        { id: 9, parent_id: 1, role: "ASSISTANT", fragments: [{ type: "RESPONSE", content: "废弃分支" }] },
      ],
    };

    const progress: string[] = [];
    const source = await importDatasetFile(
      await zipFile("deepseek-export.zip", {
        "chat_session_index.json": [
          {
            id: "s1",
            title: "剪映视频撑满屏幕",
            message_count: 3,
            inserted_at: "2026-11-01T00:00:00.000Z",
            updated_at: "2026-11-01T00:10:00.000Z",
          },
        ],
        "chat_sessions/s1.json": session,
        "chat_sessions/broken.json": { foo: "bar" },
        "chat_sessions/s1_files/attachment.json": { name: "附件元数据" },
      }),
      (text) => progress.push(text),
    );

    expect(source.platform).toBe("deepseek");
    expect(source.skipped).toBe(1);
    expect(source.conversations).toHaveLength(1);
    const conversation = source.conversations[0];
    expect(conversation.title).toBe("剪映视频撑满屏幕");
    expect(conversation.messages.map((message) => message.content)).toEqual([
      "剪映怎么撑满屏幕",
      "调整项目比例即可",
      "竖屏呢",
    ]);
    expect(conversation.messages[1].thinking).toBe("先判断视频比例");
    expect(conversation.messages[1].sources).toEqual([
      { url: "https://example.com/tool", title: "剪映教程" },
      { url: "https://example.com/a", title: "示例来源" },
    ]);
    expect(conversation.messages[1].attachments).toEqual([{ name: "demo.png", size: 123 }]);
    expect(progress.some((text) => text.includes("正在解压 (2/2)"))).toBe(true);
  });

  it("ZIP 文件即使没有 .zip 扩展名也能按文件头识别", async () => {
    const source = await importDatasetFile(
      await zipFile(
        "deepseek-export.bin",
        {
          "chat_session_index.json": [{ id: "s2", title: "文件头识别" }],
          "chat_sessions/s2.json": {
            id: "s2",
            title: "文件头识别",
            messages: [
              { id: 1, parent_id: null, role: "USER", fragments: [{ type: "REQUEST", content: "你好" }] },
            ],
          },
        },
        "",
      ),
    );

    expect(source.conversations).toHaveLength(1);
    expect(source.platform).toBe("deepseek");
  });

  it("解析 ChatGPT conversations.json 的 mapping 活动分支", async () => {
    const raw = [
      {
        id: "gpt-1",
        title: "ChatGPT 测试",
        current_node: "a1",
        mapping: {
          root: { id: "root", parent: null, children: ["sys"], message: null },
          sys: {
            id: "sys",
            parent: "root",
            children: ["u1"],
            message: {
              author: { role: "system" },
              content: { content_type: "text", parts: ["系统提示"] },
              create_time: 1730000000,
            },
          },
          u1: {
            id: "u1",
            parent: "sys",
            children: ["a1"],
            message: {
              author: { role: "user" },
              content: { content_type: "text", parts: ["你好"] },
              create_time: 1730000001,
            },
          },
          a1: {
            id: "a1",
            parent: "u1",
            children: [],
            message: {
              author: { role: "assistant" },
              content: { content_type: "text", parts: ["你好，我是 ChatGPT"] },
              create_time: 1730000002,
            },
          },
          dead: {
            id: "dead",
            parent: "u1",
            children: [],
            message: {
              author: { role: "assistant" },
              content: { content_type: "text", parts: ["废弃分支"] },
              create_time: 1730000003,
            },
          },
        },
      },
    ];

    expect(sniffJsonAdapter(raw)).toBe("chatgpt");
    const source = await importDatasetFile(jsonFile("conversations.json", raw));

    expect(source.platform).toBe("chatgpt");
    expect(source.conversations[0].messages.map((message) => message.content)).toEqual([
      "你好",
      "你好，我是 ChatGPT",
    ]);
  });

  it("解析 DeepSeek 单会话 JSON（fragments 结构）", async () => {
    const raw = {
      id: "single-1",
      title: "单会话导出",
      current_message_id: 2,
      messages: [
        { id: 1, parent_id: null, role: "USER", fragments: [{ type: "REQUEST", content: "问题" }] },
        { id: 2, parent_id: 1, role: "ASSISTANT", fragments: [{ type: "RESPONSE", content: "回答" }] },
      ],
    };

    expect(sniffJsonAdapter(raw)).toBe("deepseek");
    const source = await importDatasetFile(jsonFile("session.json", raw));

    expect(source.platform).toBe("deepseek");
    expect(source.conversations[0].sessionId).toBe("single-1");
    expect(source.conversations[0].messages.map((message) => message.content)).toEqual([
      "问题",
      "回答",
    ]);
  });

  it("ZIP 导入把 _files 里的图片原图交给附件库回调，并回填 key", async () => {
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const seen: ImportedAttachment[] = [];
    const source = await importDatasetFile(
      await zipFile("with-image.zip", {
        "chat_session_index.json": [{ id: "img1", title: "带图" }],
        "chat_sessions/img1.json": {
          id: "img1",
          title: "带图",
          messages: [
            {
              id: 1,
              parent_id: null,
              role: "ASSISTANT",
              fragments: [
                { type: "RESPONSE", content: "看图" },
                {
                  type: "FILE",
                  files: [
                    {
                      file_name: "shot.png",
                      file_size: png.byteLength,
                      export_path: "chat_sessions/img1_files/shot.png",
                    },
                  ],
                },
              ],
            },
          ],
        },
        "chat_sessions/img1_files/shot.png": png,
      }),
      () => {},
      {
        onAttachment: (attachment) => {
          seen.push(attachment);
        },
      },
    );

    expect(seen).toHaveLength(1);
    expect(seen[0].name).toBe("shot.png");
    expect(seen[0].mime).toBe("image/png");
    expect(seen[0].key).toBe("chat_sessions/img1_files/shot.png");
    expect(Array.from(seen[0].bytes)).toEqual(Array.from(png));
    expect(source.conversations[0].messages[0].attachments?.[0].key).toBe(
      "chat_sessions/img1_files/shot.png",
    );
  });

  it("导入层保留附件元数据，并保留只有附件的消息", async () => {
    const file = await zipFile("attachments.zip", {
      "chat_session_index.json": [{ id: "s3", title: "带图片的对话" }],
      "chat_sessions/s3.json": {
        id: "s3",
        title: "带图片的对话",
        messages: [
          { id: 1, parent_id: null, role: "USER", fragments: [{ type: "REQUEST", content: "看图" }] },
          {
            id: 2,
            parent_id: 1,
            role: "ASSISTANT",
            fragments: [
              { type: "RESPONSE", content: "收到" },
              { type: "FILE", files: [{ file_name: "demo.png", file_size: 123 }] },
            ],
          },
        ],
      },
    });

    const result = await importHistoryFile(file);
    const assistant = result.conversations[0].messages.find((message) => message.role === "assistant");
    expect(assistant?.attachments).toEqual([{ name: "demo.png", size: 123 }]);
  });

  it("重复导入时用新消息覆盖旧对话，同时保留分类、星标和标题", () => {
    const existing: UniversalConversation = {
      id: "import:deepseek:s1",
      title: "用户改过的标题",
      platform: "deepseek",
      source: "import",
      messages: [{ id: "m1", role: "assistant", content: "旧内容", createdAt: 1 }],
      createdAt: 1,
      updatedAt: 2,
      category: "工作",
      starred: true,
    };
    const incoming: UniversalConversation = {
      ...existing,
      title: "导出里的标题",
      messages: [
        {
          id: "m1",
          role: "assistant",
          content: "新内容",
          createdAt: 1,
          attachments: [{ name: "demo.png", key: "chat_sessions/s1_files/demo.png" }],
        },
      ],
      updatedAt: 3,
    };

    const result = mergeImportedConversations([existing], [incoming]);
    expect(result.added).toBe(0);
    expect(result.updated).toBe(1);
    expect(result.toWrite).toHaveLength(1);
    expect(result.toWrite[0].id).toBe(existing.id);
    expect(result.toWrite[0].title).toBe("用户改过的标题");
    expect(result.toWrite[0].category).toBe("工作");
    expect(result.toWrite[0].starred).toBe(true);
    expect(result.toWrite[0].messages[0].content).toBe("新内容");
    expect(result.toWrite[0].messages[0].attachments?.[0].key).toBe(
      "chat_sessions/s1_files/demo.png",
    );
    expect(result.toWrite[0].updatedAt).toBe(3);
  });

  it("无法识别的结构统一提示平台格式可能已更新，并打印原始错误", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(importHistoryFile(jsonFile("unknown.json", { foo: "bar" }))).rejects.toThrow(
        IMPORT_FORMAT_ERROR_TEXT,
      );
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("解析 Claude 导出的 chat_messages", async () => {
    const raw = [
      {
        uuid: "claude-1",
        name: "Claude 测试",
        created_at: "2026-01-01T00:00:00Z",
        chat_messages: [
          { uuid: "m1", sender: "human", text: "写一段介绍", created_at: "2026-01-01T00:00:01Z" },
          { uuid: "m2", sender: "assistant", text: "这是介绍", created_at: "2026-01-01T00:00:02Z" },
        ],
      },
    ];

    expect(sniffJsonAdapter(raw)).toBe("claude");
    const source = await importDatasetFile(jsonFile("claude-export.json", raw));

    expect(source.platform).toBe("claude");
    expect(source.conversations[0].messages.map((message) => message.content)).toEqual([
      "写一段介绍",
      "这是介绍",
    ]);
  });
});
