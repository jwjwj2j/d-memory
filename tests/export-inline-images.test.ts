import { describe, expect, it } from "vitest";
import { buildJsonWithAttachments } from "../src/web/v4/export";
import { decodeDataUrl, inlineAttachmentKey } from "../src/web/v4/attachment-inline";
import { parseUniversalItem } from "../src/core/platform-adapters";
import type { UniversalConversation } from "../src/web/v4/types";

function conversation(): UniversalConversation {
  return {
    id: "conv-1",
    title: "带原图的对话",
    platform: "deepseek",
    source: "api",
    createdAt: Date.UTC(2026, 10, 20, 2, 0, 0),
    updatedAt: Date.UTC(2026, 10, 20, 2, 5, 0),
    messages: [
      {
        id: "m1",
        role: "user",
        content: "",
        createdAt: Date.UTC(2026, 10, 20, 2, 0, 0),
        attachments: [
          { name: "a.png", key: "files/a.png", kind: "image", mime: "image/png" },
          { name: "missing.png", key: "files/missing.png", kind: "image" },
          { name: "huge.png", key: "files/huge.png", kind: "image" },
          { name: "external.png", kind: "image" },
        ],
      },
    ],
  };
}

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("导出内嵌原图", () => {
  it("能取到 blob 的附件写成 data URL，取不到/超限/无 key 的保持原样", async () => {
    const json = await buildJsonWithAttachments(conversation(), async (key) => {
      if (key === "files/a.png") return new Blob([PNG_BYTES], { type: "image/png" });
      if (key === "files/huge.png") return new Blob([new Uint8Array(13 * 1024 * 1024)], { type: "image/png" });
      return undefined;
    });
    const parsed = JSON.parse(json) as UniversalConversation;
    const attachments = parsed.messages[0].attachments ?? [];
    const [inline, missing, huge, external] = attachments;

    expect(inline.dataUrl?.startsWith("data:image/png;base64,")).toBe(true);
    expect(inline.size).toBe(PNG_BYTES.byteLength);
    expect(missing.dataUrl).toBeUndefined();
    expect(missing.key).toBe("files/missing.png");
    // 超过内联上限不塞进 JSON，避免导出文件无上限膨胀。
    expect(huge.dataUrl).toBeUndefined();
    expect(external.dataUrl).toBeUndefined();
  });

  it("解码回原字节，并能带进导入流程", async () => {
    const json = await buildJsonWithAttachments(conversation(), async () =>
      new Blob([PNG_BYTES], { type: "image/png" }),
    );
    const parsed = JSON.parse(json) as UniversalConversation;
    const dataUrl = parsed.messages[0].attachments?.[0].dataUrl ?? "";
    const decoded = decodeDataUrl(dataUrl);
    expect(decoded?.mime).toBe("image/png");
    expect(Array.from(decoded!.bytes)).toEqual(Array.from(PNG_BYTES));

    // 导入侧走通用适配器，dataUrl 必须原样带进来，否则解不回图。
    const imported = parseUniversalItem(parsed, "deepseek", "带原图的对话.json");
    expect(imported?.messages[0].attachments?.[0].dataUrl).toBe(dataUrl);
  });

  it("非法或空 data URL 返回 null；同图稳定生成同一个库键", () => {
    expect(decodeDataUrl(undefined)).toBeNull();
    expect(decodeDataUrl("")).toBeNull();
    expect(decodeDataUrl("https://example.com/a.png")).toBeNull();
    expect(decodeDataUrl("data:image/png;base64,")).toBeNull();
    const dataUrl = "data:image/png;base64,iVBORw0KGgo=";
    expect(inlineAttachmentKey(dataUrl)).toBe(inlineAttachmentKey(dataUrl));
    expect(inlineAttachmentKey(dataUrl)).toMatch(/^inline\/[0-9a-z]+$/);
  });
});
