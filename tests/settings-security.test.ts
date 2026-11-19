import { describe, expect, it } from "vitest";
import {
  extractApiKeyVault,
  mergeApiKeysFromVault,
  stripApiKeysFromSettings,
} from "../src/web/v4/settings-security";
import { DEFAULT_SETTINGS, DEFAULT_MODEL_PARAMETERS, type AppSettings } from "../src/web/v4/types";

function settingsWithKeys(): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    providers: [
      {
        id: "p1",
        preset: "deepseek",
        alias: "主力",
        baseUrl: "https://api.deepseek.com",
        apiKey: "sk-secret-one",
        model: "deepseek-flash",
        ...DEFAULT_MODEL_PARAMETERS,
        status: "unknown",
        enabled: true,
      },
      {
        id: "p2",
        preset: "custom",
        alias: "备用",
        baseUrl: "https://example.com",
        apiKey: "sk-secret-two",
        model: "custom-model",
        ...DEFAULT_MODEL_PARAMETERS,
        status: "unknown",
        enabled: true,
      },
    ],
    activeProviderId: "p1",
  };
}

describe("stripApiKeysFromSettings", () => {
  it("只清空 provider 的 apiKey，保留其余字段与顺序", () => {
    const source = settingsWithKeys();
    const stripped = stripApiKeysFromSettings(source);
    expect(stripped.providers.map((provider) => provider.id)).toEqual(["p1", "p2"]);
    expect(stripped.providers.every((provider) => provider.apiKey === "")).toBe(true);
    expect(stripped.providers[0].model).toBe("deepseek-flash");
    expect(stripped.activeProviderId).toBe("p1");
    expect(stripped.theme).toBe(source.theme);
    // 不修改入参：原生保存仍需要完整 Key。
    expect(source.providers[0].apiKey).toBe("sk-secret-one");
  });
});

describe("extractApiKeyVault", () => {
  it("只收非空 Key，按 provider id 建仓", () => {
    const source = settingsWithKeys();
    expect(extractApiKeyVault(source)).toEqual({
      p1: "sk-secret-one",
      p2: "sk-secret-two",
    });
  });

  it("空 Key 与纯空白不进入仓", () => {
    const source = settingsWithKeys();
    source.providers[0].apiKey = "   ";
    source.providers[1].apiKey = "";
    expect(extractApiKeyVault(source)).toEqual({});
  });
});

describe("mergeApiKeysFromVault", () => {
  it("只给空 Key 回填，不覆盖已有 Key", () => {
    const source = stripApiKeysFromSettings(settingsWithKeys());
    source.providers[1].apiKey = "sk-current";
    const restored = mergeApiKeysFromVault(source, { p1: "sk-vault-one", p2: "sk-vault-two" });
    expect(restored.providers[0].apiKey).toBe("sk-vault-one");
    expect(restored.providers[1].apiKey).toBe("sk-current");
    expect(source.providers[0].apiKey).toBe("");
  });

  it("仓里没有对应 id 时保持空 Key", () => {
    const source = stripApiKeysFromSettings(settingsWithKeys());
    const restored = mergeApiKeysFromVault(source, { p1: "sk-vault-one" });
    expect(restored.providers[1].apiKey).toBe("");
  });
});
