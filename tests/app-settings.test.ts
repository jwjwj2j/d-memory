import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  allPlatforms,
  loadAppSettings,
  resolveTheme,
  saveAppSettings,
} from "../src/web/app-settings";

function createStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, value),
    removeItem: (key: string) => map.delete(key),
    clear: () => map.clear(),
    key: (index: number) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
  };
}

describe("app settings", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", createStorage());
    vi.stubGlobal("window", {
      matchMedia: () => ({ matches: false }),
    });
  });

  it("默认仅启用 DeepSeek，主题跟随系统", () => {
    const settings = loadAppSettings();
    expect(settings.enabledPlatforms).toEqual(["deepseek"]);
    expect(settings.themePreference).toBe("system");
    expect(settings.autoBackup).toBe(false);
    expect(resolveTheme(settings.themePreference)).toBe("light");
  });

  it("迁移旧主题，并过滤未知/重复平台", () => {
    localStorage.setItem("deepseek-organizer-theme", "dark");
    localStorage.setItem(
      "ai-memory-settings-v1",
      JSON.stringify({
        enabledPlatforms: ["deepseek", "kimi", "unknown", "kimi"],
        themePreference: "nope",
        autoBackup: true,
      }),
    );
    const settings = loadAppSettings();
    expect(settings.enabledPlatforms).toEqual(["deepseek", "kimi"]);
    expect(settings.themePreference).toBe("dark");
    expect(settings.autoBackup).toBe(true);
  });

  it("保存后可重新读取", () => {
    saveAppSettings({
      enabledPlatforms: ["deepseek", "chatgpt"],
      themePreference: "light",
      autoBackup: true,
    });
    const settings = loadAppSettings();
    expect(settings.enabledPlatforms).toEqual(["deepseek", "chatgpt"]);
    expect(settings.themePreference).toBe("light");
    expect(settings.autoBackup).toBe(true);
  });

  it("平台清单包含 Gemini 与 GLM", () => {
    expect(allPlatforms()).toEqual(
      expect.arrayContaining(["deepseek", "chatgpt", "claude", "gemini", "kimi", "doubao", "yuanbao", "qwen", "glm"]),
    );
  });
});
