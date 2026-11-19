import { getFetch, parseApiError, toolEndpoint } from "./api";
import type { ApiConfig } from "./types";

export const OCR_MAX_BYTES = 100 * 1024 * 1024;
export const OCR_MAX_PAGES = 1000;
export const OCR_TIMEOUT_MS = 180_000;

export type OcrErrorReason =
  | "too-large"
  | "pages"
  | "encrypted"
  | "timeout"
  | "unsupported"
  | "empty"
  | "rate"
  | "balance"
  | "auth"
  | "network";

export class OcrError extends Error {
  readonly reason: OcrErrorReason;

  constructor(reason: OcrErrorReason, message: string) {
    super(message);
    this.name = "OcrError";
    this.reason = reason;
  }
}

export interface OcrPageResult {
  index: number;
  text: string;
}

export interface OcrResult {
  pages: OcrPageResult[];
  pageCount: number;
  chars: number;
}

export interface OcrRequestOptions {
  signal?: AbortSignal;
  onProgress?: (page: number, total: number) => void;
}

const IMAGE_EXTENSIONS = /\.(png|jpe?g|webp|bmp|tiff?|gif)$/i;

export function isOcrCandidate(file: File): boolean {
  return /\.pdf$/i.test(file.name) || file.type === "application/pdf" || file.type.startsWith("image/") || IMAGE_EXTENSIONS.test(file.name);
}

/** 上传前只做本地可判定的拦截；页数从 PDF 结构里估算，不加载 PDF 渲染器。 */
export async function inspectOcrFile(file: File): Promise<{ pages: number; encrypted: boolean }> {
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
    return { pages: 1, encrypted: false };
  }
  try {
    const text = new TextDecoder("latin1").decode(await file.arrayBuffer());
    const encrypted = /\/Encrypt\b/.test(text);
    const pageObjects = text.match(/\/Type\s*\/Page\b/g)?.length ?? 0;
    const countValues = [...text.matchAll(/\/Count\s+(\d+)/g)].map((match) => Number(match[1]));
    const pages = Math.max(pageObjects, ...countValues.filter((value) => Number.isFinite(value)), 0);
    return { pages: Math.max(1, pages), encrypted };
  } catch {
    return { pages: 1, encrypted: false };
  }
}

export function ocrPreflightText(file: File, pages: number, encrypted: boolean): string | undefined {
  if (file.size > OCR_MAX_BYTES) return `文件 ${(file.size / 1024 / 1024).toFixed(1)} MB，超过 100 MB 上限`;
  if (pages > OCR_MAX_PAGES) return `文档约 ${pages} 页，超过 ${OCR_MAX_PAGES} 页上限，请先拆分`;
  if (encrypted) return "文档已加密，请先解除密码后再识别";
  return undefined;
}

function classifyOcrStatus(status: number, message: string): OcrErrorReason {
  if (status === 413) return "too-large";
  if (status === 408 || status === 504) return "timeout";
  if (status === 415) return "unsupported";
  if (status === 429) return "rate";
  if (status === 402) return "balance";
  if (status === 401 || status === 403) return "auth";
  if (/encrypt|password|密码|加密/i.test(message)) return "encrypted";
  return "network";
}

export function ocrErrorText(reason: OcrErrorReason): string {
  if (reason === "too-large") return "文件超过 100 MB，请压缩或拆分后再识别";
  if (reason === "pages") return `文档超过 ${OCR_MAX_PAGES} 页，请先拆分`;
  if (reason === "encrypted") return "文档已加密，请先解除密码";
  if (reason === "timeout") return "识别超时，请稍后重试；已识别的页不会丢失";
  if (reason === "unsupported") return "该格式不支持识别，请换成 PDF、PNG 或 JPG";
  if (reason === "empty") return "没有识别到文字，请换一份清晰的文件";
  if (reason === "rate") return "识别请求过于频繁，请稍后重试";
  if (reason === "balance") return "账户余额不足，请充值后重试";
  if (reason === "auth") return "API Key 没有 OCR 权限，请检查 Key";
  return "识别失败，请检查网络后重试";
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

/** 一次上传、全部页一次返回；进度按响应页序逐页推进，保证单调且不越界。 */
export async function ocrDocument(
  config: ApiConfig,
  file: File,
  options: OcrRequestOptions = {},
): Promise<OcrResult> {
  if (!config.apiKey.trim()) throw new OcrError("auth", "请先在设置中填写 API Key");
  if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const timeout = new AbortController();
  const timer = window.setTimeout(() => timeout.abort(), OCR_TIMEOUT_MS);
  const abort = () => timeout.abort();
  options.signal?.addEventListener("abort", abort, { once: true });
  try {
    const body = new FormData();
    body.append("file", file);
    body.append("purpose", "rich_layout_recognition");
    const fetchImpl = await getFetch();
    const response = await fetchImpl(toolEndpoint(config.baseUrl, "ocr"), {
      method: "POST",
      headers: { authorization: `Bearer ${config.apiKey.trim()}` },
      body,
      signal: timeout.signal,
    });
    if (!response.ok) {
      const message = await parseApiError(response);
      throw new OcrError(classifyOcrStatus(response.status, message), message);
    }
    const data = (await response.json()) as {
      page_count?: unknown;
      pages?: Array<{ index?: unknown; text?: unknown }>;
    };
    const pageCount = typeof data.page_count === "number" ? data.page_count : data.pages?.length ?? 0;
    if (pageCount > OCR_MAX_PAGES) throw new OcrError("pages", `文档 ${pageCount} 页，超过上限`);
    if (!Array.isArray(data.pages) || data.pages.length === 0) {
      throw new OcrError("empty", "没有识别到页面");
    }
    const total = Math.max(1, pageCount || data.pages.length);
    const pages: OcrPageResult[] = [];
    const seen = new Set<number>();
    for (let position = 0; position < data.pages.length; position += 1) {
      if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const raw = data.pages[position];
      const index = typeof raw.index === "number" ? raw.index : position;
      if (seen.has(index)) continue;
      seen.add(index);
      pages.push({ index, text: typeof raw.text === "string" ? raw.text : "" });
      const page = Math.min(position + 1, total);
      options.onProgress?.(page, total);
      await yieldToUi();
    }
    const chars = pages.reduce((sum, page) => sum + page.text.length, 0);
    if (chars === 0) throw new OcrError("empty", "没有识别到文字");
    return { pages, pageCount: Math.min(total, OCR_MAX_PAGES), chars };
  } catch (error) {
    if (error instanceof OcrError) throw error;
    if (timeout.signal.aborted && !options.signal?.aborted) throw new OcrError("timeout", "识别超时");
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    throw new OcrError("network", error instanceof Error ? error.message : String(error));
  } finally {
    window.clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
  }
}
