import type { ChatPlatform } from "../types";

/** 用户偏好：启用平台、主题、自动备份。全部保存在 localStorage。 */
export type ThemePreference = "light" | "dark" | "system";

export interface AppSettings {
  enabledPlatforms: ChatPlatform[];
  themePreference: ThemePreference;
  autoBackup: boolean;
}

const SETTINGS_KEY = "ai-memory-settings-v1";
const LEGACY_THEME_KEY = "deepseek-organizer-theme";
const ALL_PLATFORMS: ChatPlatform[] = [
  "deepseek",
  "chatgpt",
  "claude",
  "gemini",
  "kimi",
  "doubao",
  "yuanbao",
  "qwen",
  "glm",
];

const DEFAULTS: AppSettings = {
  enabledPlatforms: ["deepseek"],
  themePreference: "system",
  autoBackup: false,
};

function isThemePreference(value: unknown): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

function normalizePlatforms(value: unknown): ChatPlatform[] {
  if (!Array.isArray(value)) return [...DEFAULTS.enabledPlatforms];
  const unique = new Set<ChatPlatform>();
  for (const item of value) {
    if (typeof item === "string" && ALL_PLATFORMS.includes(item as ChatPlatform)) {
      unique.add(item as ChatPlatform);
    }
  }
  return Array.from(unique);
}

export function loadAppSettings(): AppSettings {
  const legacyTheme = localStorage.getItem(LEGACY_THEME_KEY);
  const fallbackTheme: ThemePreference =
    legacyTheme === "dark" || legacyTheme === "light" ? legacyTheme : DEFAULTS.themePreference;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULTS, themePreference: fallbackTheme };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      enabledPlatforms: normalizePlatforms(parsed.enabledPlatforms),
      themePreference: isThemePreference(parsed.themePreference)
        ? parsed.themePreference
        : fallbackTheme,
      autoBackup: parsed.autoBackup === true,
    };
  } catch {
    return { ...DEFAULTS, themePreference: fallbackTheme };
  }
}

export function saveAppSettings(settings: AppSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  localStorage.setItem(
    "ai-memory-theme-preference",
    settings.themePreference,
  );
  localStorage.setItem("ai-memory-auto-backup", settings.autoBackup ? "1" : "0");
}

export function resolveTheme(preference: ThemePreference): "light" | "dark" {
  if (preference === "system") {
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return preference;
}

export function allPlatforms(): ChatPlatform[] {
  return [...ALL_PLATFORMS];
}
