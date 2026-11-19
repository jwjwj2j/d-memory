import { escapeHtml } from "../../html";
import { safeExternalUrl } from "../external";
import type { WebSource } from "../types";

/** 站点名缺失时回退域名；非法 URL 保留原文给卡片说明。 */
export function sourceLabel(source: { url: string; site?: string }): string {
  if (source.site) return source.site;
  try {
    return new URL(source.url).hostname.replace(/^www\./, "");
  } catch {
    return source.url;
  }
}

/** 只取 ISO 日期部分，避免不同平台的 toLocaleDateString 结果不一致。 */
export function sourceDateLabel(value?: string): string {
  if (!value) return "";
  const match = /^\d{4}-\d{2}-\d{2}/.exec(value.trim());
  return match?.[0] ?? "";
}

export function sourceSnippetLabel(value?: string, max = 180): string {
  const text = value?.replace(/\s+/g, " ").trim() ?? "";
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function sourceCard(source: WebSource): string {
  const safe = safeExternalUrl(source.url);
  const site = sourceLabel(source);
  const date = sourceDateLabel(source.publishedAt);
  const snippet = sourceSnippetLabel(source.snippet);
  const meta = [site, date].filter(Boolean).join(" · ");
  return `<a class="message-source-card${safe ? "" : " is-unsafe"}" href="${escapeHtml(safe ?? "#")}" data-external-url="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(source.title)}">
    <span class="message-source-meta">${escapeHtml(meta || site)}</span>
    <span class="message-source-title">${escapeHtml(source.title)}</span>
    ${snippet ? `<span class="message-source-snippet">${escapeHtml(snippet)}</span>` : ""}
  </a>`;
}

/** 前 9 条直接显示，其余折叠；空集合返回空串，绝不渲染 0 条空卡。 */
export function sourceCardsHtml(sources: WebSource[], previewLimit = 9): string {
  if (!sources.length) return "";
  const limit = Math.max(1, previewLimit);
  const visible = sources.slice(0, limit);
  const rest = sources.slice(limit);
  const more = rest.length
    ? `<details class="message-sources-more">
        <summary>还有 ${rest.length} 条来源</summary>
        <div class="message-source-grid">${rest.map((source) => sourceCard(source)).join("")}</div>
      </details>`
    : "";
  return `<div class="message-sources" aria-label="来源">
    <div class="message-source-grid">${visible.map((source) => sourceCard(source)).join("")}</div>
    ${more}
  </div>`;
}
