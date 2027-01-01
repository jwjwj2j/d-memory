import { describe, expect, it } from "vitest";
import { buildPaletteItems, filterPaletteItems } from "../src/web/v4/command-palette";
import { DEFAULT_MODEL_PARAMETERS, type UniversalConversation } from "../src/web/v4/types";

describe("command-palette", () => {
  const conv: UniversalConversation = {
    id: "c1",
    title: "Tauri 打包排错",
    platform: "deepseek",
    source: "api",
    createdAt: 1000,
    updatedAt: 5000,
    messages: [{ id: "m1", role: "user", content: "处理 Windows 长路径", createdAt: 1000 }],
  };

  const items = buildPaletteItems({
    conversations: [conv],
    bookmarks: [
      {
        conversationId: "c1",
        conversationTitle: "Tauri 打包排错",
        messageIndex: 0,
        messageId: "m1",
        role: "assistant",
        content: "CARGO_TARGET_DIR 设置短路径",
        snippet: "CARGO_TARGET_DIR 设置短路径",
        createdAt: 4000,
      },
    ],
    memoryEntries: [
      {
        id: "mem-1",
        title: "仓库约定",
        content: "使用严格 CSS token 检查",
        keys: ["css", "stylelint"],
        logic: "any",
        constant: true,
        position: "before",
        enabled: true,
        createdAt: 1000,
        updatedAt: 1000,
      },
    ],
    providers: [
      {
        id: "p1",
        preset: "deepseek",
        alias: "主力",
        baseUrl: "https://api.deepseek.com",
        apiKey: "",
        model: "deepseek-flash",
        ...DEFAULT_MODEL_PARAMETERS,
        status: "ok",
        enabled: true,
      },
    ],
    activeProviderId: "p1",
  });

  it("空查询返回默认高优先级动作与会话", () => {
    const result = filterPaletteItems(items, "");
    expect(result.length).toBeGreaterThan(5);
    expect(result.some((item) => item.group === "action")).toBe(true);
    expect(result.some((item) => item.group === "conversation")).toBe(true);
  });

  it("支持多关键词过滤并按相关度排序", () => {
    const hit = filterPaletteItems(items, "tauri 排错");
    expect(hit[0]?.id).toBe("conversation:c1");

    const memHit = filterPaletteItems(items, "stylelint");
    expect(memHit[0]?.id).toBe("memory:mem-1");

    const themeHit = filterPaletteItems(items, "亮色");
    expect(themeHit[0]?.id).toBe("action:theme-light");
  });
});
