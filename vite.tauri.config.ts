import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Tauri 桌面端专用构建配置。
 *
 * 产物是 dist-tauri 下的常规多文件目录（index.html + 独立 JS/CSS chunk），
 * 交给 src-tauri/tauri.conf.json 的 frontendDist 使用，便于按需加载、缩小首屏体积。
 * 「双击 index.html 直接打开」的单文件产物仍由 vite.web.config.ts 生成。
 */
export default defineConfig({
  root: "src/web",
  base: "./",
  plugins: [react()],
  build: {
    outDir: "../../dist-tauri",
    emptyOutDir: true,
    target: "es2022",
    cssCodeSplit: false,
  },
});
