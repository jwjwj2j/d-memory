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
import { builtinById } from "./builtin-wallpapers";
import { readWallpaper } from "./wallpaper-store";
import {
  NATIVE_ALPHA_MAX,
  NATIVE_ALPHA_MIN,
  compensatedVeilAlpha,
  createWallpaperToneMap,
  dialogAlphaFor,
  regionLuma,
  surfaceAlphaFor,
  visibleMean,
  type WallpaperToneMap,
} from "./wallpaper-tone";

const MODES: readonly WallpaperMode[] = ["off", "soft", "native"];
const BUILTIN_IDS: readonly BuiltinWallpaperId[] = [
  "builtin-1",
  "builtin-2",
  "builtin-3",
  "builtin-4",
  "builtin-5",
  "builtin-6",
  "builtin-7",
  "builtin-8",
  "builtin-9",
  "builtin-10",
];
const LEGACY_BUILTIN_IDS: Record<string, BuiltinWallpaperId> = {
  paper: "builtin-1",
  grid: "builtin-2",
  grain: "builtin-3",
};
const ACCENTS: readonly AccentTone[] = ["appleBlue", "verdigris", "rust", "indigo", "ochre", "azureRose"];
const PAPERS: readonly PaperTexture[] = ["grain", "plain"];
const DENSITIES: readonly DensityMode[] = ["comfortable", "compact"];
const CORNERS: readonly CornerStyle[] = ["sharp", "soft"];
const MOTIONS: readonly MotionMode[] = ["full", "reduced"];
const WALLPAPER_QUEUE_MAX = 24;

export function isWallpaperMode(value: unknown): value is WallpaperMode {
  return typeof value === "string" && MODES.includes(value as WallpaperMode);
}

export function isBuiltinWallpaperId(value: unknown): value is BuiltinWallpaperId {
  return typeof value === "string" && BUILTIN_IDS.includes(value as BuiltinWallpaperId);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function clampRange(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function normalizeQueue(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const queue: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    queue.push(id);
    if (queue.length >= WALLPAPER_QUEUE_MAX) break;
  }
  return queue;
}

function normalizeBuiltinId(value: unknown): BuiltinWallpaperId {
  if (isBuiltinWallpaperId(value)) return value;
  if (typeof value === "string" && LEGACY_BUILTIN_IDS[value]) return LEGACY_BUILTIN_IDS[value];
  return DEFAULT_WALLPAPER_SETTINGS.builtinId ?? "builtin-1";
}

/**
 * 把旧配置 / 手改 JSON / 缺字段统一成合法壁纸设置。
 * 单一来源：启动加载、保存归一、设置页写回都走这里，避免三处口径漂移。
 */
export function normalizeWallpaperSettings(raw: unknown): WallpaperSettings {
  const input = isRecord(raw) ? raw : {};
  const queue = normalizeQueue(input.queue);
  const rawImageId = typeof input.imageId === "string" && input.imageId.trim() ? input.imageId.trim() : undefined;
  const canUpload = input.source === "upload" && (rawImageId || queue.length > 0);
  const source = canUpload ? "upload" : "builtin";
  const imageId = source === "upload" ? rawImageId ?? queue[0] : rawImageId;
  const queueIndex = queue.length > 0 ? clampRange(input.queueIndex, 0, queue.length - 1, 0) : 0;
  return {
    mode: isWallpaperMode(input.mode) ? input.mode : DEFAULT_WALLPAPER_SETTINGS.mode,
    source,
    builtinId: normalizeBuiltinId(input.builtinId),
    ...(imageId ? { imageId } : {}),
    queue,
    queueEnabled: input.queueEnabled === true && queue.length > 0,
    queueIndex,
    queueDurationMin: clampRange(input.queueDurationMin, 1, 10, DEFAULT_WALLPAPER_SETTINGS.queueDurationMin),
    // 旧字段 veil 同时迁移到浅色/深色两档；新字段优先。
    veilLight: clampRange(
      input.veilLight ?? input.veil,
      0,
      100,
      DEFAULT_WALLPAPER_SETTINGS.veilLight,
    ),
    veilDark: clampRange(input.veilDark ?? input.veil, 0, 100, DEFAULT_WALLPAPER_SETTINGS.veilDark),
    blur: clampRange(input.blur, 0, 20, DEFAULT_WALLPAPER_SETTINGS.blur),
    brightness: clampRange(input.brightness, 50, 150, DEFAULT_WALLPAPER_SETTINGS.brightness),
    scale: clampRange(input.scale, 100, 110, DEFAULT_WALLPAPER_SETTINGS.scale),
    headerQuickToggle: input.headerQuickToggle === true,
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
let activeTone: WallpaperToneMap | null = null;
let activeSettings: WallpaperSettings | null = null;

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
  node.classList.remove("is-active", "is-builtin-paper", "is-builtin-grid", "is-builtin-grain", "is-image");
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

function currentTheme(): "light" | "dark" {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

async function showBuiltin(id: BuiltinWallpaperId): Promise<boolean> {
  const target = nextFrame();
  if (!target) return false;
  const { next } = target;
  stripFrameClasses(next);
  next.replaceChildren();
  const item = builtinById(id);
  const image = document.createElement("img");
  image.alt = item.title;
  image.decoding = "async";
  image.draggable = false;
  image.src = item.full;
  try {
    await image.decode();
  } catch {
    return false;
  }
  next.classList.add("is-image");
  next.append(image);
  activate(next);
  activeTone = createWallpaperToneMap(image);
  if (activeSettings) setWallpaperVeil(activeSettings);
  refreshWallpaperDialogTone();
  applyNativeSurfaceAlpha();
  const oldUrl = previousObjectUrl;
  previousObjectUrl = null;
  revokeUrlSoon(oldUrl);
  return true;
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
  next.classList.add("is-image");
  next.append(image);
  activate(next);
  activeTone = createWallpaperToneMap(image);
  if (activeSettings) setWallpaperVeil(activeSettings);
  refreshWallpaperDialogTone();
  revokeUrlSoon(oldUrl);
  return true;
}

/** 只调雾层，不重新解码图片；滑块拖动与主题切换时用。 */
export function setWallpaperVeil(settings: WallpaperSettings, theme: "light" | "dark" = currentTheme()): void {
  const layer = wallpaperLayer();
  if (!layer) return;
  const native = settings.mode === "native";
  const base = theme === "light" ? settings.veilLight : settings.veilDark;
  const alpha = compensatedVeilAlpha(
    activeTone,
    base,
    theme === "dark",
    settings.scale,
    settings.brightness,
    native,
  );
  layer.style.setProperty("--wallpaper-veil-opacity", native ? "0" : String(alpha));
}

/** 设置弹窗按覆盖区亮度在 0.82–0.90 之间取最小可读 alpha。 */
export function refreshWallpaperDialogTone(): void {
  const card = document.querySelector<HTMLElement>("#settings-modal .settings-card");
  if (!card) return;
  if (!activeTone || !activeSettings || activeSettings.mode === "off") {
    card.style.removeProperty("--settings-panel-alpha");
    return;
  }
  const alpha = dialogAlphaFor(activeTone, card.getBoundingClientRect(), currentTheme() === "dark", activeSettings.scale);
  card.style.setProperty("--settings-panel-alpha", `${Math.round(alpha * 100)}%`);
}

/** 窗口缩放、主题切换、开关设置页后重新补偿一次。 */
export function refreshWallpaperTone(): void {
  if (activeSettings) setWallpaperVeil(activeSettings);
  refreshWallpaperDialogTone();
  applyNativeSurfaceAlpha();
}

/* ------------------------------------------------------------------ */
/* 原生模式：按区域亮度改写轻底浓度                                     */
/* ------------------------------------------------------------------ */

const NATIVE_ALPHA_DEFAULTS: Readonly<Record<string, string>> = {
  "--native-canvas-alpha": "30%",
  "--native-sidebar-alpha": "45%",
  "--native-chrome-alpha": "50%",
  "--native-tabbar-alpha": "55%",
  "--native-card-alpha": "55%",
  "--native-card-soft-alpha": "45%",
};

function percentAlpha(value: number): string {
  return `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`;
}

function lumaForRegion(element: Element | null, settings: WallpaperSettings, dark: boolean): number {
  const tone = activeTone;
  if (!tone) return dark ? 40 : 210;
  const rect = element?.getBoundingClientRect();
  if (rect && rect.width >= 8 && rect.height >= 8) {
    return regionLuma(tone, rect, dark, settings.scale, 0.95);
  }
  return visibleMean(tone, settings.scale, settings.brightness);
}

/**
 * 亮壁纸自动加深轻底，暗壁纸几乎透明。
 * 只改三个 CSS 变量，页面主体仍然是透明画布。
 */
export function applyNativeSurfaceAlpha(): void {
  const root = document.documentElement;
  const settings = activeSettings;
  if (!settings || settings.mode !== "native") {
    for (const [name, value] of Object.entries(NATIVE_ALPHA_DEFAULTS)) root.style.setProperty(name, value);
    return;
  }
  const dark = currentTheme() === "dark";
  // 洞察 / 设置是覆盖整页的浮层，卡片可能横跨最亮的一块壁纸，单靠全页均值不够；
  // 这两页把卡片浓度抬到 58% 起，保证小字在亮照片上仍能读。
  const overlay = Boolean(
    document.querySelector("#mobile-insights:not([hidden]), #mobile-settings:not([hidden])"),
  );
  // 正文画布先定档：标题、副标题、空状态都直接压在这里，必须够 4.5:1。
  // 洞察 / 设置是覆盖整页的浮层，此时桌面画布已 display:none，取样要落到可见的移动页。
  const canvasSample =
    document.querySelector(".tab-panel.is-active") ??
    document.querySelector("#mobile-insights:not([hidden])") ??
    document.querySelector("#mobile-settings:not([hidden])") ??
    document.querySelector("#mobile-home:not([hidden])") ??
    document.querySelector(".tab-panel");
  const canvas = surfaceAlphaFor(lumaForRegion(canvasSample, settings, dark), dark);
  const sidebar = surfaceAlphaFor(lumaForRegion(document.querySelector(".sidebar"), settings, dark), dark);
  const chrome = surfaceAlphaFor(lumaForRegion(document.querySelector(".tabs"), settings, dark), dark);
  // 移动壳没有 .tabs，底部导航单独压在照片下缘，必须单独取样。
  // 底部导航常驻在滚动内容之上；洞察/设置这类整页浮层里直接给不透明底，避免卡片标题透出来。
  const tabbar = overlay
    ? 1
    : surfaceAlphaFor(lumaForRegion(document.querySelector(".mobile-tabbar"), settings, dark), dark);
  const card = Math.min(NATIVE_ALPHA_MAX, Math.max(canvas + 0.06, overlay ? 0.58 : 0));
  root.style.setProperty("--native-canvas-alpha", percentAlpha(canvas));
  root.style.setProperty("--native-sidebar-alpha", percentAlpha(sidebar));
  root.style.setProperty("--native-chrome-alpha", percentAlpha(chrome));
  root.style.setProperty("--native-tabbar-alpha", percentAlpha(tabbar));
  root.style.setProperty("--native-card-alpha", percentAlpha(card));
  // 轻卡（来源条 / 思考 / 工具条）比卡片再浅 6 个百分点，但不低于下限。
  root.style.setProperty("--native-card-soft-alpha", percentAlpha(Math.max(NATIVE_ALPHA_MIN, card - 0.06)));
}

/**
 * 只写模糊 / 亮度 / 安全放大变量，不重新解码图片；滑块拖动时用。
 * 恒等值写成 none，避免给图层挂恒等滤镜禁用 GPU 合成。
 */
export function setWallpaperEffects(settings: WallpaperSettings): void {
  const layer = wallpaperLayer();
  if (!layer) return;
  const active = settings.mode !== "off";
  const blur = active ? Math.min(20, Math.max(0, settings.blur)) : 0;
  const brightness = active ? Math.min(150, Math.max(50, settings.brightness)) : 100;
  const scale = active ? Math.min(110, Math.max(100, settings.scale)) / 100 : 1;
  const filters: string[] = [];
  if (blur > 0) filters.push(`blur(${blur}px)`);
  if (brightness !== 100) filters.push(`brightness(${brightness}%)`);
  layer.style.setProperty("--wallpaper-filter", filters.length > 0 ? filters.join(" ") : "none");
  layer.style.setProperty("--wallpaper-transform", scale > 1 ? `scale(${scale})` : "none");
  setWallpaperVeil(settings);
  applyNativeSurfaceAlpha();
}

/**
 * 应用壁纸设置。失败不抛异常：回退内置图，由调用方决定是否提示。
 */
export async function applyWallpaper(settings: WallpaperSettings): Promise<WallpaperApplyResult> {
  const token = ++applyToken;
  const layer = wallpaperLayer();
  const root = document.documentElement;
  if (!layer) return { status: "off", fallback: false };
  activeSettings = settings;

  root.dataset.wallpaper = settings.mode;
  layer.dataset.wallpaperMode = settings.mode;
  layer.hidden = settings.mode === "off";
  setWallpaperVeil(settings);
  setWallpaperEffects(settings);
  if (settings.mode === "off") {
    activeTone = null;
    refreshWallpaperDialogTone();
    applyNativeSurfaceAlpha();
    return { status: "off", fallback: false };
  }

  if (settings.source === "upload" && settings.imageId) {
    const record = await readWallpaper(settings.imageId);
    if (token !== applyToken) return { status: "upload", fallback: false };
    if (record && record.id === settings.imageId) {
      const ok = await showUpload(record.blob);
      if (token !== applyToken) return { status: "upload", fallback: false };
      if (ok) return { status: "upload", fallback: false };
    }
    const ok = await showBuiltin(settings.builtinId ?? "builtin-1");
    return { status: "fallback", fallback: !ok };
  }

  const ok = await showBuiltin(settings.builtinId ?? "builtin-1");
  return { status: "builtin", fallback: !ok };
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
  activeTone = null;
  activeSettings = null;
  refreshWallpaperDialogTone();
  applyNativeSurfaceAlpha();
  applyNativeSurfaceAlpha();
  const oldUrl = previousObjectUrl;
  previousObjectUrl = null;
  revokeUrlSoon(oldUrl);
}
