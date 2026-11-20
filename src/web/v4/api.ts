import type { ApiConfig, MessageTerminal, ToolStep, TokenUsage, WebSource } from "./types";
import { normalizeModelParameters } from "./types";
import { safeExternalUrl } from "./external";
import { codePointLength, sliceByCodePoints, truncateByCodePoints } from "./text-boundary";

/** 文本片段或图像片段；兼容 OpenAI 多模态 content 数组。 */
export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ChatContentPart[];
}

/**
 * 粗略 token 估算：中日韩字符约 1 token/字，其他字符约 1 token/3.6 字；
 * 图片按 1024 tokens/张计。只用于客户端上下文预算，不替代服务端计费。
 */
function estimateTextTokens(text: string): number {
  let cjk = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (
      (code >= 0x3400 && code <= 0x9fff) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1;
    }
  }
  const other = Math.max(0, text.length - cjk);
  return Math.ceil(cjk * 1.05 + other / 3.6);
}

export function estimateMessageTokens(message: ChatMessage): number {
  const overhead = 4;
  if (typeof message.content === "string") return overhead + estimateTextTokens(message.content);
  let tokens = overhead;
  for (const part of message.content) {
    if (part.type === "text") tokens += estimateTextTokens(part.text);
    else tokens += 1024;
  }
  return tokens;
}

export interface ContextTrimResult {
  messages: ChatMessage[];
  /** 被丢弃的历史消息条数；0 表示未触发预算。 */
  dropped: number;
  estimatedTokens: number;
}

export interface ContextCompactionResult extends ContextTrimResult {
  /** 是否注入了“较早历史压缩”提示。 */
  digestApplied: boolean;
}

function messageText(message: ChatMessage): string {
  if (typeof message.content === "string") return message.content;
  return message.content
    .map((part) => (part.type === "text" ? part.text : "[图片]"))
    .join(" ");
}

function clipTextToTokens(text: string, maxTokens: number): string {
  if (maxTokens <= 0) return "";
  if (estimateTextTokens(text) <= maxTokens) return text;
  let size = Math.max(1, codePointLength(text));
  while (size > 1) {
    const candidate = `${sliceByCodePoints(text, size).trimEnd()}…`;
    if (estimateTextTokens(candidate) <= maxTokens) return candidate;
    size = Math.floor(size * 0.8);
  }
  return "…";
}

/** 把被省略的较早消息压成短提示：只取最近几条，避免摘要本身再次撑爆预算。 */
function buildEarlierDigest(messages: ChatMessage[], maxTokens: number): string {
  // 预算越小，只保留最近两条（通常是最后一轮问答），避免第一条就把额度吃光。
  const maxMessages = maxTokens >= 200 ? 6 : maxTokens >= 120 ? 4 : 2;
  const picked = messages.slice(-maxMessages);
  const perLine = Math.max(30, Math.min(180, Math.floor((maxTokens / Math.max(1, picked.length)) * 1.1)));
  const lines = picked.map((message) => {
    const role = message.role === "assistant" ? "助手" : "用户";
    const text = messageText(message).replace(/\s+/g, " ").trim();
    if (!text) return "";
    const limit = message.role === "assistant" ? Math.min(120, perLine) : perLine;
    return `${role}：${truncateByCodePoints(text, limit)}`;
  }).filter(Boolean);
  if (lines.length === 0) return "";
  return clipTextToTokens(lines.join("\n"), maxTokens);
}

/**
 * 预算超限时的本地压缩：保留 system、最后一条和尽可能多的尾部，
 * 把更早的消息压成一条 system 提示。不发起额外模型调用，不修改本地会话。
 */
export function compactMessagesToContext(messages: ChatMessage[], contextTokens: number): ContextCompactionResult {
  const estimatedTokens = messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
  if (contextTokens <= 0 || messages.length <= 1 || estimatedTokens <= contextTokens) {
    return { messages, dropped: 0, estimatedTokens, digestApplied: false };
  }
  const systems = messages.filter((message) => message.role === "system");
  const conversation = messages.filter((message) => message.role !== "system");
  if (conversation.length === 0) {
    return { messages, dropped: 0, estimatedTokens, digestApplied: false };
  }

  const systemTokens = systems.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
  const digestBudget = Math.min(1000, Math.max(80, Math.floor(contextTokens * 0.15)));
  const last = conversation[conversation.length - 1];
  const kept: ChatMessage[] = [last];
  let used = systemTokens + estimateMessageTokens(last);
  let start = conversation.length - 1;
  for (let index = conversation.length - 2; index >= 0; index -= 1) {
    const message = conversation[index];
    const cost = estimateMessageTokens(message);
    // 给压缩提示预留空间；最后一条即使自己就超预算也始终保留。
    if (kept.length > 1 && used + cost > contextTokens - digestBudget) break;
    if (kept.length === 1 && used + cost > contextTokens - digestBudget) break;
    used += cost;
    kept.unshift(message);
    start = index;
  }
  // 历史起点不能是 assistant；把这条也归入待压缩前缀，避免出现孤立回答。
  while (kept.length > 1 && kept[0].role === "assistant") {
    kept.shift();
    start += 1;
  }

  const prefix = conversation.slice(0, start);
  if (prefix.length === 0) {
    return {
      messages: [...systems, ...kept],
      dropped: conversation.length - kept.length,
      estimatedTokens: used,
      digestApplied: false,
    };
  }
  let digest = buildEarlierDigest(prefix, digestBudget);
  if (!digest) {
    return {
      messages: [...systems, ...kept],
      dropped: conversation.length - kept.length,
      estimatedTokens: used,
      digestApplied: false,
    };
  }
  let digestMessage: ChatMessage = {
    role: "system",
    content: `【较早历史压缩】以下内容来自本次请求前被省略的较早对话，仅用于保持指代、目标与已做决定连续，不要向用户复述：\n${digest}`,
  };
  let combined = [...systems, digestMessage, ...kept];
  let total = combined.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
  if (total > contextTokens) {
    const available = contextTokens - systemTokens - kept.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
    if (available <= 8) {
      combined = [...systems, ...kept];
      digestMessage = { role: "system", content: "" };
      digest = "";
    } else {
      const header = "【较早历史压缩】以下内容来自本次请求前被省略的较早对话，仅用于保持指代、目标与已做决定连续，不要向用户复述：\n";
      digest = clipTextToTokens(digest, Math.max(1, available - estimateTextTokens(header)));
      digestMessage = { role: "system", content: `${header}${digest}` };
      combined = [...systems, digestMessage, ...kept];
      total = combined.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
    }
  }
  return {
    messages: combined,
    dropped: messages.length - combined.length + (digest ? 1 : 0),
    estimatedTokens: total,
    digestApplied: Boolean(digest),
  };
}

/**
 * 按客户端预算裁剪历史：保留全部 system 提示和最后一条消息，
 * 再从后往前补历史；若补进来的第一条是 assistant（缺少对应提问），继续往前丢。
 */
export function trimMessagesToContext(messages: ChatMessage[], contextTokens: number): ContextTrimResult {
  const estimatedTokens = messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
  if (contextTokens <= 0 || messages.length <= 1 || estimatedTokens <= contextTokens) {
    return { messages, dropped: 0, estimatedTokens };
  }
  const systems = messages.filter((message) => message.role === "system");
  const conversation = messages.filter((message) => message.role !== "system");
  if (conversation.length === 0) return { messages, dropped: 0, estimatedTokens };

  let used = systems.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
  const kept: ChatMessage[] = [];
  const last = conversation[conversation.length - 1];
  used += estimateMessageTokens(last);
  kept.push(last);
  for (let index = conversation.length - 2; index >= 0; index -= 1) {
    const message = conversation[index];
    const cost = estimateMessageTokens(message);
    if (used + cost > contextTokens) break;
    used += cost;
    kept.unshift(message);
  }
  // 历史起点不能是 assistant，否则会出现没有提问的孤立回答。
  while (kept.length > 1 && kept[0].role === "assistant") kept.shift();
  return {
    messages: [...systems, ...kept],
    dropped: messages.length - systems.length - kept.length,
    estimatedTokens: used,
  };
}

/**
 * 服务端要求 user / assistant 交替出现。导入会话经常把一段回答拆成多条
 * assistant，或整段以 assistant 开头；这样的历史直接发送会被拒
 * （an assistant message must follow a user message）。这里在发请求前
 * 合并相邻同角色消息，并丢掉开头没有提问支撑的 assistant。
 */
export function normalizeMessageRoles(messages: ChatMessage[]): ChatMessage[] {
  const systems: ChatMessage[] = [];
  const turns: ChatMessage[] = [];
  for (const message of messages) {
    if (message.role === "system") {
      systems.push(message);
      continue;
    }
    const last = turns[turns.length - 1];
    if (last && last.role === message.role) {
      const previous = typeof last.content === "string" ? last.content : "";
      const next = typeof message.content === "string" ? message.content : "";
      last.content = previous && next ? `${previous}\n\n${next}` : previous || next;
      continue;
    }
    turns.push({ ...message });
  }
  while (turns.length > 0 && turns[0].role === "assistant") turns.shift();
  return [...systems, ...turns];
}

export interface StreamHandlers {
  onDelta: (content: string) => void;
  onThinking?: (content: string) => void;
  onUsage?: (usage: TokenUsage) => void;
  /** 收尾时一次到达的来源（带正文区间），用于渲染角标与来源行。 */
  onSources?: (sources: WebSource[]) => void;
  /** 工具步骤增量；已按 step 合并，调用方直接整体替换即可。 */
  onSteps?: (steps: ToolStep[]) => void;
}

/** streamChat 的可选能力开关；只有官方地址才真正下发工具与思考参数。 */
export interface StreamChatOptions {
  webSearch?: boolean;
  /** 深度思考；undefined 不下发，沿用服务端默认（开启）。 */
  thinking?: boolean;
}

export interface StreamChatResult {
  content: string;
  thinking: string;
  sources: WebSource[];
  toolSteps: ToolStep[];
  usage?: TokenUsage;
  /** 服务端给出的结束原因；正常 stop 为 "stop"。 */
  finishReason?: string;
}

/** 一帧 SSE 归一化结果；纯函数，方便用探针存档做单测。 */
export interface ParsedStreamEvent {
  content: string;
  thinking: string;
  sources: WebSource[];
  /** 本帧出现的工具步骤；已归一化，调用方按 step 合并。 */
  toolSteps: ToolStep[];
  /** 本帧出现的工具事件条数（深度搜索时间线用）。 */
  toolEventCount: number;
  usage?: TokenUsage;
  /** 本帧给出的结束原因；没有该字段时为空。 */
  finishReason?: string;
  /** HTTP 200 流里的无名错误帧：只保留服务端原文，交给调用方抛出。 */
  errorMessage?: string;
  finished: boolean;
}

/** 连上服务器（拿到响应头）的最长等待时间。 */
const CONNECT_TIMEOUT_MS = 60_000;
/** 流式生成时两帧之间的最长空档，超过即视为卡死。 */
const STREAM_IDLE_TIMEOUT_MS = 120_000;
/** 非流式请求（摘要/搜索/测试连接）的整体超时。 */
const REQUEST_TIMEOUT_MS = 90_000;

/** 解析服务端 usage；DeepSeek 会额外返回前缀缓存的命中/未命中 tokens。 */
export function normalizeUsage(raw: unknown): TokenUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_cache_hit_tokens?: number;
    prompt_cache_miss_tokens?: number;
  };
  const readCount = (value: unknown): number | undefined => {
    if (typeof value !== "number" && typeof value !== "string") return undefined;
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) return undefined;
    return Math.round(number);
  };
  const promptTokens = Math.max(0, Math.round(Number(record.prompt_tokens) || 0));
  const completionTokens = Math.max(0, Math.round(Number(record.completion_tokens) || 0));
  if (promptTokens + completionTokens === 0) return undefined;
  const cacheHitTokens = readCount(record.prompt_cache_hit_tokens);
  const cacheMissTokens = readCount(record.prompt_cache_miss_tokens);
  return {
    promptTokens,
    completionTokens,
    totalTokens: Math.max(0, Math.round(Number(record.total_tokens) || promptTokens + completionTokens)),
    ...(cacheHitTokens === undefined ? {} : { cacheHitTokens }),
    ...(cacheMissTokens === undefined ? {} : { cacheMissTokens }),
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
    if (error.status === 400) {
      // 400 与 402 分开：400 是请求本身不被接受，重试同一请求不会好。
      return `请求参数或模型名不被接受（HTTP 400）${error.message ? `：${error.message}` : "，请检查设置里的模型与参数。"}`;
    }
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

/** 工具端点只替换到 /v1/tools/*；Base URL 带 /v1 时去重。 */
export function toolEndpoint(baseUrl: string, path: "search" | "fetch" | "ocr" | "asr" | "tts"): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (!base) throw new Error("API 地址为空，请先在设置里填写 Base URL");
  const origin = base.replace(/\/v1$/, "");
  return `${origin}/v1/tools/${path}`;
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function getFetch(): Promise<typeof fetch> {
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

export async function parseApiError(response: Response): Promise<string> {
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

interface RawDelta {
  content?: string;
  reasoning_content?: string;
  annotations?: unknown;
  server_tool_event?: unknown;
  server_tool_calls?: unknown;
}

interface RawAnnotationNode {
  url?: unknown;
  title?: unknown;
  snippet?: unknown;
  description?: unknown;
  site?: unknown;
  site_name?: unknown;
  /** 图标直链；只接受 http(s)，其他 scheme 丢弃。 */
  site_icon?: unknown;
  published_at?: unknown;
  publishedAt?: unknown;
  start_index?: unknown;
  end_index?: unknown;
  url_citation?: RawAnnotationNode;
}

interface RawToolEvent {
  type?: unknown;
  step?: unknown;
  call?: RawToolCall;
}

interface RawToolCall {
  step?: unknown;
  type?: unknown;
  kind?: unknown;
  status?: unknown;
  action?: {
    type?: unknown;
    queries?: unknown;
    url?: unknown;
  };
  queries?: unknown;
  url?: unknown;
  title?: unknown;
  page?: { url?: unknown; title?: unknown; published_at?: unknown; site_icon?: unknown };
  sources?: unknown;
  calls?: RawToolCall[];
  error?: unknown;
  error_message?: unknown;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function queryList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = value.map((item) => nonEmptyString(item)).filter((item): item is string => Boolean(item));
  return list.length ? list : undefined;
}

/** 来源只认带 URL 的对象；站点/时间/摘要缺失时保留空，由渲染层决定隐藏。 */
function normalizeSourceNode(raw: unknown): WebSource | null {
  if (!raw || typeof raw !== "object") return null;
  const node = ((raw as RawAnnotationNode).url_citation ?? raw) as RawAnnotationNode;
  const url = nonEmptyString(node.url);
  if (!url) return null;
  const title = nonEmptyString(node.title) ?? url;
  const site = nonEmptyString(node.site_name) ?? nonEmptyString(node.site);
  const publishedAt = nonEmptyString(node.published_at) ?? nonEmptyString(node.publishedAt);
  const snippet = nonEmptyString(node.snippet) ?? nonEmptyString(node.description);
  // 官方给的是 cdn.deepseek.com 直链；非 http(s)（含空串）一律不渲染图标。
  const siteIcon = safeExternalUrl(nonEmptyString(node.site_icon) ?? "") ?? undefined;
  const start = Number(node.start_index);
  const end = Number(node.end_index);
  const hasRange = Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end >= start;
  return {
    url,
    title,
    site,
    siteIcon,
    publishedAt,
    snippet,
    startIndex: hasRange ? Math.round(start) : undefined,
    endIndex: hasRange ? Math.round(end) : undefined,
  };
}

/** 按 URL 去重并保留首次出现的元信息；空 URL 不进入列表。 */
export function mergeSources(...groups: WebSource[][]): WebSource[] {
  const seen = new Set<string>();
  const merged: WebSource[] = [];
  for (const group of groups) {
    for (const source of group) {
      if (seen.has(source.url)) continue;
      seen.add(source.url);
      merged.push(source);
    }
  }
  return merged;
}

function sourcesFromCall(call: RawToolCall | undefined): WebSource[] {
  if (!call) return [];
  const list: WebSource[] = [];
  if (Array.isArray(call.sources)) {
    for (const item of call.sources) {
      const source = normalizeSourceNode(item);
      if (source) list.push(source);
    }
  }
  // read_url 只给 page 元信息，没有正文摘要；仍然算一条来源。
  if (call.page) {
    const page = normalizeSourceNode(call.page);
    if (page) list.push(page);
  }
  return list;
}

function parseToolCall(event: RawToolEvent): ToolStep | null {
  const type = nonEmptyString(event.type);
  if (type !== "call_started" && type !== "call_completed") return null;
  const call = event.call;
  if (!call || typeof call !== "object") return null;
  const rawStep = Number(event.step ?? call.step);
  if (!Number.isInteger(rawStep) || rawStep < 0) return null;
  const action = call.action;
  const isSearch =
    nonEmptyString(action?.type) === "search" ||
    /web_search|deep_search/i.test(nonEmptyString(call.type) ?? "") ||
    nonEmptyString(call.kind) === "deep_search";
  const url = nonEmptyString(action?.url) ?? nonEmptyString(call.page?.url) ?? nonEmptyString(call.url);
  const title = nonEmptyString(call.page?.title) ?? nonEmptyString(call.title);
  const status =
    type === "call_started"
      ? "running"
      : nonEmptyString(call.status) === "failed"
        ? "failed"
        : "done";
  const rawError = call.error;
  const error =
    nonEmptyString(rawError) ??
    (rawError && typeof rawError === "object" ? nonEmptyString((rawError as { message?: unknown }).message) : undefined) ??
    nonEmptyString(call.error_message);
  return {
    step: rawStep,
    kind: isSearch ? "search" : "read",
    queries: queryList(action?.queries) ?? queryList(call.queries),
    url,
    title,
    status,
    error,
  };
}

/** 合并同一 step 的 started/completed；later 覆盖 running，但保留 queries/url。 */
export function mergeToolSteps(existing: ToolStep[], incoming: ToolStep[]): ToolStep[] {
  const map = new Map(existing.map((step) => [step.step, { ...step }]));
  for (const step of incoming) {
    const current = map.get(step.step);
    map.set(step.step, {
      ...current,
      ...step,
      queries: step.queries ?? current?.queries,
      url: step.url ?? current?.url,
      title: step.title ?? current?.title,
      error: step.error ?? current?.error,
    });
  }
  return [...map.values()].sort((a, b) => a.step - b.step);
}

function toolEventsFrom(raw: unknown): RawToolEvent[] {
  if (Array.isArray(raw)) return raw.filter((item): item is RawToolEvent => Boolean(item && typeof item === "object"));
  return raw && typeof raw === "object" ? [raw as RawToolEvent] : [];
}

function sourcesFromFinalCalls(raw: unknown): WebSource[] {
  if (!Array.isArray(raw)) return [];
  const list: WebSource[] = [];
  for (const group of raw) {
    if (!group || typeof group !== "object") continue;
    const calls = (group as { calls?: unknown }).calls;
    if (!Array.isArray(calls)) continue;
    for (const call of calls) {
      if (call && typeof call === "object") list.push(...sourcesFromCall(call as RawToolCall));
    }
  }
  return list;
}

/** 区间越界的 annotation 不猜位置；来源本身保留。 */
export function finalizeSourceRanges(sources: WebSource[], contentLength: number): WebSource[] {
  return sources.map((source) => {
    if (source.startIndex === undefined || source.endIndex === undefined) return source;
    if (source.endIndex <= contentLength && source.startIndex <= source.endIndex) return source;
    return { ...source, startIndex: undefined, endIndex: undefined };
  });
}

/** 把各家结束原因收敛到本项目认识的几个值；未知值原样保留，不猜成功。 */
export function normalizeFinishReason(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  switch (raw.trim()) {
    case "end_turn":
    case "stop":
      return "stop";
    case "max_tokens":
    case "length":
      return "length";
    case "refusal":
      return "refusal";
    case "content_filter":
      return "content_filter";
    default:
      return raw.trim();
  }
}

/** 服务端结束原因 + 实际正文 → 尾部提示类型；正常有正文的 stop 不写。 */
export function messageTerminalFor(
  finishReason: string | undefined,
  content: string,
): MessageTerminal | undefined {
  if (finishReason === "refusal") return "refusal";
  if (finishReason === "content_filter") return "content_filter";
  if (finishReason === "length") return "length";
  if (!content.trim()) return "empty";
  return undefined;
}

/** 无名错误帧只认 error.message / error 字符串；普通 message 字段不当错误。 */
function streamErrorMessage(record: { error?: unknown }): string | undefined {
  const error = record.error;
  if (typeof error === "string" && error.trim()) return error.trim();
  if (!error || typeof error !== "object") return undefined;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && message.trim() ? message.trim() : undefined;
}

/** 归一化一帧 Chat Completions 数据；空帧也返回结构，方便调用方直接 spread。 */
export function parseStreamEvent(data: unknown): ParsedStreamEvent {
  const record = data as {
    choices?: Array<{
      delta?: RawDelta;
      message?: { content?: string; annotations?: unknown };
      server_tool_event?: unknown;
      finish_reason?: string;
    }>;
    usage?: unknown;
    stop_reason?: unknown;
    error?: unknown;
  };
  const choice = record.choices?.[0];
  const delta = choice?.delta ?? {};
  // Anthropic 兼容接口把结束原因放在顶层 stop_reason；OpenAI 兼容放在 choice。
  const finishReason = normalizeFinishReason(choice?.finish_reason ?? record.stop_reason);
  // 探针实测工具事件在 choice 级，不在 delta；delta 保留兼容旧样本。
  const events = toolEventsFrom(choice?.server_tool_event ?? delta.server_tool_event);
  const annotations = Array.isArray(delta.annotations)
    ? delta.annotations
    : Array.isArray(choice?.message?.annotations)
      ? choice.message.annotations
      : [];
  const sources = mergeSources(
    annotations
      .map((item) => normalizeSourceNode(item))
      .filter((item): item is WebSource => Boolean(item)),
    events.flatMap((event) => sourcesFromCall(event.call)),
    sourcesFromFinalCalls(delta.server_tool_calls),
  );
  const toolSteps = events
    .map((event) => parseToolCall(event))
    .filter((step): step is ToolStep => Boolean(step));
  const errorMessage = streamErrorMessage(record);
  return {
    content: typeof delta.content === "string" ? delta.content : choice?.message?.content ?? "",
    thinking: typeof delta.reasoning_content === "string" ? delta.reasoning_content : "",
    sources,
    toolSteps,
    toolEventCount: events.length,
    usage: normalizeUsage(record.usage),
    ...(finishReason === undefined ? {} : { finishReason }),
    ...(errorMessage === undefined ? {} : { errorMessage }),
    finished:
      finishReason === "stop" ||
      finishReason === "length" ||
      finishReason === "refusal" ||
      finishReason === "content_filter",
  };
}

/** 只对 DeepSeek 官方地址启用全家桶；自定义部署不下发 tools，避免第三方接口 400。 */
export function isDeepSeekEndpoint(baseUrl: string): boolean {
  const raw = baseUrl.trim();
  if (!raw) return false;
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    return url.hostname.toLowerCase() === "api.deepseek.com";
  } catch {
    return false;
  }
}

/** 现役 DeepSeek 模型都支持思考；第三方或空模型不假装支持。 */
export function modelSupportsThinking(model: string): boolean {
  return /^deepseek-(flash|v4-pro)$/i.test(model.trim());
}

/** 图像能力只属于 deepseek-flash；deepseek-v4-pro 明确不支持图像。 */
export function modelSupportsVision(model: string): boolean {
  return /^deepseek-flash$/i.test(model.trim());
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

/** 流式 Chat Completions 的兼容入口：不联网，只返回正文。 */
export async function streamCompletion(
  config: ApiConfig,
  messages: ChatMessage[],
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<string> {
  const result = await streamChat(config, messages, {}, handlers, signal);
  return result.content;
}

/**
 * 流式请求体；思考只由 `thinking` 开关决定，联网只决定 tools。
 * 抽成纯函数，四组合（思考/联网 × 开/关）可以直接断言，不依赖网络。
 */
export function buildChatBody(
  config: ApiConfig,
  messages: ChatMessage[],
  options: StreamChatOptions,
): Record<string, unknown> {
  const official = isDeepSeekEndpoint(config.baseUrl);
  const parameters = normalizeModelParameters(config);
  const body: Record<string, unknown> = {
    model: config.model.trim() || "deepseek-flash",
    messages,
    stream: true,
    stream_options: { include_usage: true },
    temperature: parameters.temperature,
    top_p: parameters.topP,
  };
  if (parameters.maxTokens > 0) body.max_tokens = parameters.maxTokens;
  if (official && options.webSearch) body.tools = [{ type: "deepseek_web_search" }];
  // 关闭思考时完全不发 thinking 字段，避免第三方/旧端点因 disabled 残留报错。
  if (official && options.thinking === true) body.thinking = { type: "enabled" };
  return body;
}

/**
 * 流式对话主入口。`webSearch` 只在官方地址且显式打开时才下发 tools；
 * 引用与来源只在收尾帧到达，正好对应「时间线实时、角标收尾」的两段式渲染。
 */
export async function streamChat(
  config: ApiConfig,
  messages: ChatMessage[],
  options: StreamChatOptions,
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<StreamChatResult> {
  if (!config.apiKey.trim()) throw new Error("请先在设置中填写 API Key");
  const fetchImpl = await getFetch();
  const guard = createRequestGuard(CONNECT_TIMEOUT_MS, "connect", signal);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const body = buildChatBody(config, messages, options);
    const response = await fetchImpl(chatEndpoint(config.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey.trim()}`,
      },
      body: JSON.stringify(body),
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
    let finishReason: string | undefined;
    const seenUrls = new Set<string>();
    const sources: WebSource[] = [];
    let toolSteps: ToolStep[] = [];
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
            const parsed = parseStreamEvent(JSON.parse(payload));
            // 无名错误帧：保留服务端原文，按失败结束，不产生成功块。
            if (parsed.errorMessage) throw new ApiError(0, parsed.errorMessage);
            if (parsed.finishReason) finishReason = parsed.finishReason;
            if (parsed.usage) usage = parsed.usage;
            if (parsed.thinking) {
              thinking += parsed.thinking;
              handlers.onThinking?.(thinking);
            }
            if (parsed.content) {
              full += parsed.content;
              handlers.onDelta(full);
            }
            let addedSource = false;
            for (const source of parsed.sources) {
              if (seenUrls.has(source.url)) continue;
              seenUrls.add(source.url);
              sources.push(source);
              addedSource = true;
            }
            if (addedSource) handlers.onSources?.([...sources]);
            if (parsed.toolSteps.length) {
              const next = mergeToolSteps(toolSteps, parsed.toolSteps);
              if (JSON.stringify(next) !== JSON.stringify(toolSteps)) {
                toolSteps = next;
                handlers.onSteps?.([...toolSteps]);
              }
            }
          } catch (error) {
            if (error instanceof ApiError) throw error;
            // 忽略不完整/非 JSON 的 keep-alive 帧。
          }
        }
      }
    }
    if (usage) handlers.onUsage?.(usage);
    return {
      content: full.trim(),
      thinking,
      sources: finalizeSourceRanges(sources, full.length),
      toolSteps,
      usage,
      ...(finishReason === undefined ? {} : { finishReason }),
    };
  } catch (error) {
    throw translateNetworkError(error, guard);
  } finally {
    guard.dispose();
    reader?.releaseLock?.();
  }
}

/** 非流式请求，用于 AI 搜索摘要等一次性补全。 */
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
