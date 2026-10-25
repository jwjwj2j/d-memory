import { describe, expect, it } from "vitest";
import type { DeepSeekConversation } from "../src/types";
import {
  conversationTimestamp,
  countTimeFilters,
  groupByMonth,
  matchesTimeFilter,
  timeFilterBounds,
} from "../src/web/time";

const NOW = new Date(2026, 9, 20, 12, 0, 0).getTime(); // 2026-10-20 12:00 本地时间

function conversation(id: string, updatedAt?: number): DeepSeekConversation {
  return {
    sessionId: id,
    title: id,
    messages: [],
    ...(updatedAt ? { updatedAt } : {}),
  };
}

function local(year: number, month: number, day: number, hour = 12, minute = 0): number {
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

describe("时间筛选", () => {
  it("今天 / 昨天按自然日切分", () => {
    expect(matchesTimeFilter(conversation("today", local(2026, 10, 20, 8)), "today", NOW)).toBe(true);
    expect(matchesTimeFilter(conversation("yesterday", local(2026, 10, 19, 23)), "today", NOW)).toBe(false);
    expect(matchesTimeFilter(conversation("yesterday", local(2026, 10, 19, 23)), "yesterday", NOW)).toBe(true);
    expect(matchesTimeFilter(conversation("today", local(2026, 10, 20, 0)), "yesterday", NOW)).toBe(false);
  });

  it("近 7 天包含今天、不含第 8 天", () => {
    expect(matchesTimeFilter(conversation("edge", local(2026, 10, 14, 0)), "last7", NOW)).toBe(true);
    expect(matchesTimeFilter(conversation("outside", local(2026, 10, 13, 23, 59)), "last7", NOW)).toBe(false);
    expect(matchesTimeFilter(conversation("today", local(2026, 10, 20, 9)), "last7", NOW)).toBe(true);
  });

  it("近 30 天与今年边界", () => {
    expect(matchesTimeFilter(conversation("edge", local(2026, 9, 21, 0)), "last30", NOW)).toBe(true);
    expect(matchesTimeFilter(conversation("outside", local(2026, 9, 20, 23, 59)), "last30", NOW)).toBe(false);
    expect(matchesTimeFilter(conversation("new-year", local(2026, 1, 1, 0)), "thisYear", NOW)).toBe(true);
    expect(matchesTimeFilter(conversation("old", local(2025, 12, 31, 23)), "thisYear", NOW)).toBe(false);
    expect(matchesTimeFilter(conversation("old", local(2025, 12, 31, 23)), "earlier", NOW)).toBe(true);
  });

  it("无时间戳的对话只出现在全部时间", () => {
    const undated = conversation("undated");
    expect(matchesTimeFilter(undated, "all", NOW)).toBe(true);
    expect(matchesTimeFilter(undated, "today", NOW)).toBe(false);
    expect(matchesTimeFilter(undated, "earlier", NOW)).toBe(false);
  });

  it("统计各时间桶数量", () => {
    const list = [
      conversation("today", local(2026, 10, 20, 9)),
      conversation("yesterday", local(2026, 10, 19, 9)),
      conversation("this-year", local(2026, 2, 1)),
      conversation("old", local(2025, 2, 1)),
      conversation("undated"),
    ];
    const counts = countTimeFilters(list, NOW);
    expect(counts.all).toBe(5);
    expect(counts.today).toBe(1);
    expect(counts.yesterday).toBe(1);
    expect(counts.last7).toBe(2);
    expect(counts.thisYear).toBe(3);
    expect(counts.earlier).toBe(1);
  });

  it("时间边界是左闭右开", () => {
    const bounds = timeFilterBounds("yesterday", NOW);
    expect(bounds.from).toBe(local(2026, 10, 19, 0));
    expect(bounds.to).toBe(local(2026, 10, 20, 0));
  });
});

describe("按月份分组", () => {
  it("按更新时间倒序分组，未知时间放最后", () => {
    const october = conversation("oct", local(2026, 10, 2));
    const september = conversation("sep", local(2026, 9, 30));
    const undated = conversation("unknown");
    const groups = groupByMonth([september, undated, october]);
    expect(groups.map((group) => group.key)).toEqual(["2026-10", "2026-09", "unknown"]);
    expect(groups[0].label).toBe("2026 年 10 月");
    expect(groups[2].conversations).toEqual([undated]);
  });

  it("缺少 updatedAt 时依次退回 createdAt 和最后一条消息", () => {
    const withCreated = { ...conversation("created"), createdAt: local(2026, 3, 2) };
    expect(conversationTimestamp(withCreated)).toBe(local(2026, 3, 2));

    const withMessage: DeepSeekConversation = {
      sessionId: "message",
      title: "message",
      messages: [
        { role: "user", content: "一", createdAt: local(2026, 4, 1) },
        { role: "assistant", content: "二", createdAt: local(2026, 4, 3) },
      ],
    };
    expect(conversationTimestamp(withMessage)).toBe(local(2026, 4, 3));
  });

  it("秒级时间戳会被换算成毫秒", () => {
    const seconds = 1_790_000_000;
    expect(conversationTimestamp(conversation("seconds", seconds))).toBe(seconds * 1000);
  });
});
