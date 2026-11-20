import { describe, expect, it } from "vitest";
import { mergeToolSteps } from "../src/web/v4/api";
import {
  toolStepCounts,
  toolStepSummary,
  toolStepsCollapsedHtml,
  toolStepsLiveHtml,
} from "../src/web/v4/components/tool-timeline";
import type { ToolStep } from "../src/web/v4/types";

const steps: ToolStep[] = [
  { step: 0, kind: "search", queries: ["Python 官网"], status: "done" },
  { step: 1, kind: "read", url: "https://example.com", title: "示例页面", status: "failed", error: "读取被拒绝" },
];

describe("tool timeline", () => {
  it("计数检索与页面，空列表不渲染", () => {
    expect(toolStepCounts(steps)).toEqual({ searches: 1, reads: 1 });
    expect(toolStepsCollapsedHtml([])).toBe("");
  });

  it("流式展示检索词与页面，并标失败", () => {
    const html = toolStepsLiveHtml(steps);
    expect(html).toContain("检索：Python 官网");
    expect(html).toContain("示例页面");
    expect(html).toContain("失败：读取被拒绝");
  });

  it("收尾折叠成一行摘要，展开后保留步骤", () => {
    const html = toolStepsCollapsedHtml(steps);
    expect(html).toContain("1 次检索 · 1 个网页");
    expect(html).toContain("<details");
    expect(html).toContain("检索：Python 官网");
  });

  it("网页数按来源数算，避免「0 次检索 · 2 个页面」旁边摆着 14 张来源卡", () => {
    // 真实载荷常常只给 sources，没有独立的 read 步骤。
    const searchOnly: ToolStep[] = [{ step: 0, kind: "search", queries: ["千叶网"], status: "done" }];
    expect(toolStepSummary(searchOnly, 0)).toBe("1 次检索 · 0 个网页");
    expect(toolStepSummary(searchOnly, 14)).toBe("1 次检索 · 14 个网页");
    // 连 search 步骤都没有、只有来源时，至少算 1 次检索。
    expect(toolStepSummary([], 3)).toBe("1 次检索 · 3 个网页");
  });

  it("多个检索词去重后计数，不受重复 query 影响", () => {
    const repeated: ToolStep[] = [
      { step: 0, kind: "search", queries: ["Python 官网"], status: "done" },
      { step: 1, kind: "search", queries: ["python 官网", "asyncio 文档"], status: "done" },
    ];
    expect(toolStepSummary(repeated, 0)).toBe("2 次检索 · 0 个网页");
    expect(toolStepsCollapsedHtml(repeated, 0)).toContain("2 次检索 · 0 个网页");
  });

  it("started/completed 合并为同一步，完成覆盖运行中并保留 url", () => {
    const started: ToolStep[] = [{ step: 0, kind: "read", url: "https://a.example", status: "running" }];
    const done: ToolStep[] = [{ step: 0, kind: "read", status: "done" }];
    expect(mergeToolSteps(started, done)).toEqual([
      { step: 0, kind: "read", url: "https://a.example", status: "done" },
    ]);
  });
});
