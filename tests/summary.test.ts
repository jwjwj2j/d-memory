import { describe, expect, it } from "vitest";
import {
  SUMMARY_HEADER,
  SUMMARY_KEEP_RECENT,
  applySummary,
  buildSummaryInsertion,
  buildSummaryPrompt,
  filterSummariesForMessages,
  isSummaryContextStale,
  planSummary,
  remapSummariesForBranch,
  summaryContextSnapshot,
} from "../src/web/v4/summary";
import { composeRequestMessages } from "../src/web/v4/request-context";
import type { ConversationSummary, UniversalConversation, UniversalMessage } from "../src/web/v4/types";

function message(index: number, role: "user" | "assistant" = index % 2 === 0 ? "user" : "assistant"): UniversalMessage {
  return {
    id: `m${index}`,
    role,
    content: `第 ${index} 条内容，包含一点事实。`,
    createdAt: 1700000000000 + index,
  };
}

function conversation(count: number, summaries?: ConversationSummary[]): UniversalConversation {
  return {
    id: "c1",
    title: "测试",
    platform: "deepseek",
    source: "api",
    messages: Array.from({ length: count }, (_, index) => message(index)),
    summaries,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  };
}

describe("planSummary", () => {
  it("低于阈值不触发自动摘要", () => {
    expect(planSummary(conversation(10).messages, undefined)).toBeNull();
  });

  it("新增 12 条触发，且不越过最近 6 条", () => {
    const messages = conversation(20).messages;
    const plan = planSummary(messages, undefined);
    expect(plan).not.toBeNull();
    expect(plan!.startIndex).toBe(0);
    expect(plan!.endIndex).toBe(messages.length - 1 - SUMMARY_KEEP_RECENT);
    expect(plan!.messageCount).toBe(14);
  });

  it("字数达到 6000 也触发，即使条数不足", () => {
    const messages = conversation(14).messages.map((item) => ({ ...item, content: "字".repeat(800) }));
    const plan = planSummary(messages, undefined);
    expect(plan).not.toBeNull();
    expect(plan!.charCount).toBeGreaterThanOrEqual(6000);
  });

  it("从已有摘要锚点的下一条继续，不重复摘要", () => {
    const messages = conversation(30).messages;
    const summaries: ConversationSummary[] = [
      {
        id: "s1",
        text: "旧摘要",
        coveredThroughMessageId: "m9",
        coveredCount: 10,
        createdAt: 1,
      },
    ];
    const plan = planSummary(messages, summaries);
    expect(plan!.startIndex).toBe(10);
  });

  it("锚点消息被删除后摘要失效，从 0 重新开始", () => {
    const messages = conversation(30).messages;
    const summaries: ConversationSummary[] = [
      { id: "s1", text: "旧摘要", coveredThroughMessageId: "deleted-id", createdAt: 1 },
    ];
    expect(planSummary(messages, summaries)!.startIndex).toBe(0);
    expect(filterSummariesForMessages(summaries, messages)).toEqual([]);
  });

  it("force 允许摘要较短区间，但至少 2 条", () => {
    const messages = conversation(9).messages;
    const plan = planSummary(messages, undefined, { force: true });
    expect(plan).not.toBeNull();
    expect(plan!.messageCount).toBe(3);
    expect(planSummary(conversation(7).messages, undefined, { force: true })).toBeNull();
  });
});

describe("buildSummaryPrompt", () => {
  it("包含角色前缀与上次摘要，并限制输入长度", () => {
    const messages = conversation(20).messages.map((item) => ({ ...item, content: "内容".repeat(400) }));
    const plan = planSummary(messages, undefined)!;
    const prompt = buildSummaryPrompt(messages, plan, "上次摘要");
    expect(prompt).toHaveLength(2);
    expect(prompt[0].role).toBe("system");
    expect(prompt[1].content).toContain("上次摘要");
    expect(prompt[1].content).toContain("用户：");
    expect(prompt[1].content.length).toBeLessThan(7000);
  });

  it("长输入按码点截断，不切出半个代理对", () => {
    const messages = conversation(20).messages.map((item) => ({ ...item, content: "😀".repeat(400) }));
    const plan = planSummary(messages, undefined)!;
    const prompt = buildSummaryPrompt(messages, plan);
    const text = prompt[1].content;
    expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });
});

describe("applySummary", () => {
  it("追加一条摘要并锚定到区间末条", () => {
    const base = conversation(20);
    const plan = planSummary(base.messages, undefined)!;
    const next = applySummary(base, plan, "用户在做第二批落地。", 1700000009999, "deepseek-flash");
    expect(next).toHaveLength(1);
    expect(next[0].text).toBe("用户在做第二批落地。");
    expect(next[0].coveredThroughMessageId).toBe(base.messages[plan.endIndex].id);
  });

  it("空白摘要不落库", () => {
    const base = conversation(20);
    const plan = planSummary(base.messages, undefined)!;
    expect(applySummary(base, plan, "   ", 1)).toEqual([]);
  });
});

describe("buildSummaryInsertion", () => {
  it("只注入最新且锚点有效的摘要", () => {
    const base = conversation(20);
    const summaries: ConversationSummary[] = [
      { id: "old", text: "旧", coveredThroughMessageId: "m3", createdAt: 1 },
      { id: "new", text: "新", coveredThroughMessageId: "m12", createdAt: 2 },
      { id: "dead", text: "死", coveredThroughMessageId: "gone", createdAt: 3 },
    ];
    const text = buildSummaryInsertion(base.messages, summaries);
    expect(text.startsWith(SUMMARY_HEADER)).toBe(true);
    expect(text).toContain("新");
    expect(text).not.toContain("死");
  });

  it("没有摘要返回空串", () => {
    expect(buildSummaryInsertion(conversation(3).messages, undefined)).toBe("");
  });
});

describe("remapSummariesForBranch", () => {
  it("只保留复制范围内仍存在的摘要，并换成分支消息 id", () => {
    const copied = [
      { ...message(10), id: "fork:m10", forkFromMessageId: "m10" },
      { ...message(11), id: "fork:m11", forkFromMessageId: "m11" },
    ];
    const summaries: ConversationSummary[] = [
      { id: "a", text: "范围内", coveredThroughMessageId: "m10", createdAt: 1 },
      { id: "b", text: "范围外", coveredThroughMessageId: "m2", createdAt: 2 },
    ];
    const result = remapSummariesForBranch(summaries, copied);
    expect(result).toHaveLength(1);
    expect(result[0].coveredThroughMessageId).toBe("fork:m10");
  });
});

describe("summary context snapshot", () => {
  it("生成期间新增消息，判定为已变化", () => {
    const base = conversation(20);
    const snapshot = summaryContextSnapshot(base);
    const changed = { ...base, messages: [...base.messages, message(20)] };
    expect(isSummaryContextStale(snapshot, changed)).toBe(true);
  });

  it("只改标题或 updatedAt 不算上下文变化", () => {
    const base = conversation(20);
    const snapshot = summaryContextSnapshot(base);
    expect(isSummaryContextStale(snapshot, { ...base, updatedAt: base.updatedAt + 1 })).toBe(false);
  });

  it("对话未被改动时允许落库", () => {
    const base = conversation(20);
    expect(isSummaryContextStale(summaryContextSnapshot(base), base)).toBe(false);
  });
});

describe("composeRequestMessages + summary", () => {
  it("摘要与记忆一起并入最后一条 user，历史前缀不变", () => {
    const history = [message(0), message(1)];
    const result = composeRequestMessages({
      history: history.map((item) => ({ role: item.role, content: item.content })),
      userContent: "新问题",
      memoryPrompt: "记忆块",
      summaryPrompt: "摘要块",
    });
    expect(result.summaryApplied).toBe(true);
    const last = result.messages.at(-1)!;
    expect(typeof last.content === "string" ? last.content : "").toContain("摘要块");
    expect(typeof last.content === "string" ? last.content : "").toContain("记忆块");
    expect(result.messages.slice(0, 2)).toEqual(history.map((item) => ({ role: item.role, content: item.content })));
  });
});
