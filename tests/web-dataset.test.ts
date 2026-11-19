import { describe, expect, it } from "vitest";
import { importDatasetFile, isSameSource, makeDataset } from "../src/web/dataset";

function jsonFile(name: string, value: unknown): File {
  return new File([JSON.stringify(value)], name, { type: "application/json" });
}

describe("网页端数据导入", () => {
  it("保留只带来源、没有正文的助手消息（ZIP 往返不丢消息）", async () => {
    const dataset = await importDatasetFile(
      jsonFile("data.json", {
        schemaVersion: 1,
        conversations: [
          {
            sessionId: "conv-1",
            title: "搜索型回答",
            category: "学术研究",
            messages: [
              { role: "user", content: "查一下资料" },
              {
                role: "assistant",
                content: "",
                sources: [{ title: "示例来源", url: "https://example.com/a" }],
              },
            ],
          },
        ],
      }),
    );

    expect(dataset.conversations).toHaveLength(1);
    expect(dataset.conversations[0].messages).toHaveLength(2);
    expect(dataset.conversations[0].messages[1].sources).toEqual([
      { title: "示例来源", url: "https://example.com/a" },
    ]);
    expect(dataset.conversations[0].category).toBe("学术研究");
  });

  it("导入官方导出数组，自动补分类", async () => {
    const dataset = await importDatasetFile(
      jsonFile("conversations.json", [
        {
          id: "official-1",
          title: "帮我写代码",
          inserted_at: "2026-01-02T03:04:05+08:00",
          updated_at: "2026-01-02T03:05:00+08:00",
          mapping: {
            root: { id: "root", parent: null, children: ["m1"], message: null },
            m1: {
              id: "m1",
              parent: "root",
              children: [],
              message: {
                model: "deepseek",
                inserted_at: "2026-01-02T03:04:05+08:00",
                fragments: [{ type: "REQUEST", content: "帮我写一段 Python 代码" }],
              },
            },
          },
        },
      ]),
    );

    expect(dataset.conversations).toHaveLength(1);
    expect(dataset.conversations[0].title).toBe("帮我写代码");
    expect(dataset.conversations[0].category).toBe("编程开发");
    expect(dataset.conversations[0].messages[0].content).toContain("Python");
  });

  it("多来源导入按 sessionId 去重，保留消息更完整的一份", async () => {
    const first = await importDatasetFile(
      jsonFile("deepseek-2025.json", {
        schemaVersion: 1,
        conversations: [
          {
            sessionId: "shared",
            title: "共享对话",
            messages: [
              { role: "user", content: "旧问题" },
              { role: "assistant", content: "旧回答" },
            ],
          },
          {
            sessionId: "only-first",
            title: "只在第一份",
            messages: [{ role: "user", content: "第一份独有" }],
          },
        ],
      }),
    );
    const second = await importDatasetFile(
      jsonFile("deepseek-2026.json", {
        schemaVersion: 1,
        conversations: [
          {
            sessionId: "shared",
            title: "共享对话（更完整）",
            messages: [
              { role: "user", content: "旧问题" },
              { role: "assistant", content: "旧回答" },
              { role: "user", content: "新追问" },
              { role: "assistant", content: "新回答" },
            ],
          },
          {
            sessionId: "only-second",
            title: "只在第二份",
            messages: [{ role: "user", content: "第二份独有" }],
          },
        ],
      }),
    );

    expect(isSameSource(first, second)).toBe(false);
    const merged = makeDataset([first, second]);
    expect(merged.sources).toHaveLength(2);
    expect(merged.conversations).toHaveLength(3);
    expect(merged.duplicates).toBe(1);
    const shared = merged.conversations.find((conversation) => conversation.sessionId === "shared");
    expect(shared?.messages).toHaveLength(4);
    expect(shared?.title).toBe("共享对话（更完整）");
    expect(shared?.mergedFrom).toBe(2);

    // 刷新/重建数据集时不能把 ×2 累加成 ×3
    const rebuilt = makeDataset(merged.sources);
    const rebuiltShared = rebuilt.conversations.find(
      (conversation) => conversation.sessionId === "shared",
    );
    expect(rebuiltShared?.mergedFrom).toBe(2);
  });

  it("保留附件 mime/kind/pages，并丢弃非法类型与负页数", async () => {
    const dataset = await importDatasetFile(
      jsonFile("attachments.json", {
        schemaVersion: 1,
        conversations: [
          {
            sessionId: "attachments",
            title: "附件",
            messages: [
              {
                role: "user",
                content: "看附件",
                attachments: [
                  { name: "a.png", size: 10, mime: "image/png", kind: "image" },
                  { name: "b.pdf", size: 20, mime: "application/pdf", kind: "document", pages: 3 },
                  { name: "c.bin", kind: "video", pages: -1 },
                ],
              },
            ],
          },
        ],
      }),
    );

    const attachments = dataset.conversations[0].messages[0].attachments ?? [];
    expect(attachments[0]).toMatchObject({ name: "a.png", mime: "image/png", kind: "image" });
    expect(attachments[1]).toMatchObject({
      name: "b.pdf",
      mime: "application/pdf",
      kind: "document",
      pages: 3,
    });
    expect(attachments[2].kind).toBeUndefined();
    expect(attachments[2].pages).toBeUndefined();
  });

  it("同一文件重复导入可被识别为同一来源", async () => {
    const payload = {
      schemaVersion: 1,
      conversations: [
        {
          sessionId: "same-file",
          title: "重复文件",
          messages: [{ role: "user", content: "内容相同" }],
        },
      ],
    };
    const first = await importDatasetFile(jsonFile("same.json", payload));
    const again = await importDatasetFile(jsonFile("same.json", payload));
    expect(isSameSource(first, again)).toBe(true);
  });
});
