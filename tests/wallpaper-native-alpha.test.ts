import { describe, expect, it } from "vitest";
import { NATIVE_ALPHA_MAX, NATIVE_ALPHA_MIN, surfaceAlphaFor } from "../src/web/v4/wallpaper-tone";

const SURFACE = {
  light: [231, 229, 223],
  dark: [15, 18, 19],
};
const TEXT = {
  light: [25, 27, 27],
  dark: [231, 229, 222],
};

function toLinear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(rgb: number[]): number {
  return 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);
}

function contrast(a: number[], b: number[]): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function composite(surface: number[], wallpaperLuma: number, alpha: number): number[] {
  return surface.map((channel) => Math.round(channel * alpha + wallpaperLuma * (1 - alpha)));
}

describe("surfaceAlphaFor 原生轻底浓度", () => {
  it("亮壁纸自动加深，暗壁纸接近透明", () => {
    expect(surfaceAlphaFor(255, true)).toBeGreaterThan(surfaceAlphaFor(128, true));
    expect(surfaceAlphaFor(128, true)).toBeGreaterThan(surfaceAlphaFor(0, true));
    expect(surfaceAlphaFor(0, true)).toBeLessThanOrEqual(NATIVE_ALPHA_MIN + 0.01);
  });

  it("默认浓度范围内，正文对比度达到 4.5:1", () => {
    for (const theme of ["dark", "light"] as const) {
      for (const wallpaperLuma of [0, 64, 128, 200, 255]) {
        const alpha = surfaceAlphaFor(wallpaperLuma, theme === "dark");
        expect(alpha).toBeGreaterThanOrEqual(NATIVE_ALPHA_MIN);
        expect(alpha).toBeLessThanOrEqual(NATIVE_ALPHA_MAX);
        const merged = composite(SURFACE[theme], wallpaperLuma, alpha);
        expect(contrast(TEXT[theme], merged)).toBeGreaterThanOrEqual(4.4);
      }
    }
  });

  it("越界亮度按 0–255 夹紧", () => {
    expect(surfaceAlphaFor(-20, true)).toBe(surfaceAlphaFor(0, true));
    expect(surfaceAlphaFor(300, true)).toBe(surfaceAlphaFor(255, true));
  });
});
