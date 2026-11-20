import { describe, expect, it } from "vitest";
import { buildJson } from "../src/web/v4/export";
import { parseUniversalItem } from "../src/core/platform-adapters";
import type { UniversalConversation } from "../src/web/v4/types";

const exported: UniversalConversation = {
  id: "conv-1",
  title: "导出再导入",
  platform: "deepseek",
  source: "import",
  createdAt: Date.UTC(2026, 10, 20, 2, 0, 0),
  updatedAt: Date.UTC(2026, 10, 20, 2, 5, 0),
  messages: [
    {
      id: "m1",
      role: "user",
      content: "",
      createdAt: Date.UTC(2026, 10, 20, 2, 0, 0),
      attachments: [{ name: "shot.png", size: 204_800, key: "files/shot.png", kind: "image", mime: "image/png" }],
    },
    {
      id: "m2",
      role: "assistant",
      content: "图中是一张登录页。",
      createdAt: Date.UTC(2026, 10, 20, 2, 5, 0),
      sources: [{ url: "https://example.com/login", title: "登录页设计", site: "example.com" }],
    },
  ],
};

describe("导出 JSON 再导入（自回环）", () => {
  it("附件与来源在通用适配器里保真，不因 content 为空丢消息", () => {
    const parsed = parseUniversalItem(JSON.parse(buildJson(exported)), "deepseek", "导出再导入.json");
    expect(parsed).not.toBeNull();
    expect(parsed!.title).toBe("导出再导入");
    // 只带图、不带文字的消息必须留下，否则导入后用户看不到自己发过的图。
    expect(parsed!.messages).toHaveLength(2);
    const [user, assistant] = parsed!.messages;
    expect(user.content).toBe("");
    expect(user.attachments?.[0]).toMatchObject({
      name: "shot.png",
      size: 204_800,
      key: "files/shot.png",
      kind: "image",
      mime: "image/png",
    });
    expect(assistant.sources?.[0]).toMatchObject({
      url: "https://example.com/login",
      title: "登录页设计",
      site: "example.com",
    });
  });
});
