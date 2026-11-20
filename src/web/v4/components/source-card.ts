import { escapeHtml } from "../../html";
import { safeExternalUrl } from "../external";
import { truncateByCodePoints } from "../text-boundary";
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
  return truncateByCodePoints(text, max);
}

/**
 * 站点图标的兜底直链：官方载荷里每条来源带 `site_icon`，但我们自己的历史数据
 * （以及没有该字段的第三方来源）没有。这类卡片此前只能显示首字，和其它来源一起
 * 摆在网格里会显得「缺一块」。按域名拼同一个 CDN 前缀，404 时仍回落到首字。
 */
export function fallbackSiteIcon(url: string): string | null {
  try {
    const host = new URL(url).hostname.trim().toLowerCase();
    if (!host) return null;
    return `https://cdn.deepseek.com/site-icons/${host}`;
  } catch {
    return null;
  }
}

/** 站点图标：有直链用图，缺失或加载失败时露出首字占位（失败由捕获阶段监听打 is-missing）。 */
function sourceIconHtml(source: WebSource): string {
  const explicit = source.siteIcon ? safeExternalUrl(source.siteIcon) : null;
  const icon = explicit ?? safeExternalUrl(fallbackSiteIcon(source.url) ?? "");
  const letter = escapeHtml(sourceLabel(source).trim().slice(0, 1).toUpperCase() || "?");
  const img = icon
    ? `<img class="message-source-icon-img" src="${escapeHtml(icon)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
    : "";
  return `<span class="message-source-icon${icon ? " has-icon" : ""}" aria-hidden="true">${img}<span class="message-source-icon-letter">${letter}</span></span>`;
}

function sourceCard(source: WebSource): string {
  const safe = safeExternalUrl(source.url);
  const site = sourceLabel(source);
  const date = sourceDateLabel(source.publishedAt);
  const snippet = sourceSnippetLabel(source.snippet);
  const meta = [site, date].filter(Boolean).join(" · ");
  return `<a class="message-source-card${safe ? "" : " is-unsafe"}" href="${escapeHtml(safe ?? "#")}" data-external-url="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(source.title)}">
    <span class="message-source-meta">${sourceIconHtml(source)}<span class="message-source-meta-text">${escapeHtml(meta || site)}</span></span>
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
