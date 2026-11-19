import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseApiKeyVault,
  resetApiKeyVaultCache,
  saveEncryptedApiKeyVault,
} from "../src/web/v4/key-vault";

afterEach(() => {
  resetApiKeyVaultCache();
  vi.unstubAllGlobals();
});

describe("parseApiKeyVault", () => {
  it("只保留非空字符串 Key", () => {
    expect(parseApiKeyVault({ a: "sk-1", b: "", c: 3, d: null })).toEqual({ a: "sk-1" });
  });

  it("非对象输入返回空仓", () => {
    expect(parseApiKeyVault(null)).toEqual({});
    expect(parseApiKeyVault("[]")).toEqual({});
  });
});

describe("resetApiKeyVaultCache", () => {
  it("清空后不残留内存态", () => {
    resetApiKeyVaultCache();
    expect(parseApiKeyVault({ x: "y" })).toEqual({ x: "y" });
  });
});

describe("saveEncryptedApiKeyVault 的失败边界", () => {
  it("加密仓不可用时只留内存，不把明文写回 sessionStorage", async () => {
    const storage = {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    vi.stubGlobal("sessionStorage", storage);
    vi.stubGlobal("indexedDB", undefined);

    await saveEncryptedApiKeyVault({ "provider:test:1": "sk-test" });

    expect(storage.setItem).not.toHaveBeenCalled();
  });
});
