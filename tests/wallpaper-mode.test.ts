import { describe, expect, it } from "vitest";
import { normalizeAppearanceSettings, normalizeWallpaperSettings } from "../src/web/v4/wallpaper";
import { fitWallpaperSize } from "../src/web/v4/wallpaper-image";
import { DEFAULT_APPEARANCE_SETTINGS, DEFAULT_WALLPAPER_SETTINGS } from "../src/web/v4/types";

describe("wallpaper settings 归一", () => {
  it("缺字段时回默认内置图", () => {
    expect(normalizeWallpaperSettings(undefined)).toEqual(DEFAULT_WALLPAPER_SETTINGS);
  });

  it("非法模式回默认，双雾层被夹到 0–100", () => {
    const normalized = normalizeWallpaperSettings({ mode: "ghost", veilLight: 999, veilDark: -3 });
    expect(normalized.mode).toBe(DEFAULT_WALLPAPER_SETTINGS.mode);
    expect(normalized.veilLight).toBe(100);
    expect(normalized.veilDark).toBe(0);
  });

  it("旧 veil 同时迁移到浅色雾层和深色遮罩", () => {
    const normalized = normalizeWallpaperSettings({ veil: 18, blur: 0, brightness: 100, scale: 100 });
    expect(normalized.veilLight).toBe(18);
    expect(normalized.veilDark).toBe(18);
  });

  it("旧内置纹理 id 映射到新的 10 张内置图", () => {
    expect(normalizeWallpaperSettings({ builtinId: "paper" }).builtinId).toBe("builtin-1");
    expect(normalizeWallpaperSettings({ builtinId: "grid" }).builtinId).toBe("builtin-2");
    expect(normalizeWallpaperSettings({ builtinId: "grain" }).builtinId).toBe("builtin-3");
  });

  it("上传来源没有 imageId 和队列时退回内置", () => {
    const normalized = normalizeWallpaperSettings({ source: "upload", mode: "native" });
    expect(normalized.source).toBe("builtin");
    expect(normalized.mode).toBe("native");
  });

  it("上传来源只有队列时用队列首张作为当前图", () => {
    const normalized = normalizeWallpaperSettings({ source: "upload", queue: [" img-1 ", "img-2"] });
    expect(normalized.source).toBe("upload");
    expect(normalized.imageId).toBe("img-1");
    expect(normalized.queue).toEqual(["img-1", "img-2"]);
  });

  it("上传来源有 imageId 时保留", () => {
    const normalized = normalizeWallpaperSettings({
      source: "upload",
      imageId: " img-1 ",
      mode: "soft",
      veilLight: 55,
      veilDark: 13,
    });
    expect(normalized.source).toBe("upload");
    expect(normalized.imageId).toBe("img-1");
  });

  it("队列去重、去空并限制 24 项，下标夹在合法区间", () => {
    const queue = Array.from({ length: 30 }, (_, index) => `wallpaper-${index}`);
    const normalized = normalizeWallpaperSettings({
      source: "upload",
      imageId: "wallpaper-0",
      queue: ["wallpaper-0", "", "wallpaper-0", ...queue.slice(1)],
      queueIndex: 99,
      queueDurationMin: 99,
      queueEnabled: true,
    });
    expect(normalized.queue).toHaveLength(24);
    expect(normalized.queue[0]).toBe("wallpaper-0");
    expect(normalized.queue[1]).toBe("wallpaper-1");
    expect(normalized.queueIndex).toBe(23);
    expect(normalized.queueDurationMin).toBe(10);
    expect(normalized.queueEnabled).toBe(true);
  });

  it("空队列强制关闭循环", () => {
    const normalized = normalizeWallpaperSettings({ queue: [], queueEnabled: true, queueIndex: 3 });
    expect(normalized.queueEnabled).toBe(false);
    expect(normalized.queueIndex).toBe(0);
  });

  it("非法亮度、模糊、放大被钳制到合法区间", () => {
    const normalized = normalizeWallpaperSettings({ blur: 99, brightness: 10, scale: 999 });
    expect(normalized.blur).toBe(20);
    expect(normalized.brightness).toBe(50);
    expect(normalized.scale).toBe(110);
    expect(normalizeWallpaperSettings({ blur: -2, brightness: 200, scale: 80 })).toMatchObject({
      blur: 0,
      brightness: 150,
      scale: 100,
    });
  });

  it("旧设置没有效果字段时补默认，未知字段保留", () => {
    const normalized = normalizeWallpaperSettings({ mode: "soft", veilLight: 55, futureField: "keep" });
    expect(normalized.blur).toBe(DEFAULT_WALLPAPER_SETTINGS.blur);
    expect(normalized.brightness).toBe(DEFAULT_WALLPAPER_SETTINGS.brightness);
    expect(normalized.scale).toBe(DEFAULT_WALLPAPER_SETTINGS.scale);
    expect(normalized.headerQuickToggle).toBe(false);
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

  it("appearance 保留 azureRose 强调色", () => {
    expect(normalizeAppearanceSettings({ accent: "azureRose" }).accent).toBe("azureRose");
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
