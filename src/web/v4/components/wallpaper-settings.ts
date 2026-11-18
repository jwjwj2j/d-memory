import type { WallpaperSettings } from "../types";
import { BUILTIN_WALLPAPERS } from "../wallpaper";

export interface WallpaperViewState {
  settings: WallpaperSettings;
  /** 自定义壁纸的本地预览 URL；没有时不渲染 img。 */
  previewUrl?: string | null;
  /** 上传成功 / 失败 / 降级的一行说明。 */
  message?: string;
  /** legacy 或库不可用时禁用全部控件。 */
  disabled?: boolean;
}

function modeLabel(mode: WallpaperSettings["mode"]): string {
  if (mode === "off") return "关闭";
  if (mode === "native") return "原生";
  return "轻透";
}

function textureLabel(id: string | undefined): string {
  return BUILTIN_WALLPAPERS.find((item) => item.id === id)?.label ?? "索引纸";
}

function veilSummary(mode: WallpaperSettings["mode"], veil: number): string {
  if (mode === "off") return "已关闭，不显示壁纸";
  if (mode === "native") return "当前：原生 · 不叠遮罩";
  return `当前：轻透 · 遮罩 ${veil}%`;
}

export function wallpaperSettingsHtml(view: WallpaperViewState): string {
  const { settings } = view;
  const disabled = view.disabled ? " disabled" : "";
  const custom = settings.source === "upload" && view.previewUrl;
  const previewClass = custom ? "is-custom" : `is-builtin-${settings.builtinId ?? "paper"}`;
  const previewImage = custom
    ? `<img data-wallpaper-preview-img src="${view.previewUrl}" alt="" decoding="async" />`
    : "";

  const modes = (["off", "soft", "native"] as const)
    .map(
      (mode) => `<button class="wallpaper-mode-btn${settings.mode === mode ? " is-active" : ""}" type="button"
        data-wallpaper-mode="${mode}" aria-pressed="${settings.mode === mode}"${disabled}>${modeLabel(mode)}</button>`,
    )
    .join("");

  const textures = BUILTIN_WALLPAPERS.map((item) => {
    const active = settings.source === "builtin" && (settings.builtinId ?? "paper") === item.id;
    return `<button class="wallpaper-texture${active ? " is-active" : ""}" type="button"
      data-wallpaper-builtin="${item.id}" aria-label="${item.label}" aria-pressed="${active}"${disabled}>
      <span class="wallpaper-texture-swatch is-builtin-${item.id}" aria-hidden="true"></span>
      <span class="wallpaper-texture-label">${item.label}</span>
    </button>`;
  }).join("");

  return `
    <div class="wallpaper-preview ${previewClass}" data-wallpaper-preview aria-hidden="true">${previewImage}</div>
    <div class="wallpaper-current">
      <strong data-wallpaper-name>${custom ? "自定义图片" : textureLabel(settings.builtinId)}</strong>
      <span data-wallpaper-note>${veilSummary(settings.mode, settings.veil)}</span>
    </div>
    <div class="wallpaper-mode" role="radiogroup" aria-label="壁纸模式">${modes}</div>
    <div class="wallpaper-textures" role="radiogroup" aria-label="内置壁纸纹理">${textures}</div>
    <div class="wallpaper-actions">
      <button class="button secondary wallpaper-upload" type="button" data-wallpaper-upload${disabled}>上传图片</button>
      <button class="button ghost wallpaper-delete" type="button" data-wallpaper-delete${disabled}${settings.source === "upload" ? "" : " hidden"}>删除自定义壁纸</button>
    </div>
    <label class="wallpaper-veil-row${settings.mode === "native" ? " is-disabled" : ""}">
      <span>遮罩 <em data-wallpaper-veil-value>${settings.mode === "native" ? "不叠加" : `${settings.veil}%`}</em></span>
      <input type="range" min="0" max="60" step="1" value="${settings.veil}" data-wallpaper-veil${disabled || settings.mode === "native" ? " disabled" : ""} />
    </label>
    <p class="wallpaper-message" data-wallpaper-message role="status">${view.message ?? ""}</p>`;
}

/** 兼容旧导出名，避免调用方记错拼写。 */
export { BUILTIN_WALLPAPERS };
