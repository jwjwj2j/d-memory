import type { AppSettings, ProviderConfig } from "./types";
import { DEFAULT_APPEARANCE_SETTINGS, DEFAULT_CAPABILITY_SETTINGS, normalizeModelParameters } from "./types";
import { stripApiKeysFromSettings } from "./settings-security";

export const PORTABLE_SETTINGS_FORMAT = "ai-memory-settings";
/** v2 增加了显式 schema 迁移与导入预览；旧 v1 文件仍可导入。 */
export const PORTABLE_SETTINGS_VERSION = 2;
export const PORTABLE_SETTINGS_LEGACY_VERSION = 1;

export interface PortableSettingsFile {
  format: typeof PORTABLE_SETTINGS_FORMAT;
  version: typeof PORTABLE_SETTINGS_VERSION;
  exportedAt: string;
  settings: AppSettings;
}

interface RawPortableSettingsFile {
  format?: unknown;
  version?: unknown;
  exportedAt?: unknown;
  settings?: unknown;
}

/** 导出设置时永远剥离 API Key：换机后由用户重新填写，或由原生加密 config 提供。 */
export function buildPortableSettings(settings: AppSettings, now = new Date()): PortableSettingsFile {
  return {
    format: PORTABLE_SETTINGS_FORMAT,
    version: PORTABLE_SETTINGS_VERSION,
    exportedAt: now.toISOString(),
    settings: stripApiKeysFromSettings(settings),
  };
}

function migrateProvider(provider: ProviderConfig): ProviderConfig {
  return { ...provider, ...normalizeModelParameters(provider) };
}

/** v1 → v2：补齐模型参数默认值，并把缺失的外观/能力块补全，不改用户已有值。 */
function migrateSettings(settings: AppSettings): AppSettings {
  const providers = settings.providers.map(migrateProvider);
  const appearance = {
    ...DEFAULT_APPEARANCE_SETTINGS,
    ...(settings.appearance ?? {}),
    wallpaper: {
      ...DEFAULT_APPEARANCE_SETTINGS.wallpaper,
      ...(settings.appearance?.wallpaper ?? {}),
    },
  };
  const capabilities = { ...DEFAULT_CAPABILITY_SETTINGS, ...(settings.capabilities ?? {}) };
  return {
    ...settings,
    providers,
    theme: settings.theme ?? "system",
    visual: settings.visual ?? "index",
    appearance,
    capabilities,
    memoryEntries: Array.isArray(settings.memoryEntries) ? settings.memoryEntries : [],
  };
}

export function parsePortableSettings(raw: string): PortableSettingsFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new Error("设置文件不是有效 JSON");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("设置文件为空");
  const value = parsed as RawPortableSettingsFile;
  if (value.format !== PORTABLE_SETTINGS_FORMAT) {
    throw new Error("不是本应用导出的设置文件");
  }
  if (value.version !== PORTABLE_SETTINGS_LEGACY_VERSION && value.version !== PORTABLE_SETTINGS_VERSION) {
    throw new Error(`设置文件版本 ${String(value.version)} 不兼容，当前支持 v1–v2`);
  }
  const settings = value.settings as Partial<AppSettings> | undefined;
  if (!settings || !Array.isArray(settings.providers)) {
    throw new Error("设置文件缺少模型配置");
  }
  const migrated = migrateSettings(settings as AppSettings);
  return {
    format: PORTABLE_SETTINGS_FORMAT,
    version: PORTABLE_SETTINGS_VERSION,
    exportedAt: typeof value.exportedAt === "string" ? value.exportedAt : new Date().toISOString(),
    settings: migrated,
  };
}

export interface ProviderPreview {
  id: string;
  label: string;
  /** 更新项会列出发生变化的字段。 */
  fields: string[];
}

export interface PortableSettingsPreview {
  added: ProviderPreview[];
  updated: ProviderPreview[];
  kept: ProviderPreview[];
  keysKept: number;
  activeChanged?: { from: string; to: string };
  themeChanged?: { from: string; to: string };
  appearanceChanged: boolean;
  capabilityChanges: string[];
  duplicateIds: string[];
  warnings: string[];
}

const CAPABILITY_LABELS: Record<string, string> = {
  webSearch: "联网",
  readUrl: "读链接",
  deepSearch: "深度搜索",
  ocr: "OCR",
  tts: "语音合成",
  asr: "语音输入",
  voiceId: "音色",
  autoRead: "自动朗读",
};

function providerLabel(provider: ProviderConfig): string {
  return provider.alias?.trim() || provider.model?.trim() || provider.id;
}

function providerFieldsChanged(before: ProviderConfig, after: ProviderConfig): string[] {
  const fields: string[] = [];
  if (before.alias !== after.alias) fields.push("名称");
  if (before.model !== after.model) fields.push("模型");
  if (before.baseUrl !== after.baseUrl) fields.push("接口地址");
  if (before.enabled !== after.enabled) fields.push("启用状态");
  if (JSON.stringify([before.temperature, before.topP, before.maxTokens, before.contextTokens]) !==
    JSON.stringify([after.temperature, after.topP, after.maxTokens, after.contextTokens])) {
    fields.push("参数");
  }
  return fields;
}

export function previewPortableSettings(current: AppSettings, file: PortableSettingsFile): PortableSettingsPreview {
  const imported = file.settings;
  const currentById = new Map(current.providers.map((provider) => [provider.id, provider]));
  const added: ProviderPreview[] = [];
  const updated: ProviderPreview[] = [];
  const duplicateIds: string[] = [];
  const seen = new Set<string>();
  let keysKept = 0;
  for (const provider of imported.providers) {
    if (seen.has(provider.id)) duplicateIds.push(providerLabel(provider));
    seen.add(provider.id);
    const existing = currentById.get(provider.id);
    if (!existing) {
      added.push({ id: provider.id, label: providerLabel(provider), fields: [] });
      continue;
    }
    if (existing.apiKey.trim()) keysKept += 1;
    updated.push({
      id: provider.id,
      label: providerLabel(provider),
      fields: providerFieldsChanged(existing, provider),
    });
  }
  const kept = current.providers
    .filter((provider) => !seen.has(provider.id))
    .map((provider) => ({ id: provider.id, label: providerLabel(provider), fields: [] }));
  const merged = mergePortableSettings(current, file);
  const activeFrom = current.providers.find((provider) => provider.id === current.activeProviderId);
  const activeTo = merged.providers.find((provider) => provider.id === merged.activeProviderId);
  const activeChanged =
    current.activeProviderId !== merged.activeProviderId
      ? {
          from: activeFrom ? providerLabel(activeFrom) : "未选择",
          to: activeTo ? providerLabel(activeTo) : "未选择",
        }
      : undefined;
  const themeChanged =
    current.theme !== imported.theme
      ? { from: current.theme ?? "system", to: imported.theme ?? "system" }
      : undefined;
  const appearanceChanged = JSON.stringify(current.appearance) !== JSON.stringify(imported.appearance);
  const capabilityChanges = Object.entries(imported.capabilities ?? {})
    .filter(([key, value]) => key in CAPABILITY_LABELS && (current.capabilities as unknown as Record<string, unknown>)[key] !== value)
    .map(([key, value]) => {
      const previous = (current.capabilities as unknown as Record<string, unknown>)[key];
      const format = (input: unknown) => (typeof input === "boolean" ? (input ? "开" : "关") : String(input ?? "默认"));
      return `${CAPABILITY_LABELS[key]} ${format(previous)} → ${format(value)}`;
    });
  const warnings: string[] = [];
  if (imported.providers.some((provider) => provider.apiKey?.trim())) {
    warnings.push("文件包含 API Key，导入时会被忽略。");
  }
  if (duplicateIds.length > 0) warnings.push(`文件里有重复模型 id：${[...new Set(duplicateIds)].join("、")}。`);
  return {
    added,
    updated,
    kept,
    keysKept,
    activeChanged,
    themeChanged,
    appearanceChanged,
    capabilityChanges,
    duplicateIds,
    warnings,
  };
}

/** 把预览拼成确认框里的多行文本；不展示 Key 明文。 */
export function formatPortableSettingsPreview(preview: PortableSettingsPreview): string {
  const lines: string[] = [];
  const total = preview.added.length + preview.updated.length + preview.kept.length;
  lines.push(`将导入 ${preview.added.length + preview.updated.length} 个模型连接，本机保留 ${preview.kept.length} 个（共 ${total} 个）。`);
  if (preview.added.length > 0) lines.push(`新增：${preview.added.map((item) => item.label).join("、")}`);
  if (preview.updated.length > 0) {
    lines.push(
      `更新：${preview.updated
        .map((item) => (item.fields.length > 0 ? `${item.label}（${item.fields.join("、")}）` : `${item.label}（无字段变化）`))
        .join("、")}`,
    );
  }
  if (preview.kept.length > 0) lines.push(`不导入、保持原样：${preview.kept.map((item) => item.label).join("、")}`);
  lines.push(
    preview.keysKept > 0
      ? `API Key：不导入；同 id 的 ${preview.keysKept} 个模型保留本机 Key，新增模型需要重新填写。`
      : "API Key：不导入；新增或更新的模型需要在本机重新填写 Key。",
  );
  if (preview.activeChanged) lines.push(`默认模型：${preview.activeChanged.from} → ${preview.activeChanged.to}`);
  if (preview.themeChanged) lines.push(`主题：${preview.themeChanged.from} → ${preview.themeChanged.to}`);
  if (preview.appearanceChanged) lines.push("外观：强调色、纸张、密度、圆角、动效将跟随导入文件。");
  if (preview.capabilityChanges.length > 0) lines.push(`能力开关：${preview.capabilityChanges.join("；")}`);
  for (const warning of preview.warnings) lines.push(`注意：${warning}`);
  return lines.join("\n");
}

/**
 * 合并导入设置：同 id 的 provider 更新模型/参数但保留本机 Key；
 * 新 provider 进入列表但 Key 为空；主题、外观与能力开关跟随导入文件。
 */
export function mergePortableSettings(current: AppSettings, file: PortableSettingsFile): AppSettings {
  const imported = file.settings;
  const currentById = new Map(current.providers.map((provider) => [provider.id, provider]));
  const importedProviders = imported.providers.map((provider) => {
    const existing = currentById.get(provider.id);
    if (existing) {
      return {
        ...existing,
        ...provider,
        apiKey: existing.apiKey,
        status: existing.status,
        lastTestedAt: existing.lastTestedAt,
      };
    }
    return {
      ...provider,
      ...normalizeModelParameters(provider),
      apiKey: "",
      status: "unknown" as const,
      lastTestedAt: undefined,
    };
  });
  const importedIds = new Set(importedProviders.map((provider) => provider.id));
  const providers = [...importedProviders, ...current.providers.filter((provider) => !importedIds.has(provider.id))];
  const importedActive = providers.find((provider) => provider.id === imported.activeProviderId && provider.enabled);
  const currentActive = providers.find((provider) => provider.id === current.activeProviderId && provider.enabled);
  return {
    ...current,
    providers,
    activeProviderId: importedActive?.id ?? currentActive?.id ?? providers.find((provider) => provider.enabled)?.id ?? null,
    theme: imported.theme ?? current.theme,
    visual: imported.visual ?? current.visual,
    appearance: { ...current.appearance, ...(imported.appearance ?? {}) },
    capabilities: { ...current.capabilities, ...(imported.capabilities ?? {}) },
  };
}
