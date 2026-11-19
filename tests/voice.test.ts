import { describe, expect, it } from "vitest";
import { asrErrorText } from "../src/web/v4/asr";
import {
  VOICE_MAX_SECONDS,
  VOICE_SAMPLE_RATE,
  audioRms,
  encodeWav,
  resampleTo16k,
  voicePermissionText,
} from "../src/web/v4/voice";

describe("voice wav", () => {
  it("输出 16 kHz 单声道 16-bit WAV 头", async () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const blob = encodeWav(samples);
    expect(blob.type).toBe("audio/wav");
    expect(blob.size).toBe(44 + samples.length * 2);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe("WAVE");
    const view = new DataView(bytes.buffer);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(VOICE_SAMPLE_RATE);
    expect(view.getUint16(34, true)).toBe(16);
  });

  it("44.1 kHz 重采样到 16 kHz，长度按比例缩短", () => {
    const input = new Float32Array(44100);
    for (let index = 0; index < input.length; index += 1) input[index] = Math.sin((index / 44100) * Math.PI * 2 * 440);
    const output = resampleTo16k(input, 44100);
    expect(output.length).toBe(16000);
    expect(output[0]).toBeCloseTo(input[0], 5);
  });

  it("静音 RMS 为 0；正常语音高于阈值", () => {
    expect(audioRms(new Float32Array(100))).toBe(0);
    const speech = new Float32Array(100).map((_, index) => (index % 2 ? 0.5 : -0.5));
    expect(audioRms(speech)).toBeGreaterThan(0.4);
  });

  it("110 秒硬上限与权限路径文案", () => {
    expect(VOICE_MAX_SECONDS).toBe(110);
    expect(voicePermissionText(true)).toContain("系统设置");
    expect(voicePermissionText(true)).toContain("麦克风");
  });
});

describe("asr errors", () => {
  it("网络/额度/格式各有独立文案且可重试", () => {
    expect(asrErrorText("network")).toContain("重试");
    expect(asrErrorText("balance")).toContain("充值");
    expect(asrErrorText("format")).toContain("重新录制");
    expect(asrErrorText("timeout")).toContain("录音已保留");
    expect(asrErrorText("empty")).toContain("重新录制");
  });
});
