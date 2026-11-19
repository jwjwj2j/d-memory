import type { AppSettings } from "./types";

/** Web 预览的会话级密钥仓：provider.id → apiKey。 */
export type ApiKeyVault = Record<string, string>;

export function extractApiKeyVault(settings: AppSettings): ApiKeyVault {
  const vault: ApiKeyVault = {};
  for (const provider of settings.providers) {
    const key = provider.apiKey.trim();
    if (key) vault[provider.id] = provider.apiKey;
  }
  return vault;
}

/** 返回脱敏副本：providers 的 apiKey 置空，其余字段保持原引用值。 */
export function stripApiKeysFromSettings(settings: AppSettings): AppSettings {
  return {
    ...settings,
    providers: settings.providers.map((provider) => ({ ...provider, apiKey: "" })),
  };
}

/** 只给空 Key 的 provider 回填，避免覆盖用户当前输入或原生配置已解密的 Key。 */
export function mergeApiKeysFromVault(settings: AppSettings, vault: ApiKeyVault): AppSettings {
  return {
    ...settings,
    providers: settings.providers.map((provider) =>
      provider.apiKey.trim() ? provider : { ...provider, apiKey: vault[provider.id] ?? "" },
    ),
  };
}
