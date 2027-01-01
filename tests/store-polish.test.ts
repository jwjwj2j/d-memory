import { describe, expect, it } from "vitest";
import {
  appendMessageAlternative,
  appendTranscriptToDraft,
  buildAttachmentOverviewRows,
  mergeSearchHits,
  prepareEditAndResend,
  seedMessageAlternatives,
  selectConversationStatus,
  sortAttachmentOverviewRows,
} from "../src/web/v4/app/store/slices/polish-helpers";
import type {
  MemoryReference,
  UniversalConversation,
  UniversalMessage,
} from "../src/web/v4/types";

function makeMessage(overrides: Partial<UniversalMessage> & { id: string; role: UniversalMessage["role"] }): UniversalMessage {
  return {
    content: "",
    createdAt: 1000,
    ...overrides,
  };
}

function makeConversation(overrides: Partial<UniversalConversation> & { id: string }): UniversalConversation {
  return {
    title: "测试对话",
    platform: "deepseek",
    source: "api",
    messages: [],
    createdAt: 1000,
    updatedAt: 2000,
    ...overrides,
  };
}

describe("prepareEditAndResend", () => {
  const baseConv = makeConversation({
    id: "c1",
    messages: [
      makeMessage({ id: "u0", role: "user", content: "第一问", createdAt: 100 }),
      makeMessage({ id: "a0", role: "assistant", content: "第一答", createdAt: 110 }),
      makeMessage({ id: "u1", role: "user", content: "第二问", createdAt: 200 }),
      makeMessage({ id: "a1", role: "assistant", content: "第二答", createdAt: 210 }),
      makeMessage({ id: "u2", role: "user", content: "第三问", createdAt: 300 }),
    ],
  });

  it("拒绝空白内容", () => {
    const res = prepareEditAndResend(baseConv, 2, "   \n  ", {
      now: 999,
      assistantMessageId: "a-new",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("empty");
  });

  it("拒绝越界索引与非用户消息", () => {
    const oob = prepareEditAndResend(baseConv, 99, "重写", {
      now: 999,
      assistantMessageId: "a-new",
    });
    expect(oob.ok).toBe(false);
    if (!oob.ok) expect(oob.reason).toBe("invalid-index");

    const asst = prepareEditAndResend(baseConv, 1, "重写", {
      now: 999,
      assistantMessageId: "a-new",
    });
    expect(asst.ok).toBe(false);
    if (!asst.ok) expect(asst.reason).toBe("not-user-message");
  });

  it("保留前缀、更新用户消息、截断后续并追加 streaming 助手占位", () => {
    const res = prepareEditAndResend(baseConv, 2, "  改写后的第二问  ", {
      now: 5000,
      assistantMessageId: "a-new",
      model: "deepseek-chat",
      providerName: "DeepSeek",
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.truncatedCount).toBe(2);
    expect(res.nextConversation.messages).toHaveLength(4);
    expect(res.nextConversation.messages[0]?.id).toBe("u0");
    expect(res.nextConversation.messages[1]?.id).toBe("a0");
    expect(res.nextConversation.messages[2]).toMatchObject({
      id: "u1",
      role: "user",
      content: "改写后的第二问",
      createdAt: 5000,
    });
    expect(res.nextConversation.messages[3]).toMatchObject({
      id: "a-new",
      role: "assistant",
      content: "",
      streamState: "streaming",
      model: "deepseek-chat",
      providerName: "DeepSeek",
    });
    expect(res.nextConversation.updatedAt).toBe(5000);
  });
});

describe("regenerateWithInstruction alternatives helpers", () => {
  it("旧消息无 alternatives 时自动以当前回答作为首个变体", () => {
    const msg = makeMessage({
      id: "a1",
      role: "assistant",
      content: "原始长回答",
      createdAt: 1000,
      model: "deepseek-chat",
    });
    const seeded = seedMessageAlternatives(msg);
    expect(seeded).toEqual([
      {
        id: "a1",
        content: "原始长回答",
        createdAt: 1000,
        model: "deepseek-chat",
      },
    ]);
  });

  it("追加指令重生成的变体并切换到最新索引", () => {
    const initial = [
      { id: "a1", content: "原始长回答", createdAt: 1000, model: "deepseek-chat" },
    ];
    const next = appendMessageAlternative(initial, {
      id: "alt-2",
      content: "精简版回答",
      createdAt: 2000,
      model: "deepseek-chat",
    });
    expect(next.alternatives).toHaveLength(2);
    expect(next.activeVariant).toBe(1);
    expect(next.alternatives[1]?.content).toBe("精简版回答");
    // 原数组不被 mutate
    expect(initial).toHaveLength(1);
  });
});

describe("appendTranscriptToDraft", () => {
  it("草稿为空时直接写入", () => {
    expect(appendTranscriptToDraft("", "  你好世界  ")).toBe("你好世界");
    expect(appendTranscriptToDraft(undefined, "测试")).toBe("测试");
  });

  it("草稿已有内容时换行拼接，末尾有空白时直接拼接", () => {
    expect(appendTranscriptToDraft("已有内容", "语音补充")).toBe("已有内容\n语音补充");
    expect(appendTranscriptToDraft("已有内容 ", "语音补充")).toBe("已有内容 语音补充");
  });

  it("忽略空转写文本", () => {
    expect(appendTranscriptToDraft("保留", "   ")).toBe("保留");
  });
});

describe("mergeSearchHits", () => {
  it("合并 TF-IDF 与 FTS5 结果、去重并保留更高分降序排列", () => {
    const tfidf: MemoryReference[] = [
      { conversationId: "c1", messageIndex: 2, title: "A", snippet: "tfidf", score: 0.6 },
      { conversationId: "c2", messageIndex: 0, title: "B", snippet: "only-tfidf", score: 0.4 },
    ];
    const fts: MemoryReference[] = [
      { conversationId: "c1", messageIndex: 2, title: "A", snippet: "fts-better", score: 0.9 },
      { conversationId: "c1", messageIndex: 4, title: "A", snippet: "other-msg", score: 0.7 },
      { conversationId: "c3", messageIndex: 1, title: "C", snippet: "only-fts", score: 0.5 },
    ];
    const merged = mergeSearchHits(tfidf, fts);
    expect(merged).toHaveLength(4);
    expect(merged.map((m) => `${m.conversationId}:${m.messageIndex}`)).toEqual([
      "c1:2",
      "c1:4",
      "c3:1",
      "c2:0",
    ]);
    expect(merged[0]?.score).toBe(0.9);
    expect(merged[0]?.snippet).toBe("fts-better");
  });
});

describe("attachments overview grouping & sorting", () => {
  const stored = [
    { key: "k-active", name: "photo.png", size: 2048, mime: "image/png", createdAt: 300 },
    { key: "k-orphan", name: "old.pdf", size: 8192, mime: "application/pdf", createdAt: 100 },
    { key: "k-trash", name: "gone.jpg", size: 4096, mime: "image/jpeg", createdAt: 200 },
  ];
  const conversations = [
    makeConversation({
      id: "conv-a",
      title: "活跃对话",
      messages: [
        makeMessage({
          id: "m1",
          role: "user",
          attachments: [
            { key: "k-active", name: "photo.png", kind: "image" },
            { key: "k-active", name: "photo.png", kind: "image" },
          ],
        }),
      ],
    }),
    makeConversation({
      id: "conv-del",
      title: "回收站对话",
      isDeleted: true,
      deletedAt: 5000,
      messages: [
        makeMessage({
          id: "m2",
          role: "user",
          attachments: [{ key: "k-trash", name: "gone.jpg", kind: "image" }],
        }),
      ],
    }),
  ];

  it("正确关联归属对话、去重并标记孤儿与回收站独占", () => {
    const rows = buildAttachmentOverviewRows(stored, conversations);
    const activeRow = rows.find((r) => r.key === "k-active");
    const orphanRow = rows.find((r) => r.key === "k-orphan");
    const trashRow = rows.find((r) => r.key === "k-trash");

    expect(activeRow?.owners).toHaveLength(1);
    expect(activeRow?.owners[0]?.title).toBe("活跃对话");
    expect(activeRow?.isOrphan).toBe(false);
    expect(activeRow?.isTrashOnly).toBe(false);
    expect(activeRow?.kind).toBe("image");

    expect(orphanRow?.isOrphan).toBe(true);
    expect(orphanRow?.isTrashOnly).toBe(false);
    expect(orphanRow?.kind).toBe("document");

    expect(trashRow?.isOrphan).toBe(false);
    expect(trashRow?.isTrashOnly).toBe(true);
  });

  it("支持按大小与日期正反序排列", () => {
    const rows = buildAttachmentOverviewRows(stored, conversations);
    expect(sortAttachmentOverviewRows(rows, "size-desc").map((r) => r.key)).toEqual([
      "k-orphan",
      "k-trash",
      "k-active",
    ]);
    expect(sortAttachmentOverviewRows(rows, "size-asc").map((r) => r.key)).toEqual([
      "k-active",
      "k-trash",
      "k-orphan",
    ]);
    expect(sortAttachmentOverviewRows(rows, "date-desc").map((r) => r.key)).toEqual([
      "k-active",
      "k-trash",
      "k-orphan",
    ]);
    expect(sortAttachmentOverviewRows(rows, "date-asc").map((r) => r.key)).toEqual([
      "k-orphan",
      "k-trash",
      "k-active",
    ]);
  });
});

describe("selectConversationStatus", () => {
  it("按 streaming > error > interrupted > idle 推导状态", () => {
    const conv = makeConversation({
      id: "c1",
      messages: [makeMessage({ id: "a1", role: "assistant", streamState: "interrupted" })],
    });
    expect(
      selectConversationStatus({ streamingConversationId: "c1", errorConversationIds: ["c1"] }, conv)
        .status,
    ).toBe("streaming");
    expect(
      selectConversationStatus({ streamingConversationId: null, errorConversationIds: ["c1"] }, conv)
        .status,
    ).toBe("error");
    expect(
      selectConversationStatus({ streamingConversationId: null, errorConversationIds: [] }, conv)
        .status,
    ).toBe("interrupted");
    const idleConv = makeConversation({
      id: "c2",
      messages: [makeMessage({ id: "a2", role: "assistant", content: "ok" })],
    });
    expect(
      selectConversationStatus({ streamingConversationId: null, errorConversationIds: [] }, idleConv)
        .status,
    ).toBe("idle");
  });
});
