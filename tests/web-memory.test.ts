import { describe, expect, it } from "vitest";
import { buildMemorySystemPrompt, retrieveMemory } from "../src/web/v4/memory";
import type { UniversalConversation } from "../src/web/v4/types";

function conversation(id: string, title: string, contents: string[]): UniversalConversation {
  const now = Date.now();
  return {
    id,
    title,
    platform: "deepseek",
    source: "import",
    createdAt: now,
    updatedAt: now,
    messages: contents.map((content, index) => ({
      id: `${id}-${index}`,
      role: index % 2 === 0 ? "user" : "assistant",
      content,
      createdAt: now + index,
    })),
  };
}

describe("retrieveMemory 全库检索", () => {
  it("长对话后半段也能被检索到（不再只索引前 24k 字符）", () => {
    const filler = "无关内容。".repeat(9000); // > 24k 字符
    const target = conversation("long", "超长对话", [filler, filler, "最后讨论的是数字电路设计"]);
    const results = retrieveMemory("数字电路", [target], undefined, 6);
    expect(results).toHaveLength(1);
    expect(results[0].snippet).toContain("数字电路");
    expect(results[0].messageIndex).toBe(2);
  });

  it("默认最多返回 4 条，含「全部」类提问时放宽到 10 条", () => {
    const library = Array.from({ length: 12 }, (_, index) =>
      conversation(`c${index}`, `数字电路笔记 ${index}`, [`数字电路第 ${index} 讲：组合逻辑与触发器`]),
    );
    expect(retrieveMemory("数字电路", library, undefined, 6)).toHaveLength(4);
    const everything = retrieveMemory("搜索关于数字电路的全部对话", library, undefined, 6);
    expect(everything.length).toBeGreaterThan(6);
  });

  it("功能词（搜索/全部/对话）不会压过真实关键词", () => {
    const noise = conversation("noise", "随便聊聊", ["我们搜索一下全部对话吧"]);
    const target = conversation("target", "数字电路", ["组合逻辑与触发器的设计要点"]);
    const results = retrieveMemory("搜索关于数字电路的全部对话", [noise, target], undefined, 6);
    expect(results[0].conversationId).toBe("target");
  });

  it("只有字面重叠的无关对话会被阈值丢弃，不再凑数", () => {
    const unrelated = conversation("pycharm", "PyCharm包存放位置", [
      "site-packages 目录里放着第三方包，路径在 AppData 下面",
    ]);
    expect(retrieveMemory("搜索哲学问题", [unrelated], undefined, 6)).toHaveLength(0);
  });

  it("主题相关时仍然正常召回", () => {
    const target = conversation("philosophy", "哲学问题", ["关于自由意志与决定论的讨论"]);
    const results = retrieveMemory("搜索哲学问题", [target], undefined, 6);
    expect(results).toHaveLength(1);
    expect(results[0].conversationId).toBe("philosophy");
  });

  it("系统 Prompt 不再要求数字角标，材料仍按 [记忆 N] 编号", () => {
    const prompt = buildMemorySystemPrompt([
      { conversationId: "a", title: "数字电路", snippet: "组合逻辑", score: 1 },
      { conversationId: "b", title: "触发器", snippet: "边沿触发", score: 0.9 },
    ]);
    expect(prompt).not.toContain("用 [1]、[2]");
    expect(prompt).toContain("不要输出 [1]、[2]");
    expect(prompt).toContain("[记忆 1]");
    expect(prompt).toContain("[记忆 2]");
  });
});
