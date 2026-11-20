import { describe, expect, it } from "vitest";
import { buildBudgetView, BUDGET_WARN_PERCENT } from "../src/web/v4/context-budget";
import type { ChatMessage } from "../src/web/v4/api";

describe("buildBudgetView", () => {
  it("预算为 0 时不显示", () => {
    expect(buildBudgetView([{ role: "user", content: "你好" }], 0)).toBeNull();
  });

  it("低于 70% 为正常态", () => {
    const messages: ChatMessage[] = [{ role: "user", content: "短问题" }];
    const view = buildBudgetView(messages, 1000)!;
    expect(view).not.toBeNull();
    expect(view.level).toBe("ok");
    expect(view.percent).toBeLessThan(BUDGET_WARN_PERCENT);
  });

  it("达到 70% 提示，超过 100% 标红", () => {
    const messages: ChatMessage[] = [{ role: "user", content: "字".repeat(1400) }];
    const warn = buildBudgetView(messages, 2000)!;
    expect(warn.level).toBe("warn");
    const over = buildBudgetView([{ role: "user", content: "字".repeat(3000) }], 2000)!;
    expect(over.level).toBe("over");
  });
});
