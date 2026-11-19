import { describe, expect, it } from "vitest";
import { mergeToolSteps } from "../src/web/v4/api";
import { toolStepCounts, toolStepsCollapsedHtml, toolStepsLiveHtml } from "../src/web/v4/components/tool-timeline";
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
    expect(html).toContain("1 次检索 · 1 个页面");
    expect(html).toContain("<details");
    expect(html).toContain("检索：Python 官网");
  });

  it("started/completed 合并为同一步，完成覆盖运行中并保留 url", () => {
    const started: ToolStep[] = [{ step: 0, kind: "read", url: "https://a.example", status: "running" }];
    const done: ToolStep[] = [{ step: 0, kind: "read", status: "done" }];
    expect(mergeToolSteps(started, done)).toEqual([
      { step: 0, kind: "read", url: "https://a.example", status: "done" },
    ]);
  });
});
