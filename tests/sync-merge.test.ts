import { describe, expect, it } from "vitest";
import {
  computeSyncDiff,
  filterConversationsSince,
  formatSyncDiffSummary,
  mergeIncrementalConversations,
} from "../src/web/v4/sync-merge";
import type { UniversalConversation } from "../src/web/v4/types";

function make(id: string, updatedAt: number, msgCount = 1): UniversalConversation {
  return {
    id,
    title: `对话-${id}`,
    platform: "deepseek",
    source: "api",
    createdAt: 1000,
    updatedAt,
    messages: Array.from({ length: msgCount }, (_, i) => ({
      id: `${id}-m${i}`,
      role: i % 2 === 0 ? "user" : "assistant",
      content: `内容 ${i}`,
      createdAt: updatedAt,
    })),
  };
}

describe("sync-merge", () => {
  it("filterConversationsSince 按增量游标过滤", () => {
    const items = [make("a", 1000), make("b", 2000), make("c", 3000)];
    expect(filterConversationsSince(items, 1500).map((c) => c.id)).toEqual(["b", "c"]);
    expect(filterConversationsSince(items, 0)).toHaveLength(3);
  });

  it("增量合并保护本机较新编辑并识别新增/更新/相同", () => {
    const local = [make("same", 2000, 2), make("local-new", 5000, 3), make("only-local", 4000, 1), make("remote-new", 2000, 1)];
    const remote = [make("same", 2000, 2), make("local-new", 3000, 2), make("remote-new", 6000, 4), make("added", 3500, 2)];

    const diff = computeSyncDiff(local, remote);
    expect(diff.added.map((c) => c.id)).toEqual(["added"]);
    expect(diff.updated.map((c) => c.id)).toEqual(["remote-new"]);
    expect(diff.localNewer.map((c) => c.id).sort()).toEqual(["local-new", "only-local"]);
    expect(diff.identicalCount).toBe(1);
    expect(formatSyncDiffSummary(diff)).toBe("新增 1 · 更新 1 · 保留本地较新 2 · 相同 1");

    const { merged } = mergeIncrementalConversations(local, remote);
    expect(merged).toHaveLength(5);
    expect(merged.find((c) => c.id === "local-new")?.updatedAt).toBe(5000);
    expect(merged.find((c) => c.id === "remote-new")?.updatedAt).toBe(6000);
  });
});
