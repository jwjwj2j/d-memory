import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  VOICE_MAX_SECONDS,
  VOICE_MIN_SECONDS,
  VOICE_SILENCE_RMS,
  normalizeRecording,
  voicePermissionText,
} from "../../voice";
import { Icon } from "../components/Icon";

export const VOICE_WARNING_SECONDS = 100;
const WAVE_BAR_COUNT = 20;
const IDLE_BARS = Array.from({ length: WAVE_BAR_COUNT }, () => 0.12);

/** 格式化录音计时为 mm:ss。 */
export function formatVoiceTimer(elapsedSeconds: number): string {
  const safe = Number.isFinite(elapsedSeconds) && elapsedSeconds > 0 ? Math.floor(elapsedSeconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export interface VoiceTimerState {
  elapsedSec: number;
  remainingSec: number;
  isWarning: boolean;
  isExpired: boolean;
  progress: number;
}

/** 计算录音倒计时与 100s+ 临近上限警告状态。 */
export function getVoiceTimerState(
  elapsedSeconds: number,
  maxSeconds: number = VOICE_MAX_SECONDS,
  warningSeconds: number = VOICE_WARNING_SECONDS,
): VoiceTimerState {
  const safeMax = Number.isFinite(maxSeconds) && maxSeconds > 0 ? maxSeconds : VOICE_MAX_SECONDS;
  const safeElapsed =
    Number.isFinite(elapsedSeconds) && elapsedSeconds > 0
      ? Math.min(elapsedSeconds, safeMax)
      : 0;
  const remainingSec = Math.max(0, Math.ceil(safeMax - safeElapsed));
  const isWarning = safeElapsed >= warningSeconds && remainingSec > 0;
  const isExpired = safeElapsed >= safeMax;
  return {
    elapsedSec: safeElapsed,
    remainingSec,
    isWarning,
    isExpired,
    progress: Math.min(1, safeElapsed / safeMax),
  };
}

export interface VoiceOverlayProps {
  open: boolean;
  isTranscribing?: boolean;
  maxSeconds?: number;
  onCancel: () => void;
  onRecorded: (wav: Blob, durationMs: number) => void;
  onError: (message: string) => void;
}

export function VoiceOverlay({
  open,
  isTranscribing = false,
  maxSeconds = VOICE_MAX_SECONDS,
  onCancel,
  onRecorded,
  onError,
}: VoiceOverlayProps) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [phase, setPhase] = useState<"recording" | "normalizing">("recording");
  const [bars, setBars] = useState<number[]>(IDLE_BARS);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<number>(0);
  const actionRef = useRef<"commit" | "cancel">("cancel");
  const mountedRef = useRef(true);

  const onRecordedRef = useRef(onRecorded);
  const onErrorRef = useRef(onError);
  const onCancelRef = useRef(onCancel);
  onRecordedRef.current = onRecorded;
  onErrorRef.current = onError;
  onCancelRef.current = onCancel;

  const stopResources = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      void ctx.close().catch(() => undefined);
    }
  }, []);

  const handleStopAndCommit = useCallback(() => {
    actionRef.current = "commit";
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      setPhase("normalizing");
      try {
        recorder.stop();
      } catch {
        stopResources();
        onErrorRef.current("录音结束失败，请重试");
      }
    }
  }, [stopResources]);

  const handleCancel = useCallback(() => {
    actionRef.current = "cancel";
    chunksRef.current = [];
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    stopResources();
    onCancelRef.current();
  }, [stopResources]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!open || isTranscribing) return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      onErrorRef.current("当前环境不支持麦克风录音");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      onErrorRef.current("当前浏览器不支持 MediaRecorder 录音");
      return;
    }

    let cancelled = false;
    actionRef.current = "cancel";
    chunksRef.current = [];
    setElapsedSec(0);
    setPhase("recording");
    setBars(IDLE_BARS);

    const start = async () => {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof DOMException ? err.name : "";
        const denied = name === "NotAllowedError" || name === "PermissionDeniedError";
        onErrorRef.current(voicePermissionText(denied));
        return;
      }

      if (cancelled || !mountedRef.current) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }

      streamRef.current = stream;

      // Setup live waveform analyser
      try {
        const ctx = new AudioContext();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.72;
        source.connect(analyser);
        const freqData = new Uint8Array(analyser.frequencyBinCount);

        const tickWave = () => {
          if (cancelled || !audioCtxRef.current) return;
          analyser.getByteFrequencyData(freqData);
          const nextBars: number[] = [];
          const binStep = Math.max(1, Math.floor(freqData.length / WAVE_BAR_COUNT));
          for (let i = 0; i < WAVE_BAR_COUNT; i += 1) {
            const idx = Math.min(freqData.length - 1, i * binStep);
            const raw = freqData[idx] / 255;
            nextBars.push(Math.max(0.12, Math.min(1, raw * 1.15)));
          }
          setBars(nextBars);
          rafRef.current = requestAnimationFrame(tickWave);
        };
        rafRef.current = requestAnimationFrame(tickWave);
      } catch {
        // Fallback silently if AudioContext is restricted
      }

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream);
      } catch (err) {
        stopResources();
        onErrorRef.current(
          err instanceof Error ? `无法启动录音：${err.message}` : "无法启动录音",
        );
        return;
      }

      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const shouldCommit = actionRef.current === "commit";
        const recordedChunks = chunksRef.current;
        chunksRef.current = [];
        stopResources();
        recorderRef.current = null;
        if (!shouldCommit || !mountedRef.current) return;

        const blobType = recorder.mimeType || recordedChunks[0]?.type || "audio/webm";
        const rawBlob = new Blob(recordedChunks, { type: blobType });
        if (rawBlob.size === 0) {
          onErrorRef.current("没有录到有效音频，请重试");
          return;
        }
        void normalizeRecording(rawBlob)
          .then(({ wav, durationMs, rms }) => {
            if (!mountedRef.current) return;
            if (durationMs < VOICE_MIN_SECONDS * 1000) {
              onErrorRef.current("录音时间太短，请按住或说久一点再结束");
              return;
            }
            if (rms < VOICE_SILENCE_RMS) {
              onErrorRef.current("音量过低或未检测到人声，请靠近麦克风重试");
              return;
            }
            onRecordedRef.current(wav, durationMs);
          })
          .catch((error) => {
            if (!mountedRef.current) return;
            onErrorRef.current(
              error instanceof Error ? `音频编码失败：${error.message}` : "音频编码失败",
            );
          });
      };

      startedAtRef.current = Date.now();
      recorder.start(250);

      timerRef.current = window.setInterval(() => {
        const elapsed = (Date.now() - startedAtRef.current) / 1000;
        if (!mountedRef.current) return;
        setElapsedSec(elapsed);
        if (elapsed >= maxSeconds) {
          if (timerRef.current !== null) {
            window.clearInterval(timerRef.current);
            timerRef.current = null;
          }
          actionRef.current = "commit";
          setPhase("normalizing");
          if (recorderRef.current && recorderRef.current.state !== "inactive") {
            recorderRef.current.stop();
          }
        }
      }, 200);
    };

    void start();

    return () => {
      cancelled = true;
      actionRef.current = "cancel";
      chunksRef.current = [];
      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
      stopResources();
    };
  }, [open, isTranscribing, maxSeconds, stopResources]);

  if (!open) return null;

  const timerState = getVoiceTimerState(elapsedSec, maxSeconds);
  const busy = isTranscribing || phase === "normalizing";
  const statusLabel = isTranscribing
    ? "正在转写语音…"
    : phase === "normalizing"
      ? "正在处理音频…"
      : "正在录音";

  return (
    <div
      className={`voice-overlay${timerState.isWarning && !busy ? " is-warning" : ""}${busy ? " is-busy" : ""}`}
      role="status"
      aria-live="polite"
      aria-label="语音录音浮层"
    >
      <div className="voice-overlay-head">
        <span className="voice-overlay-status">
          <span className="voice-live-dot" aria-hidden="true" />
          <Icon name="mic" size={14} />
          <span>{statusLabel}</span>
          {timerState.isWarning && !busy ? (
            <span className="voice-overlay-warning">
              还剩 {timerState.remainingSec} 秒
            </span>
          ) : null}
        </span>
        <span className="voice-overlay-timer">{formatVoiceTimer(timerState.elapsedSec)}</span>
      </div>

      <div className="voice-wave" aria-hidden="true">
        {bars.map((level, idx) => (
          <span key={idx} className="voice-wave-bar">
            <span
              className="voice-wave-fill"
              style={{ height: `${Math.round(level * 100)}%` }}
            />
          </span>
        ))}
      </div>

      <div className="voice-overlay-actions">
        <span className="voice-overlay-hint">
          {busy ? "请稍候，完成后将自动填入输入框" : `最长 ${maxSeconds} 秒 · 到点自动转写`}
        </span>
        <div className="voice-overlay-buttons">
          <button
            type="button"
            className="voice-btn-cancel"
            disabled={isTranscribing}
            onClick={handleCancel}
          >
            <Icon name="x" size={13} />
            <span>取消</span>
          </button>
          <button
            type="button"
            className="voice-btn-stop"
            disabled={busy}
            onClick={handleStopAndCommit}
          >
            <Icon name="square" size={11} filled />
            <span>完成并转写</span>
          </button>
        </div>
      </div>
    </div>
  );
}
