import { describe, expect, it } from "vitest";
import { auditAttachments } from "../src/web/v4/attachment-audit";
import type { UniversalConversation } from "../src/web/v4/types";

function conversation(
  id: string,
  keys: string[],
  deleted = false,
): UniversalConversation {
  return {
    id,
    title: `对话 ${id}`,
    platform: "deepseek",
    source: "import",
    createdAt: 1,
    updatedAt: 1,
    isDeleted: deleted,
    messages: [
      {
        id: `${id}-m`,
        role: "user",
        content: "",
        createdAt: 1,
        attachments: keys.map((key) => ({ key, name: `${key}.png`, size: 1, mime: "image/png" })),
      },
    ],
  } as UniversalConversation;
}

describe("附件引用只读扫描", () => {
  it("分成未引用、仅回收站引用、记录缺失三类", () => {
    const audit = auditAttachments(
      [conversation("活跃", ["used"]), conversation("回收站", ["trash"], true)],
      ["used", "trash", "orphan"],
    );
    expect(audit.orphan.map((item) => item.key)).toEqual(["orphan"]);
    expect(audit.trashOnly.map((item) => item.key)).toEqual(["trash"]);
    expect(audit.missing).toEqual([]);
  });

  it("活跃对话引用了不存在的 key 时列为记录缺失", () => {
    const audit = auditAttachments([conversation("活跃", ["gone"])], []);
    expect(audit.missing.map((item) => item.key)).toEqual(["gone"]);
    expect(audit.missing[0]?.conversations).toEqual(["对话 活跃"]);
  });

  it("同一附件被活跃与回收站同时引用时按活跃处理，不误报", () => {
    const audit = auditAttachments(
      [conversation("活跃", ["shared"]), conversation("回收站", ["shared"], true)],
      ["shared"],
    );
    expect(audit.orphan).toEqual([]);
    expect(audit.trashOnly).toEqual([]);
    expect(audit.missing).toEqual([]);
  });
});
