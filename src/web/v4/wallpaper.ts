import {
  DEFAULT_APPEARANCE_SETTINGS,
  DEFAULT_WALLPAPER_SETTINGS,
  type AccentTone,
  type AppearanceSettings,
  type BuiltinWallpaperId,
  type CornerStyle,
  type DensityMode,
  type MotionMode,
  type PaperTexture,
  type WallpaperMode,
  type WallpaperSettings,
} from "./types";
import { readWallpaper } from "./wallpaper-store";

export interface BuiltinWallpaper {
  id: BuiltinWallpaperId;
  label: string;
  /** 设置页缩略图用的短描述，不是实现细节。 */
  hint: string;
}

export const BUILTIN_WALLPAPERS: readonly BuiltinWallpaper[] = [
  { id: "paper", label: "索引纸", hint: "极低对比的纸纤维" },
  { id: "grid", label: "索引网格", hint: "24px 交点，像打孔索引纸" },
  { id: "grain", label: "细砂", hint: "两层点阵，模拟灰纸颗粒" },
];

const MODES: readonly WallpaperMode[] = ["off", "soft", "native"];
const BUILTIN_IDS: readonly BuiltinWallpaperId[] = ["paper", "grid", "grain"];
const ACCENTS: readonly AccentTone[] = ["verdigris", "rust", "indigo", "ochre"];
const PAPERS: readonly PaperTexture[] = ["grain", "plain"];
const DENSITIES: readonly DensityMode[] = ["comfortable", "compact"];
const CORNERS: readonly CornerStyle[] = ["sharp", "soft"];
const MOTIONS: readonly MotionMode[] = ["full", "reduced"];

export function isWallpaperMode(value: unknown): value is WallpaperMode {
  return typeof value === "string" && MODES.includes(value as WallpaperMode);
}

export function isBuiltinWallpaperId(value: unknown): value is BuiltinWallpaperId {
  return typeof value === "string" && BUILTIN_IDS.includes(value as BuiltinWallpaperId);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function clampVeil(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_WALLPAPER_SETTINGS.veil;
  return Math.min(60, Math.max(0, Math.round(value)));
}

/**
 * 把旧配置 / 手改 JSON / 缺字段统一成合法壁纸设置。
 * 单一来源：启动加载、保存归一、设置页写回都走这里，避免三处口径漂移。
 */
export function normalizeWallpaperSettings(raw: unknown): WallpaperSettings {
  const input = isRecord(raw) ? raw : {};
  const imageId = typeof input.imageId === "string" && input.imageId.trim() ? input.imageId.trim() : undefined;
  const source = input.source === "upload" && imageId ? "upload" : "builtin";
  return {
    mode: isWallpaperMode(input.mode) ? input.mode : DEFAULT_WALLPAPER_SETTINGS.mode,
    source,
    builtinId: isBuiltinWallpaperId(input.builtinId) ? input.builtinId : DEFAULT_WALLPAPER_SETTINGS.builtinId,
    ...(imageId ? { imageId } : {}),
    veil: clampVeil(input.veil),
  };
}

export function normalizeAppearanceSettings(raw: unknown): AppearanceSettings {
  const input = isRecord(raw) ? raw : {};
  return {
    // 保留未知字段，避免 normalize 时把用户手写或未来字段静默丢掉。
    ...input,
    wallpaper: normalizeWallpaperSettings(input.wallpaper),
    accent: ACCENTS.includes(input.accent as AccentTone) ? (input.accent as AccentTone) : DEFAULT_APPEARANCE_SETTINGS.accent,
    paper: PAPERS.includes(input.paper as PaperTexture) ? (input.paper as PaperTexture) : DEFAULT_APPEARANCE_SETTINGS.paper,
    density: DENSITIES.includes(input.density as DensityMode)
      ? (input.density as DensityMode)
      : DEFAULT_APPEARANCE_SETTINGS.density,
    corners: CORNERS.includes(input.corners as CornerStyle) ? (input.corners as CornerStyle) : DEFAULT_APPEARANCE_SETTINGS.corners,
    motion: MOTIONS.includes(input.motion as MotionMode) ? (input.motion as MotionMode) : DEFAULT_APPEARANCE_SETTINGS.motion,
  } as AppearanceSettings;
}

/* ------------------------------------------------------------------ */
/* 运行时：把设置应用到页面                                            */
/* ------------------------------------------------------------------ */

export type WallpaperApplyStatus = "off" | "builtin" | "upload" | "fallback";

export interface WallpaperApplyResult {
  status: WallpaperApplyStatus;
  /** 上传图丢失或库不可用时为 true，调用方据此提示并回写设置。 */
  fallback: boolean;
}

let activeFrameName: "a" | "b" = "b";
let previousObjectUrl: string | null = null;
let applyToken = 0;

function wallpaperLayer(): HTMLElement | null {
  return document.getElementById("wallpaper-layer");
}

function frame(name: "a" | "b"): HTMLElement | null {
  return document.querySelector<HTMLElement>(`#wallpaper-layer [data-wallpaper-frame="${name}"]`);
}

function nextFrame(): { next: HTMLElement; current: HTMLElement | null } | null {
  const layer = wallpaperLayer();
  if (!layer) return null;
  const nextName = activeFrameName === "a" ? "b" : "a";
  const next = frame(nextName);
  const current = frame(activeFrameName);
  if (!next) return null;
  activeFrameName = nextName;
  return { next, current };
}

function stripFrameClasses(node: HTMLElement): void {
  node.classList.remove("is-active", "is-builtin-paper", "is-builtin-grid", "is-builtin-grain");
}

function activate(next: HTMLElement): void {
  // 先清空旧帧的激活态再开新帧，保证两帧不会同时 1 叠成双倍不透明度。
  for (const item of document.querySelectorAll<HTMLElement>("#wallpaper-layer .wallpaper-frame")) {
    if (item !== next) item.classList.remove("is-active");
  }
  next.classList.add("is-active");
}

function revokeUrlSoon(url: string | null): void {
  if (!url) return;
  // 旧帧还要淡出 420ms，删早了会闪白。
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
}

function showBuiltin(id: BuiltinWallpaperId): void {
  const target = nextFrame();
  if (!target) return;
  const { next } = target;
  stripFrameClasses(next);
  next.replaceChildren();
  next.classList.add(`is-builtin-${id}`);
  activate(next);
  const oldUrl = previousObjectUrl;
  previousObjectUrl = null;
  revokeUrlSoon(oldUrl);
}

async function showUpload(blob: Blob): Promise<boolean> {
  const target = nextFrame();
  if (!target) return false;
  const { next } = target;
  stripFrameClasses(next);
  next.replaceChildren();
  const url = URL.createObjectURL(blob);
  const image = document.createElement("img");
  image.alt = "";
  image.decoding = "async";
  image.draggable = false;
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    return false;
  }
  const oldUrl = previousObjectUrl;
  previousObjectUrl = url;
  next.append(image);
  activate(next);
  revokeUrlSoon(oldUrl);
  return true;
}

/** 只调遮罩，不重新解码图片；滑块拖动时用。 */
export function setWallpaperVeil(percent: number): void {
  const layer = wallpaperLayer();
  if (!layer) return;
  const mode = layer.dataset.wallpaperMode;
  layer.style.setProperty("--wallpaper-veil-opacity", mode === "native" ? "0" : String(Math.min(60, Math.max(0, percent)) / 100));
}

/**
 * 应用壁纸设置。失败不抛异常：回退内置纸纹，由调用方决定是否提示。
 */
export async function applyWallpaper(settings: WallpaperSettings): Promise<WallpaperApplyResult> {
  const token = ++applyToken;
  const layer = wallpaperLayer();
  const root = document.documentElement;
  if (!layer) return { status: "off", fallback: false };

  root.dataset.wallpaper = settings.mode;
  layer.dataset.wallpaperMode = settings.mode;
  layer.hidden = settings.mode === "off";
  layer.style.setProperty(
    "--wallpaper-veil-opacity",
    settings.mode === "native" ? "0" : String(Math.min(60, Math.max(0, settings.veil)) / 100),
  );
  if (settings.mode === "off") return { status: "off", fallback: false };

  if (settings.source === "upload" && settings.imageId) {
    const record = await readWallpaper();
    if (token !== applyToken) return { status: "upload", fallback: false };
    if (record && record.id === settings.imageId) {
      const ok = await showUpload(record.blob);
      if (token !== applyToken) return { status: "upload", fallback: false };
      if (ok) return { status: "upload", fallback: false };
    }
    showBuiltin(settings.builtinId ?? "paper");
    return { status: "fallback", fallback: true };
  }

  showBuiltin(settings.builtinId ?? "paper");
  return { status: "builtin", fallback: false };
}

/** 关闭壁纸层并清掉 html 上的模式；legacy / 卸载时用。 */
export function clearWallpaper(): void {
  const layer = wallpaperLayer();
  const root = document.documentElement;
  delete root.dataset.wallpaper;
  if (layer) {
    layer.hidden = true;
    delete layer.dataset.wallpaperMode;
  }
  applyToken += 1;
  const oldUrl = previousObjectUrl;
  previousObjectUrl = null;
  revokeUrlSoon(oldUrl);
}
