import { describe, expect, it } from "vitest";
import { normalizeAppearanceSettings, normalizeWallpaperSettings } from "../src/web/v4/wallpaper";
import { fitWallpaperSize } from "../src/web/v4/wallpaper-image";
import { DEFAULT_APPEARANCE_SETTINGS, DEFAULT_WALLPAPER_SETTINGS } from "../src/web/v4/types";

describe("wallpaper settings 归一", () => {
  it("缺字段时回默认纸纹", () => {
    expect(normalizeWallpaperSettings(undefined)).toEqual(DEFAULT_WALLPAPER_SETTINGS);
  });

  it("非法模式回默认，非法遮罩被夹到 0–60", () => {
    const normalized = normalizeWallpaperSettings({ mode: "ghost", veil: 999 });
    expect(normalized.mode).toBe(DEFAULT_WALLPAPER_SETTINGS.mode);
    expect(normalized.veil).toBe(60);
    expect(normalizeWallpaperSettings({ veil: -3 }).veil).toBe(0);
  });

  it("上传来源没有 imageId 时退回内置纹理", () => {
    const normalized = normalizeWallpaperSettings({ source: "upload", mode: "native" });
    expect(normalized.source).toBe("builtin");
    expect(normalized.mode).toBe("native");
  });

  it("上传来源有 imageId 时保留", () => {
    const normalized = normalizeWallpaperSettings({
      source: "upload",
      imageId: " img-1 ",
      mode: "soft",
      veil: 18,
    });
    expect(normalized.source).toBe("upload");
    expect(normalized.imageId).toBe("img-1");
  });

  it("appearance 补齐外观维度并保留合法强调色", () => {
    const appearance = normalizeAppearanceSettings({ wallpaper: { mode: "off" }, accent: "rust" });
    expect(appearance).toEqual({
      ...DEFAULT_APPEARANCE_SETTINGS,
      wallpaper: normalizeWallpaperSettings({ mode: "off" }),
      accent: "rust",
    });
    expect(appearance.accent).toBe("rust");
    expect(appearance.paper).toBe(DEFAULT_APPEARANCE_SETTINGS.paper);
    expect(appearance.density).toBe(DEFAULT_APPEARANCE_SETTINGS.density);
  });

  it("appearance 保留未知字段，非法外观值回默认", () => {
    const appearance = normalizeAppearanceSettings({
      wallpaper: { mode: "off" },
      accent: "ghost",
      paper: "ghost",
      density: "ghost",
      corners: "ghost",
      motion: "ghost",
      futureField: "keep-me",
    });
    expect(appearance.accent).toBe(DEFAULT_APPEARANCE_SETTINGS.accent);
    expect(appearance.paper).toBe(DEFAULT_APPEARANCE_SETTINGS.paper);
    expect(appearance.density).toBe(DEFAULT_APPEARANCE_SETTINGS.density);
    expect(appearance.corners).toBe(DEFAULT_APPEARANCE_SETTINGS.corners);
    expect(appearance.motion).toBe(DEFAULT_APPEARANCE_SETTINGS.motion);
    expect((appearance as unknown as { futureField: string }).futureField).toBe("keep-me");
  });

  it("等比缩到长边上限，小图不放大", () => {
    expect(fitWallpaperSize(4000, 2000)).toEqual({ width: 2560, height: 1280 });
    expect(fitWallpaperSize(1200, 800)).toEqual({ width: 1200, height: 800 });
  });
});
