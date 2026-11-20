import { describe, expect, it } from "vitest";
import {
  attachmentKind,
  inventoryListText,
  inventorySummaryText,
  type AttachmentInventory,
} from "../src/web/v4/data";

function inventory(partial: Partial<AttachmentInventory> = {}): AttachmentInventory {
  return {
    count: 2,
    totalBytes: 3 * 1024 * 1024,
    images: 1,
    documents: 1,
    items: [
      { key: "k1", name: "截图.png", size: 2 * 1024 * 1024, mime: "image/png", kind: "image" },
      { key: "k2", name: "报告.pdf", size: 1024 * 1024, mime: "application/pdf", kind: "document" },
    ],
    ...partial,
  };
}

describe("attachmentKind", () => {
  it("按 MIME 优先判定", () => {
    expect(attachmentKind("未知", "image/webp")).toBe("image");
    expect(attachmentKind("未知", "application/pdf")).toBe("document");
  });

  it("缺 MIME 时按扩展名回退，大小写不敏感", () => {
    expect(attachmentKind("照片.JPG", "")).toBe("image");
    expect(attachmentKind("数据.ZIP", "")).toBe("document");
  });
});

describe("inventorySummaryText", () => {
  it("分类与合计字节", () => {
    expect(inventorySummaryText(inventory())).toBe("1 张图片 / 1 个文档，共 3.0 MB");
  });

  it("只有文档时不写 0 张图片", () => {
    expect(inventorySummaryText(inventory({ images: 0, documents: 1, items: [], totalBytes: 0 }))).toBe(
      "1 个文档，共 0 KB",
    );
  });

  it("空清单给出明确零值", () => {
    expect(inventorySummaryText(inventory({ count: 0, images: 0, documents: 0, items: [], totalBytes: 0 }))).toBe(
      "没有未引用的附件",
    );
  });
});

describe("inventoryListText", () => {
  it("一行一个附件，包含类型、名称、可读大小、原始字节与 key", () => {
    const lines = inventoryListText(inventory()).split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("图片");
    expect(lines[0]).toContain("截图.png");
    expect(lines[0]).toContain("2.0 MB");
    expect(lines[0]).toContain("2097152 B");
    expect(lines[0]).toContain("k1");
    expect(lines[1]).toContain("文档");
  });

  it("空清单返回空串", () => {
    expect(inventoryListText(inventory({ items: [], count: 0 }))).toBe("");
  });
});
