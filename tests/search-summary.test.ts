import { describe, expect, it } from "vitest";
import {
  SEARCH_SUMMARY_SYSTEM_PROMPT,
  buildSearchSummaryContext,
} from "../src/web/v4/search-summary";

describe("AI 搜索摘要口径", () => {
  it("提示词不要求编号角标", () => {
    expect(SEARCH_SUMMARY_SYSTEM_PROMPT).not.toMatch(/用 \[1\]、\[2\]/);
    expect(SEARCH_SUMMARY_SYSTEM_PROMPT).toContain("不要输出 [1]、[2]");
  });

  it("材料仍按内部序号拼接，供模型对照", () => {
    const context = buildSearchSummaryContext("数字电路", [
      { conversationId: "a", title: "数字电路", snippet: "组合逻辑", score: 1 },
      { conversationId: "b", title: "触发器", snippet: "边沿触发", score: 0.9 },
    ]);
    expect(context).toContain("搜索意图：数字电路");
    expect(context).toContain("[1]《数字电路》");
    expect(context).toContain("[2]《触发器》");
  });

  it("没有命中时给出明确占位，不伪造材料", () => {
    expect(buildSearchSummaryContext("不存在", [])).toContain("（无匹配）");
  });
});
