import { describe, expect, it } from "vitest";
import { storeInlineAttachments } from "../src/web/v4/import";
import type { UniversalConversation } from "../src/web/v4/types";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";

function conversation(): UniversalConversation {
  return {
    id: "conv-1",
    title: "内嵌原图导入",
    platform: "deepseek",
    source: "import",
    createdAt: 1,
    updatedAt: 2,
    messages: [
      {
        id: "m1",
        role: "user",
        content: "",
        createdAt: 1,
        attachments: [
          { name: "a.png", kind: "image", mime: "image/png", dataUrl: PNG },
          { name: "b.png", key: "files/b.png", kind: "image", dataUrl: PNG },
          { name: "c.pdf", kind: "document" },
        ],
      },
    ],
  };
}

describe("导入时把内嵌原图写回附件库", () => {
  it("解回字节入库、补 key/mime/size，并从记录里删掉 base64", async () => {
    const stored: Array<{ key: string; size: number; mime: string }> = [];
    const item = conversation();
    await storeInlineAttachments([item], async (attachment) => {
      stored.push({ key: attachment.key, size: attachment.size, mime: attachment.mime });
    });

    expect(stored).toHaveLength(2);
    expect(stored[0].key).toMatch(/^inline\//);
    expect(stored[1].key).toBe("files/b.png");
    expect(stored[0].mime).toBe("image/png");
    expect(stored[0].size).toBeGreaterThan(0);

    const attachments = item.messages[0].attachments!;
    expect(attachments[0].key).toBe(stored[0].key);
    expect(attachments[0].mime).toBe("image/png");
    expect(attachments[0].kind).toBe("image");
    expect(attachments[0].dataUrl).toBeUndefined();
    expect(attachments[1].key).toBe("files/b.png");
    expect(attachments[1].dataUrl).toBeUndefined();
    // 没有内嵌内容的附件完全不动。
    expect(attachments[2].key).toBeUndefined();
  });

  it("写入失败只丢这张图，对话继续可用", async () => {
    const item = conversation();
    await storeInlineAttachments([item], async () => {
      throw new Error("QuotaExceededError");
    });
    const attachments = item.messages[0].attachments!;
    expect(attachments[0].dataUrl).toBeUndefined();
    expect(attachments[0].key).toBeUndefined();
  });
});
