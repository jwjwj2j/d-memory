import {
  DEFAULT_MODEL_PARAMETERS,
  DEFAULT_SETTINGS,
  LEGACY_DEEPSEEK_MODELS,
  PROVIDER_PRESETS,
  normalizeCapabilitySettings,
  normalizeModelParameters,
  type AppSettings,
  type PendingImage,
  type ProviderConfig,
  type ProviderPreset,
  type ThemeMode,
  type UniversalConversation,
  type VisualSystem,
} from "../../types";
import type { ChatContentPart } from "../../api";
import { MAX_IMAGE_BYTES } from "../../image-gating";
import { normalizeMemoryEntries } from "../../memory-entries";
import { normalizeAppearanceSettings } from "../../wallpaper";
import {
  extractApiKeyVault,
  mergeApiKeysFromVault,
  stripApiKeysFromSettings,
} from "../../settings-security";
import { getCachedApiKeyVault, saveEncryptedApiKeyVault } from "../../key-vault";
import { isTauriRuntime, saveNativeSettings } from "../../data";
import { setStatusBarLight } from "../../android-bridge";
import type { ShellKind } from "../../platform";

export const SETTINGS_STORAGE_KEY = "ai-memory-v4-settings";
export const SIDEBAR_COLLAPSED_KEY = "ai-memory-v4-sidebar-collapsed";
export const LEGACY_MOCK_PURGE_KEY = "memory-terminal.purged-legacy-mock.v1";

export function normalizeProvider(raw: Partial<ProviderConfig>, index: number): ProviderConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const preset: ProviderPreset =
    raw.preset === "kimi" || raw.preset === "custom" ? raw.preset : "deepseek";
  const fallback = PROVIDER_PRESETS[preset];
  const baseUrl = (raw.baseUrl ?? "").trim() || fallback.baseUrl;
  const rawModel = (raw.model ?? "").trim();
  const model =
    preset === "deepseek" && LEGACY_DEEPSEEK_MODELS[rawModel]
      ? LEGACY_DEEPSEEK_MODELS[rawModel]
      : rawModel || fallback.model;
  const apiKey = raw.apiKey ?? "";
  const modelParameters = normalizeModelParameters(raw);
  return {
    id: raw.id?.trim() || `provider-${Date.now()}-${index}`,
    preset,
    alias: (raw.alias ?? "").trim() || `${fallback.label} ${index + 1}`,
    baseUrl,
    apiKey,
    model,
    ...modelParameters,
    status: raw.status === "ok" || raw.status === "error" ? raw.status : "unknown",
    lastTestedAt: typeof raw.lastTestedAt === "number" ? raw.lastTestedAt : undefined,
    enabled: raw.enabled !== false,
  };
}

export function isLegacyMockProvider(provider: ProviderConfig): boolean {
  return provider.model.trim().toLowerCase() === "mock-model";
}

export function isLegacyMockConversation(conversation: UniversalConversation): boolean {
  return (
    conversation.model?.trim().toLowerCase() === "mock-model" ||
    conversation.messages.some((message) => message.model?.trim().toLowerCase() === "mock-model")
  );
}

export function normalizeSettings(
  raw: Partial<AppSettings> & { baseUrl?: string; apiKey?: string; model?: string },
): AppSettings {
  let providers: ProviderConfig[] = [];
  if (Array.isArray(raw.providers)) {
    providers = raw.providers
      .map((item, index) => normalizeProvider(item as Partial<ProviderConfig>, index))
      .filter((item): item is ProviderConfig => Boolean(item));
  } else if (raw.baseUrl || raw.apiKey || raw.model) {
    const migrated: ProviderConfig = {
      id: "legacy-default",
      preset: "deepseek",
      alias: "默认模型",
      baseUrl: (raw.baseUrl ?? "").trim() || PROVIDER_PRESETS.deepseek.baseUrl,
      apiKey: raw.apiKey ?? "",
      model: (raw.model ?? "").trim() || PROVIDER_PRESETS.deepseek.model,
      ...DEFAULT_MODEL_PARAMETERS,
      status: "unknown",
      enabled: true,
    };
    providers = [migrated];
  }
  providers = providers.filter((provider) => !isLegacyMockProvider(provider));
  const active =
    providers.find((provider) => provider.id === raw.activeProviderId && provider.enabled)?.id ??
    providers.find((provider) => provider.enabled)?.id ??
    null;
  const theme: ThemeMode =
    raw.theme === "dark" || raw.theme === "light" || raw.theme === "system"
      ? raw.theme
      : DEFAULT_SETTINGS.theme;
  const visual: VisualSystem = "apple";
  const rawBackupInterval = Number(raw.autoBackupIntervalMin ?? 0);
  const autoBackupIntervalMin =
    Number.isFinite(rawBackupInterval) && [0, 30, 60, 180].includes(rawBackupInterval)
      ? rawBackupInterval
      : 0;
  return {
    providers,
    activeProviderId: active,
    theme,
    visual,
    appearance: normalizeAppearanceSettings(raw.appearance),
    capabilities: normalizeCapabilitySettings(raw.capabilities),
    memoryEntries: normalizeMemoryEntries(raw.memoryEntries),
    autoBackupIntervalMin,
  };
}

export function loadInitialSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return normalizeSettings(DEFAULT_SETTINGS);
    const parsed = normalizeSettings(JSON.parse(raw) as Partial<AppSettings>);
    return mergeApiKeysFromVault(parsed, getCachedApiKeyVault());
  } catch {
    return normalizeSettings(DEFAULT_SETTINGS);
  }
}

export function loadInitialSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveSidebarCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export async function persistSettings(settings: AppSettings): Promise<void> {
  if (isTauriRuntime()) {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(stripApiKeysFromSettings(settings)));
    } catch {
      /* ignore */
    }
    await saveNativeSettings(settings);
    return;
  }
  const vault = extractApiKeyVault(settings);
  void saveEncryptedApiKeyVault(vault);
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(stripApiKeysFromSettings(settings)));
  } catch {
    /* ignore */
  }
}

export function resolveThemeValue(mode: ThemeMode): "light" | "dark" {
  if (mode === "light" || mode === "dark") return mode;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  return "dark";
}

export function applyVisualDomAttributes(
  settings: AppSettings,
  resolvedTheme: "light" | "dark",
  shell: ShellKind,
): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = resolvedTheme;
  root.dataset.visual = "apple";
  root.dataset.shell = shell;
  root.dataset.accent = settings.appearance.accent;
  root.dataset.paper = settings.appearance.paper;
  root.dataset.density = settings.appearance.density;
  root.dataset.corners = settings.appearance.corners;
  root.dataset.motion = settings.appearance.motion;
  setStatusBarLight(resolvedTheme === "light");
}

export function conversationTitle(conversation: UniversalConversation): string {
  const title = conversation.title?.trim();
  if (title) return title;
  const firstUser = conversation.messages.find((m) => m.role === "user" && m.content.trim());
  if (firstUser) {
    const clean = firstUser.content.replace(/\s+/g, " ").trim();
    return clean.length > 36 ? `${clean.slice(0, 36)}…` : clean;
  }
  return "未命名对话";
}

export function formatShortDate(timestamp: number): string {
  if (!timestamp || !Number.isFinite(timestamp)) return "";
  const date = new Date(timestamp);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  if (sameDay) return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}/${date.getDate()}`;
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function buildUserContentParts(
  text: string,
  images: PendingImage[],
): string | ChatContentPart[] {
  if (!images.length) return text;
  const parts: ChatContentPart[] = [];
  if (text.trim()) parts.push({ type: "text", text });
  for (const image of images) {
    parts.push({ type: "image_url", image_url: { url: image.dataUrl } });
  }
  return parts;
}

export async function encodeImageFile(file: File): Promise<{ pending: PendingImage; blob: Blob }> {
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error(`图片 ${file.name} 超过 12 MB 上限`);
  }
  const mime = file.type && file.type.startsWith("image/") ? file.type : "image/png";
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error(`读取图片 ${file.name} 失败`));
    reader.readAsDataURL(file);
  });
  const key = `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  return {
    pending: {
      key,
      name: file.name || "image.png",
      mime,
      size: file.size,
      dataUrl,
    },
    blob: file,
  };
}
