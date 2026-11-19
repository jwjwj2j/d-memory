import { describe, expect, it } from "vitest";
import {
  buildPortableSettings,
  formatPortableSettingsPreview,
  mergePortableSettings,
  parsePortableSettings,
  previewPortableSettings,
} from "../src/web/v4/settings-transfer";
import { DEFAULT_SETTINGS, DEFAULT_MODEL_PARAMETERS, type AppSettings } from "../src/web/v4/types";

function settings(): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    providers: [
      {
        id: "p1",
        preset: "deepseek",
        alias: "主力",
        baseUrl: "https://api.deepseek.com",
        apiKey: "sk-existing",
        model: "deepseek-flash",
        ...DEFAULT_MODEL_PARAMETERS,
        temperature: 1.2,
        topP: 0.9,
        maxTokens: 2048,
        contextTokens: 32768,
        status: "ok",
        enabled: true,
      },
    ],
    activeProviderId: "p1",
  };
}

describe("buildPortableSettings", () => {
  it("导出时保留模型参数并剥离 Key", () => {
    const file = buildPortableSettings(settings(), new Date("2026-11-19T00:00:00Z"));
    expect(file.format).toBe("ai-memory-settings");
    expect(file.version).toBe(2);
    expect(file.settings.providers[0].apiKey).toBe("");
    expect(file.settings.providers[0].temperature).toBe(1.2);
    expect(file.settings.providers[0].topP).toBe(0.9);
    expect(file.settings.providers[0].maxTokens).toBe(2048);
    expect(file.settings.providers[0].contextTokens).toBe(32768);
  });
});

describe("parsePortableSettings", () => {
  it("接受本应用导出的设置文件", () => {
    const raw = JSON.stringify(buildPortableSettings(settings()));
    expect(parsePortableSettings(raw).settings.providers.length).toBe(1);
  });

  it("拒绝错误格式与缺模型配置的文件", () => {
    expect(() => parsePortableSettings("{")).toThrow(/JSON/);
    expect(() => parsePortableSettings(JSON.stringify({ format: "x", version: 1 }))).toThrow(/本应用/);
    expect(() => parsePortableSettings(JSON.stringify({ format: "ai-memory-settings", version: 1, settings: {} }))).toThrow(/模型配置/);
  });

  it("v1 文件迁移到 v2，并补齐缺失的模型参数", () => {
    const file = buildPortableSettings(settings());
    const legacy = {
      ...file,
      version: 1,
      settings: {
        ...file.settings,
        providers: file.settings.providers.map(({ temperature: _temperature, topP: _topP, maxTokens: _maxTokens, contextTokens: _contextTokens, ...provider }) => provider),
        capabilities: undefined,
        appearance: undefined,
      },
    };
    const parsed = parsePortableSettings(JSON.stringify(legacy));
    expect(parsed.version).toBe(2);
    expect(parsed.settings.providers[0].temperature).toBe(DEFAULT_MODEL_PARAMETERS.temperature);
    expect(parsed.settings.providers[0].contextTokens).toBe(DEFAULT_MODEL_PARAMETERS.contextTokens);
    expect(parsed.settings.capabilities).toBeDefined();
    expect(parsed.settings.appearance).toBeDefined();
  });

  it("拒绝 v3 等未知版本", () => {
    expect(() => parsePortableSettings(JSON.stringify({ format: "ai-memory-settings", version: 3, settings: settings() }))).toThrow(/v1–v2/);
  });
});

describe("previewPortableSettings", () => {
  it("区分新增、更新、保留，并说明 Key 保留数量", () => {
    const file = buildPortableSettings(settings());
    file.settings.providers[0].model = "deepseek-pro";
    file.settings.providers.push({ ...file.settings.providers[0], id: "p2", alias: "备用", apiKey: "" });
    const preview = previewPortableSettings(settings(), file);
    expect(preview.added.map((item) => item.label)).toEqual(["备用"]);
    expect(preview.updated[0].fields).toContain("模型");
    expect(preview.keysKept).toBe(1);
    const text = formatPortableSettingsPreview(preview);
    expect(text).toContain("新增：备用");
    expect(text).toContain("保留本机 Key");
    expect(text).not.toContain("sk-existing");
  });

  it("主题与能力变化进入预览文本", () => {
    const next = settings();
    next.theme = "light";
    next.capabilities = { ...next.capabilities, webSearch: true };
    const preview = previewPortableSettings(settings(), buildPortableSettings(next));
    expect(preview.themeChanged?.to).toBe("light");
    expect(preview.capabilityChanges.join()).toContain("联网");
  });
});

describe("mergePortableSettings", () => {
  it("同 id 更新参数但保留本机 Key", () => {
    const file = buildPortableSettings(settings());
    file.settings.providers[0].temperature = 0.3;
    file.settings.providers[0].maxTokens = 0;
    file.settings.providers[0].contextTokens = 0;
    const merged = mergePortableSettings(settings(), file);
    expect(merged.providers[0].apiKey).toBe("sk-existing");
    expect(merged.providers[0].temperature).toBe(0.3);
    expect(merged.providers[0].maxTokens).toBe(0);
    expect(merged.providers[0].contextTokens).toBe(0);
    expect(merged.providers[0].status).toBe("ok");
  });

  it("新 provider 进入列表但没有 Key", () => {
    const file = buildPortableSettings(settings());
    file.settings.providers.push({ ...file.settings.providers[0], id: "p2", alias: "备用", apiKey: "" });
    const merged = mergePortableSettings(settings(), file);
    expect(merged.providers.map((provider) => provider.id)).toEqual(["p1", "p2"]);
    expect(merged.providers[1].apiKey).toBe("");
    expect(merged.providers[1].status).toBe("unknown");
  });

  it("导入的 activeProvider 不存在时回退到当前启用模型", () => {
    const file = buildPortableSettings(settings());
    file.settings.activeProviderId = "missing";
    const merged = mergePortableSettings(settings(), file);
    expect(merged.activeProviderId).toBe("p1");
  });
});
