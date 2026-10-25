import { defineConfig } from "vite";
import webExtension from "vite-plugin-web-extension";

const target = process.env.TARGET || "chrome";
const isFirefox = target === "firefox";

const sharedManifest = {
  manifest_version: 3 as const,
  name: "AI 记忆中枢",
  version: "1.13.0",
  description: "DeepSeek 对话采集器：离线读取后发送到 AI 记忆中枢桌面端",
  permissions: ["storage", "scripting"],
  host_permissions: ["https://chat.deepseek.com/*", "http://127.0.0.1:34567/*", "http://localhost:34567/*"],
  content_scripts: [
    {
      matches: ["https://chat.deepseek.com/*"],
      js: ["src/content/deepseek-reader.ts"],
      run_at: "document_idle" as const,
    },
  ],
  action: {
    default_popup: "src/popup/index.html",
    default_title: "DeepSeek 对话整理器",
  },
  icons: {
    "16": "icons/icon16.png",
    "48": "icons/icon48.png",
    "128": "icons/icon128.png",
  },
};

export default defineConfig({
  plugins: [
    webExtension({
      // 插件默认会从 raw.githubusercontent.com 拉取 Chrome manifest schema 做校验；
      // 国内网络/代理下经常 ECONNRESET。这里的 manifest 很简短且已人工核对，
      // 跳过远端校验，让构建完全离线、可重复。
      skipManifestValidation: true,
      manifest: () => {
        if (!isFirefox) return sharedManifest;

        // Firefox MV3：不使用 background.service_worker（Firefox 不支持）。
        // 本扩展的读取/导出都发生在 Content Script 与 Popup，因此无需 background。
        return {
          ...sharedManifest,
          browser_specific_settings: {
            gecko: {
              id: "deepseek-organizer@yourdomain.com",
              strict_min_version: "142.0",
              // 本扩展不收集任何数据；Firefox 后续版本要求显式声明
              data_collection_permissions: {
                required: ["none"],
              },
            },
          },
        };
      },
    }),
  ],
  build: {
    outDir: `dist/${target}`,
    emptyOutDir: true,
    sourcemap: false,
  },
});
