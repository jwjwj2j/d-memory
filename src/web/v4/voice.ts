/** 语音输入：16 kHz 单声道 WAV 编码与录音格式归一。 */

export const VOICE_SAMPLE_RATE = 16_000;
export const VOICE_MAX_SECONDS = 110;
export const VOICE_MIN_SECONDS = 0.7;
export const VOICE_SILENCE_RMS = 0.004;

function clampSample(value: number): number {
  if (value > 1) return 1;
  if (value < -1) return -1;
  return value;
}

/** 线性重采样到 16 kHz；语音转写不需要更高阶滤波。 */
export function resampleTo16k(input: Float32Array, inputRate: number): Float32Array {
  if (!Number.isFinite(inputRate) || inputRate <= 0) return input;
  if (inputRate === VOICE_SAMPLE_RATE) return input;
  const length = Math.max(1, Math.round((input.length * VOICE_SAMPLE_RATE) / inputRate));
  const output = new Float32Array(length);
  const ratio = inputRate / VOICE_SAMPLE_RATE;
  for (let index = 0; index < length; index += 1) {
    const source = Math.min(input.length - 1, index * ratio);
    const left = Math.floor(source);
    const right = Math.min(input.length - 1, left + 1);
    const fraction = source - left;
    output[index] = input[left] * (1 - fraction) + input[right] * fraction;
  }
  return output;
}

/** 16-bit PCM 单声道 WAV；44 字节头 + 2 字节/样本。 */
export function encodeWav(samples: Float32Array, sampleRate: number = VOICE_SAMPLE_RATE): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset: number, value: string): void => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = clampSample(samples[index]);
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export function audioRms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) sum += samples[index] * samples[index];
  return Math.sqrt(sum / samples.length);
}

/** 把录音 Blob 解码成 16 kHz 单声道 WAV，并给出时长与静音判断。 */
export async function normalizeRecording(blob: Blob): Promise<{ wav: Blob; durationMs: number; rms: number }> {
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    const channel = audio.getChannelData(0);
    const samples = resampleTo16k(channel, audio.sampleRate);
    const rms = audioRms(samples);
    return { wav: encodeWav(samples), durationMs: Math.round((samples.length / VOICE_SAMPLE_RATE) * 1000), rms };
  } finally {
    void context.close();
  }
}

export function voicePermissionText(denied: boolean): string {
  if (denied) {
    return "麦克风权限被拒绝：请在系统设置 → 隐私 → 麦克风中允许本应用，然后重新点击麦克风";
  }
  return "无法访问麦克风：请检查系统输入设备与权限设置后重试";
}
