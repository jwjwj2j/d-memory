import { getFetch, parseApiError, toolEndpoint } from "./api";
import { truncateByCodePoints } from "./text-boundary";
import type { ApiConfig } from "./types";

export type FetchPageReason = "timeout" | "unavailable" | "too-large" | "login" | "invalid" | "network";

export class FetchPageError extends Error {
  readonly reason: FetchPageReason;

  constructor(reason: FetchPageReason, message: string) {
    super(message);
    this.name = "FetchPageError";
    this.reason = reason;
  }
}

export interface FetchedPage {
  url: string;
  title: string;
  content: string;
  site: string;
}

interface CacheEntry {
  page: FetchedPage;
}

const pageCache = new Map<string, CacheEntry>();

function classifyStatus(status: number, message: string): FetchPageReason {
  if (status === 408 || status === 504) return "timeout";
  if (status === 413) return "too-large";
  if (status === 403) return "login";
  if (status === 404) return /login|sign in|登录|权限/i.test(message) ? "login" : "unavailable";
  return "network";
}

/** 客户端摘要只截正文，不额外调用模型，避免「打开原文」产生第二次费用。 */
export function summarizePage(content: string, max = 700): string {
  const plain = content
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[#>*\-+]+\s*/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  return truncateByCodePoints(plain, max);
}

/** 取回正文；同一 URL 命中缓存，不重复计费。 */
export async function fetchPage(config: ApiConfig, url: string, signal?: AbortSignal): Promise<FetchedPage> {
  const key = `${config.baseUrl.trim()}|${url}`;
  const cached = pageCache.get(key);
  if (cached) return cached.page;
  if (!config.apiKey.trim()) throw new FetchPageError("invalid", "请先在设置中填写 API Key");
  const timeout = new AbortController();
  const timer = window.setTimeout(() => timeout.abort(), 45_000);
  const abort = () => timeout.abort();
  if (signal) {
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  }
  try {
    const fetchImpl = await getFetch();
    const response = await fetchImpl(toolEndpoint(config.baseUrl, "fetch"), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey.trim()}`,
      },
      body: JSON.stringify({ url }),
      signal: timeout.signal,
    });
    if (!response.ok) {
      const message = await parseApiError(response);
      throw new FetchPageError(classifyStatus(response.status, message), message);
    }
    const data = (await response.json()) as { title?: unknown; content?: unknown };
    const content = typeof data.content === "string" ? data.content.trim() : "";
    if (!content) throw new FetchPageError("unavailable", "页面没有可提取的正文");
    let site = "";
    try {
      site = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      // 非法 URL 由请求层拒绝，这里只留空站点。
    }
    const page: FetchedPage = {
      url,
      title: typeof data.title === "string" && data.title.trim() ? data.title.trim() : url,
      content,
      site,
    };
    pageCache.set(key, { page });
    return page;
  } catch (error) {
    if (timeout.signal.aborted && !signal?.aborted) {
      throw new FetchPageError("timeout", "取回正文超时");
    }
    if (error instanceof FetchPageError) throw error;
    throw new FetchPageError("network", error instanceof Error ? error.message : String(error));
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export function clearFetchCache(): void {
  pageCache.clear();
}

export function fetchFallbackText(reason: FetchPageReason): string {
  if (reason === "timeout") return "取回正文超时，已改为在浏览器打开原文。";
  if (reason === "too-large") return "页面正文过大，已改为在浏览器打开原文。";
  if (reason === "login") return "页面需要登录或没有访问权限，已改为在浏览器打开原文。";
  if (reason === "invalid") return "链接无效，无法取回正文。";
  if (reason === "unavailable") return "页面没有可提取的正文，已改为在浏览器打开原文。";
  return "取回正文失败，已改为在浏览器打开原文。";
}
