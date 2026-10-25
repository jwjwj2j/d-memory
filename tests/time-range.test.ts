import { describe, expect, it } from "vitest";
import {
  filterConversationsByRange,
  rangeStart,
  type TimeRange,
} from "../src/core/time-range";
import type { DeepSeekConversation } from "../src/types";

const NOW = new Date("2026-10-23T18:00:00+08:00").getTime();
const DAY = 24 * 60 * 60 * 1000;

function conversation(sessionId: string, updatedAt?: number): DeepSeekConversation {
  return {
    sessionId,
    title: sessionId,
    messages: [{ role: "user", content: "hello" }],
    updatedAt,
  };
}

describe("time range", () => {
  it("today starts at local midnight", () => {
    const start = rangeStart("today", NOW);
    expect(start).not.toBeNull();
    expect(new Date(start as number).getHours()).toBe(0);
    expect(new Date(start as number).getDate()).toBe(23);
  });

  it("7d / 30d are rolling windows", () => {
    expect(rangeStart("7d", NOW)).toBe(NOW - 7 * DAY);
    expect(rangeStart("30d", NOW)).toBe(NOW - 30 * DAY);
    expect(rangeStart("all", NOW)).toBeNull();
  });

  it("filters by updatedAt and keeps all on all", () => {
    const conversations = [
      conversation("today", NOW - 1000),
      conversation("week", NOW - 3 * DAY),
      conversation("month", NOW - 20 * DAY),
      conversation("old", NOW - 40 * DAY),
      conversation("missing"),
    ];
    expect(filterConversationsByRange(conversations, "today", NOW).map((c) => c.sessionId)).toEqual([
      "today",
    ]);
    expect(filterConversationsByRange(conversations, "7d", NOW).map((c) => c.sessionId)).toEqual([
      "today",
      "week",
    ]);
    expect(filterConversationsByRange(conversations, "30d", NOW).map((c) => c.sessionId)).toEqual([
      "today",
      "week",
      "month",
    ]);
    expect(filterConversationsByRange(conversations, "all", NOW)).toHaveLength(5);
  });

  it("range type accepts only supported values", () => {
    const values: TimeRange[] = ["today", "7d", "30d", "all"];
    expect(values).toHaveLength(4);
  });
});
