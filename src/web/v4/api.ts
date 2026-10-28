import type { ApiConfig } from "./types";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface StreamHandlers {
  onDelta: (content: string) => void;
  onThinking?: (content: string) => void;
}

function chatEndpoint(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (!base) throw new Error("API 地址为空");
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

/** 流式 Chat Completions（OpenAI 兼容），返回完整回答。 */
export async function streamCompletion(
  config: ApiConfig,
  messages: ChatMessage[],
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<string> {
  if (!config.apiKey.trim()) throw new Error("请先在设置中填写 API Key");
  const fetchImpl = await getFetch();
  const response = await fetchImpl(chatEndpoint(config.baseUrl), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${config.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: config.model.trim() || "deepseek-chat",
      messages,
      stream: true,
      temperature: 0.7,
    }),
    signal,
  });
  if (!response.ok) throw new Error(await parseApiError(response));
  if (!response.body) throw new Error("API 没有返回流式响应");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";
  let thinking = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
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
          const parsed = extractDelta(JSON.parse(payload));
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
  return full.trim();
}

/** 非流式请求，用于“超长上下文提炼摘要”。 */
export async function completeOnce(config: ApiConfig, messages: ChatMessage[], signal?: AbortSignal): Promise<string> {
  if (!config.apiKey.trim()) throw new Error("请先在设置中填写 API Key");
  const fetchImpl = await getFetch();
  const response = await fetchImpl(chatEndpoint(config.baseUrl), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${config.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: config.model.trim() || "deepseek-chat",
      messages,
      stream: false,
      temperature: 0.2,
    }),
    signal,
  });
  if (!response.ok) throw new Error(await parseApiError(response));
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return data.choices?.[0]?.message?.content?.trim() ?? "";
}

export async function testConnection(config: ApiConfig): Promise<string> {
  const answer = await completeOnce(config, [
    { role: "user", content: "只回复：OK" },
  ]);
  return answer.slice(0, 40);
}
