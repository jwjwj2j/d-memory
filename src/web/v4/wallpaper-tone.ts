/**
 * 壁纸亮度自适应：32×32 亮度图 + 可见区均值补偿。
 *
 * 目的和参考插件一致：窗口缩放会改变 cover 的可见裁剪区，半透明表面的合成色
 * 会跟着漂移。这里只改雾层 / 遮罩的 alpha，不碰图片像素、不给背景挂滤镜。
 */

export const TONE_GRID = 32;
export const TONE_MAX_ADJUST = 0.22;

export interface WallpaperToneMap {
  width: number;
  height: number;
  lum: Float32Array;
  all: number;
}

export function createWallpaperToneMap(image: HTMLImageElement): WallpaperToneMap | null {
  try {
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) return null;
    const canvas = document.createElement("canvas");
    canvas.width = TONE_GRID;
    canvas.height = TONE_GRID;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, TONE_GRID, TONE_GRID);
    const data = context.getImageData(0, 0, TONE_GRID, TONE_GRID).data;
    const lum = new Float32Array(TONE_GRID * TONE_GRID);
    let sum = 0;
    for (let index = 0, p = 0; index < lum.length; index += 1, p += 4) {
      const value = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
      lum[index] = value;
      sum += value;
    }
    return { width, height, lum, all: sum / lum.length };
  } catch {
    // 跨域图会污染 canvas；本项目内置图与 blob 都是同源，失败就退回固定 alpha。
    return null;
  }
}

/** cover + 安全放大后的可见区平均亮度。 */
export function visibleMean(
  tone: WallpaperToneMap,
  scalePercent = 100,
  brightnessPercent = 100,
): number {
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth || 1;
  const viewportHeight = document.documentElement.clientHeight || window.innerHeight || 1;
  const zoom = Math.min(10, Math.max(0, scalePercent - 100)) / 100;
  const visibleWidth = viewportWidth / (1 + zoom);
  const visibleHeight = viewportHeight / (1 + zoom);
  const cover = Math.max(viewportWidth / tone.width, viewportHeight / tone.height);
  const sourceWidth = visibleWidth / cover;
  const sourceHeight = visibleHeight / cover;
  const x0 = (tone.width - sourceWidth) / 2;
  const y0 = (tone.height - sourceHeight) / 2;
  const cellWidth = tone.width / TONE_GRID;
  const cellHeight = tone.height / TONE_GRID;
  let sum = 0;
  let weight = 0;
  for (let gy = 0; gy < TONE_GRID; gy += 1) {
    const oy = Math.min(gy * cellHeight + cellHeight, y0 + sourceHeight) - Math.max(gy * cellHeight, y0);
    if (oy <= 0) continue;
    for (let gx = 0; gx < TONE_GRID; gx += 1) {
      const ox = Math.min(gx * cellWidth + cellWidth, x0 + sourceWidth) - Math.max(gx * cellWidth, x0);
      if (ox <= 0) continue;
      const cellWeight = ox * oy;
      sum += tone.lum[gy * TONE_GRID + gx] * cellWeight;
      weight += cellWeight;
    }
  }
  const mean = weight > 0 ? sum / weight : tone.all;
  return mean * Math.min(150, Math.max(50, brightnessPercent)) / 100;
}

/** 名义浓度（0–100）→ 实际合成 alpha（0–1），按可见区补偿但不超过 ±0.22。 */
export function compensatedVeilAlpha(
  tone: WallpaperToneMap | null,
  baseOpacity: number,
  dark: boolean,
  scalePercent: number,
  brightnessPercent: number,
  native: boolean,
): number {
  const alpha = Math.min(1, Math.max(0, baseOpacity / 100));
  if (!tone || native) return alpha;
  const visible = visibleMean(tone, scalePercent, brightnessPercent);
  const all = tone.all * Math.min(150, Math.max(50, brightnessPercent)) / 100;
  let next: number;
  if (dark) {
    if (visible < 0.5) return alpha;
    next = 1 - ((1 - alpha) * all) / visible;
  } else {
    if (255 - visible < 0.5) return alpha;
    next = ((alpha * 255 + (1 - alpha) * all) - visible) / (255 - visible);
  }
  if (!Number.isFinite(next)) return alpha;
  const out = Math.min(Math.min(1, alpha + TONE_MAX_ADJUST), Math.max(Math.max(0, alpha - TONE_MAX_ADJUST), next));
  return Math.round(out * 1000) / 1000;
}

/* ------------------------------------------------------------------ */
/* 设置弹窗：按覆盖区域最不利的分位亮度，反推 0.82–0.90 的最小 alpha   */
/* ------------------------------------------------------------------ */

const DIALOG_ALPHA_MIN = 0.82;
const DIALOG_ALPHA_MAX = 0.9;
const DIALOG_TARGET_CONTRAST = 4.6;
const DIALOG_SURFACE = {
  light: [255, 249, 253],
  dark: [30, 22, 38],
};
const DIALOG_TEXTS = {
  light: [[79, 91, 115], [82, 93, 115], [76, 88, 114]],
  dark: [[163, 174, 199], [179, 190, 214], [182, 193, 217]],
};

function srgbToLinear(value: number): number {
  const v = Math.min(255, Math.max(0, value)) / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(rgb: number[]): number {
  return 0.2126 * srgbToLinear(rgb[0]) + 0.7152 * srgbToLinear(rgb[1]) + 0.0722 * srgbToLinear(rgb[2]);
}

function contrastRatio(a: number[], b: number[]): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function dialogLuma(
  tone: WallpaperToneMap,
  rect: DOMRect,
  dark: boolean,
  scalePercent: number,
  darkPercentile = 0.9,
): number {
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth || 1;
  const viewportHeight = document.documentElement.clientHeight || window.innerHeight || 1;
  const zoom = Math.min(10, Math.max(0, scalePercent - 100)) / 100;
  const cover = Math.max(viewportWidth / tone.width, viewportHeight / tone.height);
  const offsetX = (viewportWidth - tone.width * cover) / 2;
  const offsetY = (viewportHeight - tone.height * cover) / 2;
  const sx = (x: number): number => ((x - viewportWidth / 2) / (1 + zoom) + viewportWidth / 2 - offsetX) / cover;
  const sy = (y: number): number => ((y - viewportHeight / 2) / (1 + zoom) + viewportHeight / 2 - offsetY) / cover;
  const x0 = Math.max(0, Math.min(tone.width, Math.min(sx(rect.left), sx(rect.right))));
  const x1 = Math.max(0, Math.min(tone.width, Math.max(sx(rect.left), sx(rect.right))));
  const y0 = Math.max(0, Math.min(tone.height, Math.min(sy(rect.top), sy(rect.bottom))));
  const y1 = Math.max(0, Math.min(tone.height, Math.max(sy(rect.top), sy(rect.bottom))));
  if (x1 - x0 < 1 || y1 - y0 < 1) return tone.all;
  const cw = tone.width / TONE_GRID;
  const ch = tone.height / TONE_GRID;
  const values: Array<{ value: number; weight: number }> = [];
  for (let gy = 0; gy < TONE_GRID; gy += 1) {
    const oy = Math.min(gy * ch + ch, y1) - Math.max(gy * ch, y0);
    if (oy <= 0) continue;
    for (let gx = 0; gx < TONE_GRID; gx += 1) {
      const ox = Math.min(gx * cw + cw, x1) - Math.max(gx * cw, x0);
      if (ox <= 0) continue;
      values.push({ value: tone.lum[gy * TONE_GRID + gx], weight: ox * oy });
    }
  }
  if (values.length === 0) return tone.all;
  values.sort((a, b) => a.value - b.value);
  const total = values.reduce((sum, item) => sum + item.weight, 0);
  const target = (dark ? darkPercentile : 1 - darkPercentile) * total;
  let sum = 0;
  for (const item of values) {
    sum += item.weight;
    if (sum >= target) return item.value;
  }
  return values[values.length - 1].value;
}

/** 在 0.82–0.90 里找满足 4.6:1 的最小 alpha。 */
export function dialogAlphaFor(tone: WallpaperToneMap, rect: DOMRect, dark: boolean, scalePercent: number): number {
  if (!rect.width || !rect.height) return 0.86;
  // 设置页下面还垫着一层遮罩：浅色约 23.5% 黑，深色约 50% 黑。
  const masked = dialogLuma(tone, rect, dark, scalePercent) * (dark ? 0.5 : 0.765);
  const surface = dark ? DIALOG_SURFACE.dark : DIALOG_SURFACE.light;
  const texts = dark ? DIALOG_TEXTS.dark : DIALOG_TEXTS.light;
  for (let index = 0; index <= 16; index += 1) {
    const alpha = DIALOG_ALPHA_MIN + (DIALOG_ALPHA_MAX - DIALOG_ALPHA_MIN) * index / 16;
    const composite = surface.map((value) => Math.round(value * alpha + masked * (1 - alpha)));
    if (texts.every((text) => contrastRatio(text, composite) >= DIALOG_TARGET_CONTRAST)) {
      return Math.round(alpha * 100) / 100;
    }
  }
  return DIALOG_ALPHA_MAX;
}

/* ------------------------------------------------------------------ */
/* 原生模式：按区域亮度算轻底 alpha（越亮越深，暗图接近透明）          */
/* ------------------------------------------------------------------ */

export const NATIVE_ALPHA_MIN = 0.18;
export const NATIVE_ALPHA_MAX = 0.72;
const NATIVE_ALPHA_STEPS = 54;
const NATIVE_TEXT_CONTRAST = 4.5;

/** 与 INDEX 视觉体系 :root / [data-theme] 的 --wallpaper-base 和 --text 一致。 */
const NATIVE_SURFACE = {
  light: [231, 229, 223],
  dark: [15, 18, 19],
};
const NATIVE_TEXT = {
  light: [25, 27, 27],
  dark: [231, 229, 222],
};

/** 指定矩形覆盖区的不利分位亮度（默认暗色 90 / 亮色 10 分位；原生轻底用 95 分位兜最亮的一块）。 */
export function regionLuma(
  tone: WallpaperToneMap,
  rect: DOMRect,
  dark: boolean,
  scalePercent: number,
  percentile = 0.9,
): number {
  return dialogLuma(tone, rect, dark, scalePercent, percentile);
}

/**
 * 求满足正文 4.5:1 的最小轻底浓度。
 *
 * 在 0.18–0.72 之间按 0.01 步长找第一个达标值：亮壁纸自动加深，
 * 暗壁纸几乎透明；无解时取上限，仍以清晰优先。
 */
export function surfaceAlphaFor(luma: number, dark: boolean, target = NATIVE_TEXT_CONTRAST): number {
  const surface = dark ? NATIVE_SURFACE.dark : NATIVE_SURFACE.light;
  const text = dark ? NATIVE_TEXT.dark : NATIVE_TEXT.light;
  const wallpaper = Math.min(255, Math.max(0, luma));
  for (let step = 0; step <= NATIVE_ALPHA_STEPS; step += 1) {
    const alpha = NATIVE_ALPHA_MIN + (NATIVE_ALPHA_MAX - NATIVE_ALPHA_MIN) * step / NATIVE_ALPHA_STEPS;
    const composite = surface.map((channel) => Math.round(channel * alpha + wallpaper * (1 - alpha)));
    if (contrastRatio(text, composite) >= target) return Math.round(alpha * 100) / 100;
  }
  return NATIVE_ALPHA_MAX;
}
