import { ApiError } from "./api";
import type { ApiConfig } from "./types";

/** DeepSeek TTS 单次计费上限 10,000 字符；按票面先按 8,000 字切段。 */
export const SPEECH_SEGMENT_MAX_CHARS = 8000;

/**
 * 首段刻意切短：TTS 是「整段合成完才返回音频」，
 * 首段越大，用户从点朗读到出声的等待越久。
 */
export const SPEECH_FIRST_SEGMENT_MAX_CHARS = 200;

/** 首段之后每段的长度：兼顾请求次数与段间空档。 */
export const SPEECH_SEGMENT_CHARS = 1200;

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

/**
 * 播放一个已经加载好 src 的音频元素。
 *
 * 移动端 WebView（以及部分桌面环境）默认要求「用户手势」才允许出声：
 * 合成发生在手势之后几秒，play() 会被 NotAllowedError 拒绝，用户看到的就是
 * 「音频播放失败」。这里用「先静音起播、再恢复音量」绕开策略限制——
 * 静音播放是被允许的，起播后恢复音量不会中断已经在播的音频。
 */
async function startAudio(audio: HTMLAudioElement): Promise<void> {
  try {
    await audio.play();
  } catch (error) {
    const blocked = error instanceof DOMException && error.name === "NotAllowedError";
    if (!blocked) throw error;
    audio.muted = true;
    await audio.play();
    audio.muted = false;
    await audio.play().catch(() => undefined);
  }
}

/** fetch 实现只解析一次：每段都重新 import 插件会白白多等一轮微任务。 */
let fetchImplPromise: Promise<typeof fetch> | null = null;

async function resolveFetch(): Promise<typeof fetch> {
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

async function getFetch(): Promise<typeof fetch> {
  fetchImplPromise ??= resolveFetch();
  return fetchImplPromise;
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

function normalizeSpeechText(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}

/**
 * 按「第 index 段允许多长」的策略切段。
 * 先按空行分段；超长段再按句末标点切；最后才硬切，保证每段不超过该段上限。
 */
function splitNormalizedSpeech(normalized: string, limitAt: (index: number) => number): string[] {
  if (!normalized) return [];
  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const segments: string[] = [];
  for (const paragraph of paragraphs) {
    if (paragraph.length <= limitAt(segments.length)) {
      segments.push(paragraph);
      continue;
    }
    const sentences = paragraph.match(/[^。！？!?；;]+[。！？!?；;]?/g) ?? [paragraph];
    let pending = "";
    for (const sentence of sentences) {
      const limit = limitAt(segments.length);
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

/** 通用切段：所有段用同一上限，保留原有契约（不丢字符、不超上限）。 */
export function splitSpeechSegments(text: string, maxChars = SPEECH_SEGMENT_MAX_CHARS): string[] {
  const limit = Math.max(1, Math.floor(maxChars));
  return splitNormalizedSpeech(normalizeSpeechText(text), () => limit);
}

/** 播放用切段：首段短、后续长，让第一段音频尽快返回。 */
export function splitSpeechForPlayback(text: string): string[] {
  const first = Math.max(1, SPEECH_FIRST_SEGMENT_MAX_CHARS);
  const rest = Math.max(first, SPEECH_SEGMENT_CHARS);
  return splitNormalizedSpeech(normalizeSpeechText(text), (index) => (index === 0 ? first : rest));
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
    void startAudio(this.audio).catch((error: unknown) => {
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
      audio.preload = "auto";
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
      void startAudio(audio)
        .then(() => undefined)
        .catch((error: unknown) => {
          cleanup();
          this.revokeObjectUrl();
          reject(error);
        });
    });
  }
}
