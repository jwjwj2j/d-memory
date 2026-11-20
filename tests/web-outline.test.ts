import { describe, expect, it } from "vitest";
import { buildOutline } from "../src/web/outline";
import type { DeepSeekConversation } from "../src/types";

function conversation(
  messages: Array<{ role: "user" | "assistant"; content: string }>,
): DeepSeekConversation {
  return {
    sessionId: "s1",
    title: "测试对话",
    messages: messages.map((message, index) => ({
      id: String(index),
      role: message.role,
      content: message.content,
    })),
  };
}

describe("buildOutline", () => {
  it("只提取用户提问，并保留消息下标", () => {
    const outline = buildOutline(
      conversation([
        { role: "user", content: "如何修复 React 报错" },
        { role: "assistant", content: "先看调用栈" },
        { role: "user", content: "那 TypeScript 类型怎么补" },
      ]),
    );
    expect(outline).toHaveLength(2);
    expect(outline[0]).toMatchObject({ messageIndex: 0, label: "如何修复 React 报错" });
    expect(outline[1].messageIndex).toBe(2);
  });

  it("过滤你好、继续等无意义短消息", () => {
    const outline = buildOutline(
      conversation([
        { role: "user", content: "你好" },
        { role: "user", content: "继续" },
        { role: "user", content: "谢谢！" },
        { role: "user", content: "请分析这段 SQL 的执行计划" },
      ]),
    );
    expect(outline).toHaveLength(1);
    expect(outline[0].label).toContain("执行计划");
  });

  it("超过 15 个字符截断并加省略号", () => {
    const longText = "关于 React 组件重复渲染和 useEffect 依赖数组的排查方法";
    const outline = buildOutline(conversation([{ role: "user", content: longText }]));
    expect(outline).toHaveLength(1);
    expect(outline[0].label).toBe("关于 React 组件重复渲染…");
    expect(outline[0].fullText).toBe(longText);
  });

  it("清洗 Markdown 标记后再生成标题", () => {
    const outline = buildOutline(
      conversation([{ role: "user", content: "## 标题\n\n- **重点** 看 `code` 和 [链接](https://example.com)" }]),
    );
    expect(outline).toHaveLength(1);
    expect(outline[0].label).toContain("标题");
    expect(outline[0].label).not.toContain("**");
    expect(outline[0].label).not.toContain("https://");
  });

  it("emoji 标题按码点截断，不出现半个字符", () => {
    const emoji = "😀".repeat(20);
    const outline = buildOutline(conversation([{ role: "user", content: emoji }]));
    expect(outline).toHaveLength(1);
    expect(outline[0].label).toBe(`${"😀".repeat(15)}…`);
  });
});
