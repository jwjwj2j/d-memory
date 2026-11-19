import { ApiError, apiErrorText, getFetch, parseApiError, toolEndpoint } from "./api";
import type { ApiConfig, MemoryReference } from "./types";

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
  summary: string;
  content: string;
  site?: string;
  publishedAt?: string;
  score: number;
  authority?: number;
}

interface RawSearchResult {
  title?: unknown;
  url?: unknown;
  snippet?: unknown;
  summary?: unknown;
  content?: unknown;
  site_name?: unknown;
  date?: unknown;
  rerank_score?: unknown;
  authority?: unknown;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Search API 返回 `results`；缺 URL 的结果丢弃，避免空卡。 */
export function normalizeSearchResults(data: unknown): SearchHit[] {
  if (!data || typeof data !== "object") return [];
  const record = data as { results?: unknown };
  if (!Array.isArray(record.results)) return [];
  const list: SearchHit[] = [];
  for (const raw of record.results) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as RawSearchResult;
    const url = text(item.url);
    if (!url) continue;
    list.push({
      title: text(item.title) || url,
      url,
      snippet: text(item.snippet),
      summary: text(item.summary),
      content: text(item.content),
      site: text(item.site_name) || undefined,
      publishedAt: text(item.date) || undefined,
      score: Number.isFinite(Number(item.rerank_score)) ? Number(item.rerank_score) : 0,
      authority: Number.isFinite(Number(item.authority)) ? Number(item.authority) : undefined,
    });
  }
  return list;
}

const searchCache = new Map<string, SearchHit[]>();

function cacheKey(config: ApiConfig, query: string): string {
  return `${config.baseUrl.trim()}|${config.model}|${query}`;
}

/** 独立检索；同一 query 命中缓存不再请求。调用方负责官方地址与开关判断。 */
export async function searchWeb(
  config: ApiConfig,
  query: string,
  signal?: AbortSignal,
  count = 8,
): Promise<SearchHit[]> {
  const key = cacheKey(config, query);
  const cached = searchCache.get(key);
  if (cached) return cached;
  if (!config.apiKey.trim()) throw new Error("请先在设置中填写 API Key");
  const fetchImpl = await getFetch();
  const timeout = new AbortController();
  const timer = window.setTimeout(() => timeout.abort(), 60_000);
  const abort = () => timeout.abort();
  if (signal) {
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  }
  try {
    const response = await fetchImpl(toolEndpoint(config.baseUrl, "search"), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey.trim()}`,
      },
      body: JSON.stringify({ query, count: Math.min(50, Math.max(1, count)), need_content: false }),
      signal: timeout.signal,
    });
    if (!response.ok) throw new ApiError(response.status, await parseApiError(response));
    const hits = normalizeSearchResults(await response.json());
    searchCache.set(key, hits);
    return hits;
  } catch (error) {
    if (timeout.signal.aborted && !signal?.aborted) throw new Error("检索超时，请稍后重试。");
    throw new ApiError(
      error instanceof ApiError ? error.status : 0,
      apiErrorText(error),
    );
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export function clearSearchCache(): void {
  searchCache.clear();
}

export type MergedSearchHit =
  | { kind: "local"; score: number; ref: MemoryReference }
  | { kind: "web"; score: number; hit: SearchHit };

/**
 * 本地命中与网页命中统一排序：网页 rerank 0–3 归一化，本地 score 保持原值。
 * 网页按 URL 去重；本地不参与 URL 去重。
 */
export function mergeSearchHits(localRefs: MemoryReference[], webHits: SearchHit[]): MergedSearchHit[] {
  const seen = new Set<string>();
  const uniqueWeb: SearchHit[] = [];
  for (const hit of webHits) {
    if (seen.has(hit.url)) continue;
    seen.add(hit.url);
    uniqueWeb.push(hit);
  }
  const merged: MergedSearchHit[] = [
    ...localRefs.map((ref) => ({ kind: "local" as const, score: ref.score, ref })),
    ...uniqueWeb.map((hit) => ({ kind: "web" as const, score: Math.min(1, Math.max(0, hit.score / 3)), hit })),
  ];
  return merged.sort((a, b) => b.score - a.score);
}
