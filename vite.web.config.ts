import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

/**
 * 电脑端网页应用构建配置。
 *
 * 产物是单个 dist-web/index.html：HTML、CSS、JS 全部内联，
 * 可以直接双击打开，也可以放到任意静态服务器 / 局域网共享目录。
 * 数据只保存在浏览器 IndexedDB，不做任何网络请求。
 */
export default defineConfig({
  root: "src/web",
  base: "./",
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: "../../dist-web",
    emptyOutDir: true,
    target: "es2022",
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});
