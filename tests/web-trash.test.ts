import { describe, expect, it } from "vitest";
import { collectAttachmentKeys, conversationAttachmentBytes, formatBytes } from "../src/web/v4/data";
import type { UniversalConversation } from "../src/web/v4/types";

function conversationWithAttachments(): UniversalConversation {
  return {
    id: "trash-test",
    title: "回收站附件清理",
    platform: "deepseek",
    source: "import",
    createdAt: 1,
    updatedAt: 2,
    messages: [
      {
        id: "m1",
        role: "user",
        content: "看图",
        createdAt: 1,
        attachments: [
          { name: "a.png", key: "k1", size: 10 },
          { name: "b.txt", size: 20 },
        ],
      },
      {
        id: "m2",
        role: "assistant",
        content: "收到",
        createdAt: 2,
        attachments: [
          { name: "a.png", key: "k1", size: 10 },
          { name: "c.png", key: "k2", size: 30 },
        ],
      },
    ],
  };
}

describe("回收站彻底删除", () => {
  it("只收集有本地 key 的附件，并按 key 去重", () => {
    expect(collectAttachmentKeys(conversationWithAttachments())).toEqual(["k1", "k2"]);
  });

  it("没有图片 key 的对话不产生待清理项", () => {
    expect(
      collectAttachmentKeys({
        ...conversationWithAttachments(),
        messages: [{ id: "m", role: "user", content: "纯文本", createdAt: 1 }],
      }),
    ).toEqual([]);
  });
});

describe("回收站占用空间", () => {
  it("只统计已写入附件库的图片，且同一个 key 只计一次", () => {
    // k1=10 出现两次只计一次；b.txt 没有 key 不计；k2=30，合计 40。
    expect(conversationAttachmentBytes(conversationWithAttachments())).toBe(40);
  });

  it("没有图片时占用为 0", () => {
    expect(
      conversationAttachmentBytes({
        ...conversationWithAttachments(),
        messages: [{ id: "m", role: "user", content: "纯文本", createdAt: 1 }],
      }),
    ).toBe(0);
  });

  it("按 MB / KB 展示，便于清空时提示释放空间", () => {
    expect(formatBytes(0)).toBe("0 KB");
    expect(formatBytes(512 * 1024)).toBe("512 KB");
    expect(formatBytes(3.5 * 1024 * 1024)).toBe("3.5 MB");
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe("2.00 GB");
  });
});
