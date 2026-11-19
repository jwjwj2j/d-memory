import { escapeHtml } from "../../html";
import type { ToolStep } from "../types";

function stepLabel(step: ToolStep): string {
  if (step.kind === "search") {
    const queries = step.queries?.filter(Boolean).join("、");
    return queries ? `检索：${queries}` : "检索网页";
  }
  return step.title || step.url || "打开页面";
}

function statusLabel(step: ToolStep): string {
  if (step.status === "running") return "进行中";
  if (step.status === "failed") return step.error ? `失败：${step.error}` : "失败";
  return "";
}

function stepRow(step: ToolStep): string {
  const status = statusLabel(step);
  return `<div class="tool-step is-${step.status}" data-tool-step="${step.step}" data-tool-kind="${step.kind}">
    <span class="tool-step-dot" aria-hidden="true"></span>
    <span class="tool-step-label">${escapeHtml(stepLabel(step))}</span>
    ${status ? `<span class="tool-step-status">${escapeHtml(status)}</span>` : ""}
  </div>`;
}

/** 流式期间展开的过程；没有步骤就返回空串。 */
export function toolStepsLiveHtml(steps: ToolStep[]): string {
  if (!steps.length) return "";
  return `<div class="message-tool-steps is-live" aria-label="联网过程">
    <div class="tool-step-list">${steps.map((step) => stepRow(step)).join("")}</div>
  </div>`;
}

export function toolStepCounts(steps: ToolStep[]): { searches: number; reads: number } {
  let searches = 0;
  let reads = 0;
  for (const step of steps) {
    if (step.kind === "search") searches += 1;
    else reads += 1;
  }
  return { searches, reads };
}

/** 收尾后只留一行折叠摘要；没有工具事件就不渲染。 */
export function toolStepsCollapsedHtml(steps: ToolStep[]): string {
  if (!steps.length) return "";
  const { searches, reads } = toolStepCounts(steps);
  const summary = `${searches} 次检索 · ${reads} 个页面`;
  return `<details class="message-tool-steps is-collapsed">
    <summary><span class="tool-steps-summary">${summary}</span></summary>
    <div class="tool-step-list">${steps.map((step) => stepRow(step)).join("")}</div>
  </details>`;
}
