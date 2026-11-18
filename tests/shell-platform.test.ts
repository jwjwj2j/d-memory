import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveInitialShell, watchShell } from "../src/web/v4/platform";

type StubOptions = { tauri?: boolean; android?: boolean; viewportWidth?: number };

/** 用最小桩模拟三种运行时：Tauri 桌面、Tauri Android 壳、纯 Web。 */
function stubRuntime({ tauri = false, android = false, viewportWidth = 1440 }: StubOptions = {}) {
  const userAgent = android
    ? "Mozilla/5.0 (Linux; Android 16; 23117RK66C)"
    : "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

  const listenerTypes: string[] = [];
  const query = {
    media: "(max-width: 768px)",
    addEventListener: (type: string) => listenerTypes.push(type),
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    onchange: null,
    dispatchEvent: () => false,
  };
  Object.defineProperty(query, "matches", { get: () => viewportWidth <= 768 });

  const win: Record<string, unknown> = {
    matchMedia: () => query,
    clearTimeout: () => undefined,
  };
  if (tauri) win.__TAURI_INTERNALS__ = {};
  vi.stubGlobal("window", win);
  vi.stubGlobal("navigator", { userAgent });
  return { listenerTypes };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("shell 平台判定", () => {
  it("Tauri 桌面在任意宽度都保持 desktop", () => {
    stubRuntime({ tauri: true, viewportWidth: 375 });
    expect(resolveInitialShell()).toBe("desktop");
    stubRuntime({ tauri: true, viewportWidth: 1440 });
    expect(resolveInitialShell()).toBe("desktop");
  });

  it("Tauri Android 固定 mobile，不受宽度影响", () => {
    stubRuntime({ tauri: true, android: true, viewportWidth: 1440 });
    expect(resolveInitialShell()).toBe("mobile");
  });

  it("纯 Web 才按视口宽度切换", () => {
    stubRuntime({ viewportWidth: 375 });
    expect(resolveInitialShell()).toBe("mobile");
    stubRuntime({ viewportWidth: 1440 });
    expect(resolveInitialShell()).toBe("desktop");
  });

  it("Tauri 不注册断点监听，纯 Web 会注册", () => {
    const tauriRuntime = stubRuntime({ tauri: true, viewportWidth: 375 });
    watchShell(() => undefined);
    expect(tauriRuntime.listenerTypes).toHaveLength(0);

    const webRuntime = stubRuntime({ viewportWidth: 375 });
    const stop = watchShell(() => undefined);
    expect(webRuntime.listenerTypes.length).toBeGreaterThan(0);
    stop();
  });
});
