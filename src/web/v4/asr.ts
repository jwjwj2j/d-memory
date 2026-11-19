import { getFetch, parseApiError, toolEndpoint } from "./api";
import type { ApiConfig } from "./types";

export type AsrErrorReason = "too-large" | "timeout" | "format" | "rate" | "balance" | "auth" | "empty" | "network";

export class AsrError extends Error {
  readonly reason: AsrErrorReason;

  constructor(reason: AsrErrorReason, message: string) {
    super(message);
    this.name = "AsrError";
    this.reason = reason;
  }
}

export interface AsrResult {
  text: string;
  durationMs: number;
}

function classifyAsrStatus(status: number): AsrErrorReason {
  if (status === 413) return "too-large";
  if (status === 408 || status === 504) return "timeout";
  if (status === 415) return "format";
  if (status === 429) return "rate";
  if (status === 402) return "balance";
  if (status === 401 || status === 403) return "auth";
  return "network";
}

export function asrErrorText(reason: AsrErrorReason): string {
  if (reason === "too-large") return "录音文件过大，请缩短后重试";
  if (reason === "timeout") return "转写超时，录音已保留，可直接重试";
  if (reason === "format") return "录音格式不支持，请重新录制";
  if (reason === "rate") return "转写请求过于频繁，请稍后重试";
  if (reason === "balance") return "账户余额不足，请充值后重试";
  if (reason === "auth") return "API Key 没有语音转写权限，请检查 Key";
  if (reason === "empty") return "没有听清内容，请靠近麦克风重新录制";
  return "转写失败，录音已保留，可直接重试";
}

/** 上传 16 kHz 单声道 WAV；音频不写附件库，成功或失败都只在内存里保留到重试结束。 */
export async function transcribeAudio(
  config: ApiConfig,
  wav: Blob,
  signal?: AbortSignal,
): Promise<AsrResult> {
  if (!config.apiKey.trim()) throw new AsrError("auth", "请先在设置中填写 API Key");
  const timeout = new AbortController();
  const timer = window.setTimeout(() => timeout.abort(), 90_000);
  const abort = () => timeout.abort();
  if (signal) {
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  }
  try {
    const body = new FormData();
    body.append("file", wav, "voice.wav");
    const fetchImpl = await getFetch();
    const response = await fetchImpl(toolEndpoint(config.baseUrl, "asr"), {
      method: "POST",
      headers: { authorization: `Bearer ${config.apiKey.trim()}` },
      body,
      signal: timeout.signal,
    });
    if (!response.ok) {
      const message = await parseApiError(response);
      throw new AsrError(classifyAsrStatus(response.status), message);
    }
    const data = (await response.json()) as { text?: unknown; duration_ms?: unknown };
    const text = typeof data.text === "string" ? data.text.trim() : "";
    if (!text) throw new AsrError("empty", "转写结果为空");
    return {
      text,
      durationMs: typeof data.duration_ms === "number" ? data.duration_ms : 0,
    };
  } catch (error) {
    if (error instanceof AsrError) throw error;
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (timeout.signal.aborted) throw new AsrError("timeout", "转写超时");
    throw new AsrError("network", error instanceof Error ? error.message : String(error));
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
