import { BUILTIN_WALLPAPERS } from "../builtin-wallpapers";
import type { WallpaperSettings } from "../types";

export interface WallpaperThumbView {
  id: string;
  name: string;
  url: string;
}

export interface WallpaperViewState {
  settings: WallpaperSettings;
  tab: "builtin" | "upload";
  library: WallpaperThumbView[];
  /** 当前自定义图的 id；用于图库和队列高亮。 */
  activeImageId?: string;
  message?: string;
  disabled?: boolean;
  busy?: boolean;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function summary(settings: WallpaperSettings): string {
  if (settings.mode === "off") return "已关闭，不显示壁纸";
  // 原生模式忽略雾层：浓度由壁纸亮度自动决定，不再显示两个百分比。
  if (settings.mode === "native") return "当前：原生 · 按区域自动加轻底";
  return `当前：轻透 · 浅色雾层 ${settings.veilLight}% · 深色遮罩 ${settings.veilDark}%`;
}

interface RangeRowOptions {
  label: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step: number;
  attr: string;
  valueAttr: string;
  disabled: boolean;
}

function rangeRow(options: RangeRowOptions): string {
  const { label, value, display, min, max, step, attr, valueAttr, disabled } = options;
  return `
    <label class="wallpaper-range-row${disabled ? " is-disabled" : ""}">
      <span>${label} <em ${valueAttr}>${display}</em></span>
      <input type="range" min="${min}" max="${max}" step="${step}" value="${value}" ${attr}${disabled ? " disabled" : ""} />
    </label>`;
}

function builtinGrid(settings: WallpaperSettings, disabled: boolean): string {
  return BUILTIN_WALLPAPERS.map((item) => {
    const active = settings.source === "builtin" && (settings.builtinId ?? "builtin-1") === item.id;
    return `<button class="wallpaper-tile${active ? " is-active" : ""}" type="button"
      data-wallpaper-builtin="${item.id}" aria-label="${item.title}" aria-pressed="${active}"${disabled ? " disabled" : ""}>
      <img src="${item.thumb}" alt="" loading="lazy" decoding="async" />
      <span>${item.title}</span>
    </button>`;
  }).join("");
}

function queueItems(view: WallpaperViewState): string {
  if (view.library.length === 0) {
    return `<p class="wallpaper-queue-empty">上传图片后，它们会出现在这里。</p>`;
  }
  const byId = new Map(view.library.map((item) => [item.id, item]));
  return view.settings.queue
    .map((id, index) => {
      const item = byId.get(id);
      if (!item) return "";
      const active = id === view.activeImageId;
      return `<div class="wallpaper-queue-item${active ? " is-active" : ""}" data-queue-item="${id}" data-queue-index="${index}" role="button" tabindex="0" aria-label="播放 ${escapeHtml(item.name)}">
        <img src="${item.url}" alt="" loading="lazy" decoding="async" />
        <span class="wallpaper-queue-index">${index + 1}</span>
        <button class="wallpaper-queue-remove" type="button" data-queue-remove="${id}" aria-label="从队列移除">×</button>
        <button class="wallpaper-queue-handle" type="button" data-queue-handle="${id}" aria-label="拖拽排序" title="拖拽排序">⠿</button>
      </div>`;
    })
    .join("");
}

function gallery(view: WallpaperViewState): string {
  if (view.library.length === 0) {
    return `<p class="wallpaper-gallery-empty">还没有自定义壁纸。上传第一张后，这里会显示缩略图。</p>`;
  }
  return `<div class="wallpaper-gallery" role="list">${view.library
    .map((item) => {
      const active = item.id === view.activeImageId && view.settings.source === "upload";
      const queued = view.settings.queue.includes(item.id);
      return `<div class="wallpaper-gallery-item${active ? " is-active" : ""}" data-wallpaper-image="${item.id}" role="listitem" tabindex="0" aria-label="使用 ${escapeHtml(item.name)}">
        <img src="${item.url}" alt="" loading="lazy" decoding="async" />
        <span class="wallpaper-gallery-name">${escapeHtml(item.name)}</span>
        <button class="wallpaper-gallery-add" type="button" data-queue-add="${item.id}" aria-label="${queued ? "已在播放队列" : "加入播放队列"}"${queued ? " disabled" : ""}>${queued ? "已入队" : "＋队列"}</button>
        <button class="wallpaper-gallery-remove" type="button" data-wallpaper-delete-image="${item.id}" aria-label="删除 ${escapeHtml(item.name)}">×</button>
      </div>`;
    })
    .join("")}</div>`;
}

function switchRow(label: string, hint: string, attr: string, on: boolean, disabled: boolean): string {
  return `<div class="wallpaper-switch-row">
    <div><strong>${label}</strong><span>${hint}</span></div>
    <button class="wallpaper-switch${on ? " is-on" : ""}" type="button" ${attr} role="switch"
      aria-checked="${on}"${disabled ? " disabled" : ""}><span aria-hidden="true"></span></button>
  </div>`;
}

export function wallpaperSettingsHtml(view: WallpaperViewState): string {
  const { settings } = view;
  const disabled = Boolean(view.disabled);
  const enabled = settings.mode !== "off";
  const native = settings.mode === "native";
  const effectsDisabled = disabled || !enabled;
  const veilDisabled = effectsDisabled || native;
  const queueEnabled = settings.queueEnabled && settings.queue.length > 0;

  const tabs = `<div class="wallpaper-tabs" role="tablist" aria-label="壁纸来源">
    <button class="wallpaper-tab${view.tab === "builtin" ? " is-active" : ""}" type="button" role="tab"
      data-wallpaper-tab="builtin" aria-selected="${view.tab === "builtin"}"${disabled ? " disabled" : ""}>内置壁纸</button>
    <button class="wallpaper-tab${view.tab === "upload" ? " is-active" : ""}" type="button" role="tab"
      data-wallpaper-tab="upload" aria-selected="${view.tab === "upload"}"${disabled ? " disabled" : ""}>自定义上传</button>
  </div>`;

  const builtinPanel = `<div class="wallpaper-panel" data-wallpaper-panel="builtin" role="tabpanel">
    <div class="wallpaper-grid">${builtinGrid(settings, disabled)}</div>
  </div>`;

  const uploadPanel = `<div class="wallpaper-panel" data-wallpaper-panel="upload" role="tabpanel">
    <div class="wallpaper-upload-row">
      <button class="button secondary wallpaper-upload-button" type="button" data-wallpaper-upload${disabled || view.busy ? " disabled" : ""}>
        ${view.busy ? "正在处理…" : "上传自定义壁纸"}
      </button>
      <span>图片存入本机 IndexedDB，刷新后保留；只支持静态图片。</span>
    </div>
    <section class="wallpaper-queue" aria-label="播放队列">
      <header class="wallpaper-queue-head">
        <strong>播放队列</strong>
        <label class="wallpaper-queue-loop"><input type="checkbox" data-queue-toggle${queueEnabled ? " checked" : ""}${disabled || settings.queue.length === 0 ? " disabled" : ""} />循环播放</label>
        <button class="button ghost wallpaper-queue-clear" type="button" data-queue-clear${disabled || settings.queue.length === 0 ? " disabled" : ""}>清空</button>
      </header>
      <div class="wallpaper-queue-list">${queueItems(view)}</div>
      ${rangeRow({
        label: "每张时长",
        value: settings.queueDurationMin,
        display: `${settings.queueDurationMin} 分钟`,
        min: 1,
        max: 10,
        step: 1,
        attr: "data-queue-duration",
        valueAttr: "data-queue-duration-value",
        disabled,
      })}
    </section>
    ${gallery(view)}
  </div>`;

  const sliders = [
    rangeRow({
      label: "浅色雾层",
      value: settings.veilLight,
      display: `${settings.veilLight}%`,
      min: 0,
      max: 100,
      step: 1,
      attr: "data-wallpaper-veil-light",
      valueAttr: "data-wallpaper-veil-light-value",
      disabled: veilDisabled,
    }),
    rangeRow({
      label: "深色遮罩",
      value: settings.veilDark,
      display: `${settings.veilDark}%`,
      min: 0,
      max: 100,
      step: 1,
      attr: "data-wallpaper-veil-dark",
      valueAttr: "data-wallpaper-veil-dark-value",
      disabled: veilDisabled,
    }),
    rangeRow({
      label: "背景模糊度",
      value: settings.blur,
      display: `${settings.blur}px`,
      min: 0,
      max: 20,
      step: 1,
      attr: 'data-wallpaper-effect="blur"',
      valueAttr: "data-wallpaper-blur-value",
      disabled: effectsDisabled,
    }),
    rangeRow({
      label: "背景亮度",
      value: settings.brightness,
      display: `${settings.brightness}%`,
      min: 50,
      max: 150,
      step: 1,
      attr: 'data-wallpaper-effect="brightness"',
      valueAttr: "data-wallpaper-brightness-value",
      disabled: effectsDisabled,
    }),
    rangeRow({
      label: "安全放大",
      value: settings.scale,
      display: `${settings.scale - 100}%`,
      min: 100,
      max: 110,
      step: 1,
      attr: 'data-wallpaper-effect="scale"',
      valueAttr: "data-wallpaper-scale-value",
      disabled: effectsDisabled,
    }),
  ].join("");

  return `<div class="wallpaper-panel-root${disabled ? " is-disabled" : ""}">
    <div class="wallpaper-master-row">
      <div><strong>启用壁纸</strong><span data-wallpaper-note>${summary(settings)}</span></div>
      <button class="wallpaper-switch${enabled ? " is-on" : ""}" type="button" data-wallpaper-enabled role="switch"
        aria-checked="${enabled}"${disabled ? " disabled" : ""}><span aria-hidden="true"></span></button>
    </div>
    ${tabs}
    ${view.tab === "builtin" ? builtinPanel : uploadPanel}
    <div class="wallpaper-outlook">
      <h4>外观</h4>
      ${switchRow("原生背景", "页面保持透明，只为侧栏、标签栏和文字密集的卡片加一层轻底；输入框与弹窗保留可读底。", "data-wallpaper-native", native, disabled || !enabled)}
      ${switchRow("在标题区显示快捷开关", "在顶部标签栏右侧常驻一个“原生背景”胶囊。", "data-wallpaper-header-toggle", settings.headerQuickToggle, disabled)}
      <div class="wallpaper-effects">${sliders}</div>
      <div class="wallpaper-actions">
        <button class="button ghost" type="button" data-wallpaper-reset-effects${disabled ? " disabled" : ""}>恢复默认</button>
      </div>
    </div>
    <p class="wallpaper-message" data-wallpaper-message role="status">${escapeHtml(view.message ?? "")}</p>
  </div>`;
}
