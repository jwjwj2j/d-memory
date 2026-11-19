import { ApiError } from "./api";
import type { ApiConfig } from "./types";

/** DeepSeek TTS 单次计费上限 10,000 字符；按票面先按 8,000 字切段。 */
export const SPEECH_SEGMENT_MAX_CHARS = 8000;

export type SpeechVoice = "stella" | "tide";
export type SpeechPlaybackState = "idle" | "playing" | "paused";

export interface SpeechPlayerHandlers {
  onState?: (state: SpeechPlaybackState) => void;
  onSegment?: (index: number) => void;
  onError?: (error: unknown, segmentIndex: number) => void;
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

function ttsEndpoint(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (!base) throw new Error("API 地址为空，请先在设置里填写 Base URL");
  if (base.endsWith("/v1/tools/tts")) return base;
  if (base.endsWith("/v1")) return `${base}/tools/tts`;
  return `${base}/v1/tools/tts`;
}

async function parseTtsError(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  try {
    const data = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    if (typeof data.error === "string") return data.error;
    if (data.error?.message) return data.error.message;
    if (data.message) return data.message;
  } catch {
    // 非 JSON 错误直接回退到文本。
  }
  return text.slice(0, 240) || `语音合成失败（HTTP ${response.status}）`;
}

/**
 * 调 DeepSeek TTS，返回 WAV Blob。
 * 只做单段；长文分段与顺序播放交给 SpeechPlayer。
 */
export async function synthesizeSpeech(
  config: ApiConfig,
  text: string,
  voiceId: SpeechVoice,
  signal?: AbortSignal,
): Promise<Blob> {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("没有可朗读的文本");
  const fetchImpl = await getFetch();
  const response = await fetchImpl(ttsEndpoint(config.baseUrl), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${config.apiKey.trim()}`,
    },
    body: JSON.stringify({
      text: trimmed,
      voice_id: voiceId,
      format: "wav",
      filter_markdown: true,
    }),
    signal,
  });
  if (!response.ok) throw new ApiError(response.status, await parseTtsError(response));
  const blob = await response.blob();
  if (blob.size === 0) throw new Error("语音合成返回了空音频");
  return blob;
}

/**
 * 纯函数：把回答切成 TTS 可顺序合成的段。
 * 先按空行分段；超长段再按句末标点切；最后才硬切，保证每段不超过 maxChars。
 */
export function splitSpeechSegments(text: string, maxChars = SPEECH_SEGMENT_MAX_CHARS): string[] {
  const limit = Math.max(1, Math.floor(maxChars));
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return [];

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const segments: string[] = [];
  for (const paragraph of paragraphs) {
    if (paragraph.length <= limit) {
      segments.push(paragraph);
      continue;
    }
    const sentences = paragraph.match(/[^。！？!?；;]+[。！？!?；;]?/g) ?? [paragraph];
    let pending = "";
    for (const sentence of sentences) {
      if (sentence.length > limit) {
        if (pending) {
          segments.push(pending);
          pending = "";
        }
        for (let offset = 0; offset < sentence.length; offset += limit) {
          segments.push(sentence.slice(offset, offset + limit));
        }
        continue;
      }
      if (pending && pending.length + sentence.length > limit) {
        segments.push(pending);
        pending = "";
      }
      pending += sentence;
    }
    if (pending) segments.push(pending);
  }
  return segments.filter(Boolean);
}

type Synth = (text: string, signal: AbortSignal) => Promise<Blob>;

/**
 * 顺序合成/播放器：同一消息同一音色命中 Blob 缓存；不做队列 UI、倍速、循环。
 * 播放一段时先合成下一段，避免段间空档。
 */
export class SpeechPlayer {
  private readonly cache = new Map<string, Blob>();
  private controller: AbortController | null = null;
  private audio: HTMLAudioElement | null = null;
  private objectUrl: string | null = null;
  private state: SpeechPlaybackState = "idle";
  private handlers: SpeechPlayerHandlers | undefined;
  private activeSegmentIndex = 0;

  constructor(private readonly synthesize: Synth) {}

  get playbackState(): SpeechPlaybackState {
    return this.state;
  }

  async play(
    segments: readonly string[],
    cachePrefix: string,
    handlers: SpeechPlayerHandlers = {},
    startIndex = 0,
  ): Promise<void> {
    this.stop();
    if (segments.length === 0 || startIndex >= segments.length) {
      handlers.onState?.("idle");
      return;
    }
    const controller = new AbortController();
    this.controller = controller;
    this.handlers = handlers;
    this.setState("playing");
    let segmentIndex = Math.max(0, startIndex);
    this.activeSegmentIndex = segmentIndex;
    let nextBlob: Promise<Blob> | null = null;

    try {
      for (let index = segmentIndex; index < segments.length; index += 1) {
        if (controller.signal.aborted) return;
        segmentIndex = index;
        this.activeSegmentIndex = index;
        const key = `${cachePrefix}:${index}`;
        let blob = this.cache.get(key);
        if (!blob && nextBlob) {
          blob = await nextBlob;
          nextBlob = null;
        }
        if (!blob) {
          blob = await this.synthesize(segments[index], controller.signal);
          if (controller.signal.aborted) return;
          this.cache.set(key, blob);
        }

        // 当前段已拿到，立刻预合成下一段；播放期间合成，避免段间空档。
        if (index + 1 < segments.length) {
          const nextKey = `${cachePrefix}:${index + 1}`;
          const cachedNext = this.cache.get(nextKey);
          if (cachedNext) {
            nextBlob = Promise.resolve(cachedNext);
          } else {
            const task = this.synthesize(segments[index + 1], controller.signal).then((next) => {
              this.cache.set(nextKey, next);
              return next;
            });
            // 若当前段播放失败/用户停止，预合成可能被中断；先挂空 catch 防未处理拒绝。
            void task.catch(() => {});
            nextBlob = task;
          }
        } else {
          nextBlob = null;
        }

        handlers.onSegment?.(index);
        await this.playBlob(blob, controller.signal);
      }
      if (!controller.signal.aborted) this.setState("idle");
    } catch (error) {
      if (controller.signal.aborted) return;
      handlers.onError?.(error, segmentIndex);
      this.setState("idle");
      throw error;
    } finally {
      if (this.controller === controller) {
        this.controller = null;
        this.audio = null;
        this.objectUrl = null;
      }
    }
  }

  pause(): void {
    if (this.state !== "playing" || !this.audio) return;
    this.audio.pause();
    this.setState("paused");
  }

  resume(): void {
    if (this.state !== "paused" || !this.audio) return;
    this.setState("playing");
    void this.audio.play().catch((error: unknown) => {
      this.handlers?.onError?.(error, this.activeSegmentIndex);
      this.setState("idle");
    });
  }

  stop(): void {
    this.controller?.abort();
    this.controller = null;
    if (this.audio) {
      this.audio.pause();
      this.audio.src = "";
      this.audio = null;
    }
    this.revokeObjectUrl();
    if (this.state !== "idle") this.setState("idle");
    this.handlers = undefined;
  }

  private setState(state: SpeechPlaybackState): void {
    this.state = state;
    this.handlers?.onState?.(state);
  }

  private revokeObjectUrl(): void {
    if (!this.objectUrl) return;
    URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
  }

  private playBlob(blob: Blob, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      this.revokeObjectUrl();
      const url = URL.createObjectURL(blob);
      this.objectUrl = url;
      const audio = new Audio(url);
      this.audio = audio;

      const cleanup = (): void => {
        signal.removeEventListener("abort", onAbort);
        audio.onended = null;
        audio.onerror = null;
      };
      const onAbort = (): void => {
        audio.pause();
        cleanup();
        this.revokeObjectUrl();
        resolve();
      };
      signal.addEventListener("abort", onAbort, { once: true });

      audio.onended = () => {
        cleanup();
        this.revokeObjectUrl();
        resolve();
      };
      audio.onerror = () => {
        cleanup();
        this.revokeObjectUrl();
        reject(new Error("音频播放失败"));
      };
      void audio.play().catch((error: unknown) => {
        cleanup();
        reject(error);
      });
    });
  }
}
