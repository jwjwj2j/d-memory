import { describe, expect, it } from "vitest";
import {
  MEMORY_ENTRY_BUDGET_CODE_POINTS,
  buildMemoryEntriesBefore,
  normalizeMemoryEntries,
  selectMemoryEntries,
} from "../src/web/v4/memory-entries";
import type { MemoryEntry } from "../src/web/v4/types";

function entry(overrides: Partial<MemoryEntry> = {}): MemoryEntry {
  return {
    id: "e1",
    title: "项目约定",
    content: "所有回答使用中文。",
    keys: [],
    logic: "any",
    constant: false,
    position: "before",
    enabled: true,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe("normalizeMemoryEntries", () => {
  it("丢弃空正文，补齐默认字段并拆分逗号关键词", () => {
    const result = normalizeMemoryEntries([
      { id: "a", title: "设定", content: "  角色是编辑  ", keys: "项目, 写作" },
      { id: "b", title: "空", content: "  " },
    ]);
    expect(result).toHaveLength(1);
    expect(result[0].keys).toEqual(["项目", "写作"]);
    expect(result[0].logic).toBe("any");
    expect(result[0].position).toBe("before");
    expect(result[0].enabled).toBe(true);
  });

  it("超长标题与正文按码点截断", () => {
    const result = normalizeMemoryEntries([{ content: "😀".repeat(5000) }], 1);
    expect(result).toHaveLength(1);
    expect(result[0].content).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});

describe("selectMemoryEntries", () => {
  it("常驻条目即使不命中关键词也注入", () => {
    const result = selectMemoryEntries([entry({ constant: true })], "无关问题");
    expect(result.before).toHaveLength(1);
  });

  it("主关键词任一命中才激活；次关键词按 all 判定", () => {
    const entries = [
      entry({ id: "a", keys: ["写作"], secondaryKeys: ["项目", "长篇"], logic: "all" }),
      entry({ id: "b", keys: ["写作"], secondaryKeys: ["项目", "长篇"], logic: "all" }),
    ];
    const hit = selectMemoryEntries(entries, "写作 项目 长篇");
    expect(hit.before.map((item) => item.id)).toEqual(["a", "b"]);
    const missing = selectMemoryEntries(entries, "写作 项目");
    expect(missing.before).toHaveLength(0);
  });

  it("停用条目不参与", () => {
    expect(selectMemoryEntries([entry({ enabled: false, constant: true })], "任意").before).toHaveLength(0);
  });

  it("超过总预算时截断或丢弃", () => {
    const long = entry({ constant: true, content: "字".repeat(5000) });
    const result = selectMemoryEntries([long], "任意", MEMORY_ENTRY_BUDGET_CODE_POINTS);
    expect(result.before[0].content.length).toBeLessThanOrEqual(MEMORY_ENTRY_BUDGET_CODE_POINTS);
    expect(result.usedCodePoints).toBeLessThanOrEqual(MEMORY_ENTRY_BUDGET_CODE_POINTS);
  });

  it("after 位置单独分组", () => {
    const result = selectMemoryEntries(
      [entry({ constant: true, position: "after" })],
      "任意",
    );
    expect(result.before).toHaveLength(0);
    expect(result.after).toHaveLength(1);
  });
});

describe("buildMemoryEntriesBefore", () => {
  it("标题与正文都进入提示块", () => {
    const text = buildMemoryEntriesBefore([entry({ constant: true, title: "身份" })]);
    expect(text).toContain("【长期记忆条目】");
    expect(text).toContain("《身份》");
    expect(text).toContain("所有回答使用中文");
  });
});
