import type { ApiConfig, TokenUsage } from "./types";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface StreamHandlers {
  onDelta: (content: string) => void;
  onThinking?: (content: string) => void;
  onUsage?: (usage: TokenUsage) => void;
}

/** 连上服务器（拿到响应头）的最长等待时间。 */
const CONNECT_TIMEOUT_MS = 60_000;
/** 流式生成时两帧之间的最长空档，超过即视为卡死。 */
const STREAM_IDLE_TIMEOUT_MS = 120_000;
/** 非流式请求（摘要/搜索/测试连接）的整体超时。 */
const REQUEST_TIMEOUT_MS = 90_000;

function normalizeUsage(raw: unknown): TokenUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  const promptTokens = Math.max(0, Math.round(Number(record.prompt_tokens) || 0));
  const completionTokens = Math.max(0, Math.round(Number(record.completion_tokens) || 0));
  if (promptTokens + completionTokens === 0) return undefined;
  return {
    promptTokens,
    completionTokens,
    totalTokens: Math.max(0, Math.round(Number(record.total_tokens) || promptTokens + completionTokens)),
  };
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function apiErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return "API Key 错误，请检查设置中的 Key 是否有效。";
    if (error.status === 402) return "账户余额不足，请前往服务商控制台充值后重试。";
    if (error.status === 403) return "没有访问权限：Key 可能被禁用，或该模型不在当前套餐内。";
    if (error.status === 404) return "API 地址或模型名不存在，请检查设置里的 Base URL 与模型。";
    if (error.status === 429) return "请求过于频繁或超出限额，请稍后再试。";
    if (error.status >= 500) return `服务商暂时不可用（HTTP ${error.status}），请稍后重试。`;
    return error.message || `请求失败（HTTP ${error.status}）`;
  }
  if (error instanceof Error) return error.message;
  return String(error);
}

function chatEndpoint(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (!base) throw new Error("API 地址为空，请先在设置里填写 Base URL");
  if (base.endsWith("/chat/completions")) return base;
  return `${base}/chat/completions`;
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function getFetch(): Promise<typeof fetch> {
  if (isTauriRuntime()) {
    try {
      const plugin = (await import("@tauri-apps/plugin-http")) as { fetch: typeof fetch };
      return plugin.fetch;
    } catch {
      // 浏览器构建或插件不可用时回退到 WebView fetch。
    }
  }
  return window.fetch.bind(window);
}

async function parseApiError(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  try {
    const data = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    if (typeof data.error === "string") return data.error;
    if (data.error?.message) return data.error.message;
    if (data.message) return data.message;
  } catch {
    // 不是 JSON，直接返回截断文本。
  }
  return text.slice(0, 300) || `HTTP ${response.status}`;
}

function extractDelta(data: unknown): { content: string; thinking: string } {
  const record = data as {
    choices?: Array<{
      delta?: { content?: string; reasoning_content?: string };
      message?: { content?: string };
    }>;
  };
  const choice = record.choices?.[0];
  return {
    content: choice?.delta?.content ?? choice?.message?.content ?? "",
    thinking: choice?.delta?.reasoning_content ?? "",
  };
}

type TimeoutPhase = "connect" | "idle" | "request" | null;

interface RequestGuard {
  signal: AbortSignal;
  /** 重新计时：流式每收到一帧就刷新一次，避免长回答被总时长误杀。 */
  arm: (ms: number, phase: TimeoutPhase) => void;
  phase: () => TimeoutPhase;
  timedOut: () => boolean;
  dispose: () => void;
}

function createRequestGuard(timeoutMs: number, phase: TimeoutPhase, userSignal?: AbortSignal): RequestGuard {
  const controller = new AbortController();
  let current: TimeoutPhase = null;
  let timer: number | undefined;
  let firedByTimer = false;
  let abortedByUser = false;
  const clear = () => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
  };
  const onUserAbort = () => {
    abortedByUser = true;
    clear();
    controller.abort();
  };
  if (userSignal) {
    if (userSignal.aborted) onUserAbort();
    else userSignal.addEventListener("abort", onUserAbort, { once: true });
  }
  const guard: RequestGuard = {
    signal: controller.signal,
    arm: (ms, nextPhase) => {
      clear();
      if (controller.signal.aborted) return;
      current = nextPhase;
      firedByTimer = false;
      timer = window.setTimeout(() => {
        firedByTimer = true;
        controller.abort();
      }, ms);
    },
    phase: () => current,
    timedOut: () => firedByTimer && !abortedByUser,
    dispose: () => {
      clear();
      userSignal?.removeEventListener("abort", onUserAbort);
    },
  };
  guard.arm(timeoutMs, phase);
  return guard;
}

/** 把 fetch/读取阶段的原始异常翻译成用户能读懂的中文。 */
function translateNetworkError(error: unknown, guard: RequestGuard): unknown {
  if (guard.signal.aborted && !guard.timedOut()) return error; // 用户主动停止：原样抛 AbortError
  if (error instanceof ApiError) return error;
  const phase = guard.phase();
  if (guard.timedOut() || (error instanceof Error && error.name === "AbortError")) {
    if (phase === "connect") return new Error(`连接超时：${CONNECT_TIMEOUT_MS / 1000} 秒内没有收到响应，请检查网络、代理或 API 地址。`);
    if (phase === "idle") return new Error("生成中断：服务器超过 2 分钟没有返回新内容，请检查网络后重试。");
    return new Error(`请求超时：${REQUEST_TIMEOUT_MS / 1000} 秒内没有完成，请稍后重试。`);
  }
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error);
  if (name === "TimeoutError" || /timed? ?out/i.test(message)) {
    return new Error("请求超时：服务器响应时间过长，请检查网络或稍后重试。");
  }
  if (name === "TypeError" || /failed to fetch|load failed|networkerror|network error|connection/i.test(message)) {
    return new Error("网络不可用：无法连接到 API 服务器，请检查网络、代理或 Base URL 是否正确。");
  }
  return error;
}

/** 流式 Chat Completions（OpenAI 兼容），返回完整回答。 */
export async function streamCompletion(
  config: ApiConfig,
  messages: ChatMessage[],
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<string> {
  if (!config.apiKey.trim()) throw new Error("请先在设置中填写 API Key");
  const fetchImpl = await getFetch();
  const guard = createRequestGuard(CONNECT_TIMEOUT_MS, "connect", signal);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetchImpl(chatEndpoint(config.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: config.model.trim() || "deepseek-flash",
        messages,
        stream: true,
        stream_options: { include_usage: true },
        temperature: 0.7,
      }),
      signal: guard.signal,
    });
    if (!response.ok) throw new ApiError(response.status, await parseApiError(response));
    if (!response.body) throw new Error("API 没有返回流式响应（response.body 为空）");

    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    let thinking = "";
    let usage: TokenUsage | undefined;
    guard.arm(STREAM_IDLE_TIMEOUT_MS, "idle");

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      guard.arm(STREAM_IDLE_TIMEOUT_MS, "idle");
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() ?? "";
      for (const block of blocks) {
        for (const line of block.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            const raw = JSON.parse(payload) as { usage?: unknown };
            const parsedUsage = normalizeUsage(raw.usage);
            if (parsedUsage) usage = parsedUsage;
            const parsed = extractDelta(raw);
            if (parsed.thinking) {
              thinking += parsed.thinking;
              handlers.onThinking?.(thinking);
            }
            if (parsed.content) {
              full += parsed.content;
              handlers.onDelta(full);
            }
          } catch {
            // 忽略不完整/非 JSON 的 keep-alive 帧。
          }
        }
      }
    }
    if (usage) handlers.onUsage?.(usage);
    return full.trim();
  } catch (error) {
    throw translateNetworkError(error, guard);
  } finally {
    guard.dispose();
    reader?.releaseLock?.();
  }
}

/** 非流式请求，用于“超长上下文提炼摘要”与 AI 搜索。 */
export async function completeOnce(
  config: ApiConfig,
  messages: ChatMessage[],
  signal?: AbortSignal,
  onUsage?: (usage: TokenUsage) => void,
): Promise<string> {
  if (!config.apiKey.trim()) throw new Error("请先在设置中填写 API Key");
  const fetchImpl = await getFetch();
  const guard = createRequestGuard(REQUEST_TIMEOUT_MS, "request", signal);
  try {
    const response = await fetchImpl(chatEndpoint(config.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: config.model.trim() || "deepseek-flash",
        messages,
        stream: false,
        temperature: 0.2,
      }),
      signal: guard.signal,
    });
    if (!response.ok) throw new ApiError(response.status, await parseApiError(response));
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: unknown;
    };
    const usage = normalizeUsage(data.usage);
    if (usage) onUsage?.(usage);
    return data.choices?.[0]?.message?.content?.trim() ?? "";
  } catch (error) {
    throw translateNetworkError(error, guard);
  } finally {
    guard.dispose();
  }
}

export async function testConnection(config: ApiConfig): Promise<string> {
  const answer = await completeOnce(config, [
    { role: "user", content: "只回复：OK" },
  ]);
  return answer.slice(0, 40);
}
