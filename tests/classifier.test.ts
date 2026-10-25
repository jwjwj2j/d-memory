import { describe, expect, it } from "vitest";
import { classifyAll, classifyConversation, groupByCategory } from "../src/core/classifier-rules";
import type { DeepSeekConversation } from "../src/types";

function makeConversation(text: string, title = ""): DeepSeekConversation {
  return {
    sessionId: "session-1",
    title,
    messages: [{ role: "user", content: text }],
  };
}

describe("classifyConversation", () => {
  it("按关键词归类", () => {
    expect(classifyConversation(makeConversation("Python 报错怎么调试")).category).toBe("编程开发");
    expect(classifyConversation(makeConversation("论文 文献综述 怎么写")).category).toBe("学术研究");
    expect(classifyConversation(makeConversation("SQL 数据 可视化 报表")).category).toBe("数据分析");
    expect(classifyConversation(makeConversation("今天吃什么，给个菜谱")).category).toBe("生活日常");
    expect(classifyConversation(makeConversation("随便聊聊")).category).toBe("未分类");
  });

  it("标题也参与匹配", () => {
    expect(classifyConversation(makeConversation("继续", "产品需求文档 PRD")).category).toBe("产品设计");
  });
});

describe("groupByCategory", () => {
  it("按分类聚合且不丢条目", () => {
    const grouped = groupByCategory(
      classifyAll([
        makeConversation("Python 报错"),
        makeConversation("React 组件"),
        makeConversation("论文 开题"),
      ])
    );

    expect(grouped.get("编程开发")).toHaveLength(2);
    expect(grouped.get("学术研究")).toHaveLength(1);
  });
});
