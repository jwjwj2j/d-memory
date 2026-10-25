#!/usr/bin/env node
/**
 * 单文件网页版 JS 混淆（发布前手动执行）。
 *
 *   npm i -D javascript-obfuscator
 *   node scripts/obfuscate-web.mjs
 *
 * 输入：dist-web/index.html（vite-plugin-singlefile 产物，JS 内联在 <script> 中）
 * 输出：dist-web/index.obfuscated.html
 *
 * 注意：
 * - 混淆会显著增大体积、拖慢启动，不要放进每次开发构建；
 * - 混淆不是安全边界，真正的密钥与解密逻辑仍在 Tauri/Rust 进程里；
 * - 先保留未混淆产物，便于排错。
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const input = path.join(root, "dist-web", "index.html");
const output = path.join(root, "dist-web", "index.obfuscated.html");

const { default: JavaScriptObfuscator } = await import("javascript-obfuscator").catch(() => {
  console.error("缺少 javascript-obfuscator，请先运行：npm i -D javascript-obfuscator");
  process.exit(1);
});

const html = await readFile(input, "utf8");
const scripts = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)];
if (scripts.length === 0) {
  console.error("没有在 dist-web/index.html 找到内联 module script");
  process.exit(1);
}

let result = html;
for (const match of scripts) {
  const source = match[1];
  const obfuscated = JavaScriptObfuscator.obfuscate(source, {
    compact: true,
    controlFlowFlattening: true,
    controlFlowFlatteningThreshold: 0.45,
    deadCodeInjection: false,
    identifierNamesGenerator: "hexadecimal",
    numbersToExpressions: true,
    renameGlobals: false,
    selfDefending: true,
    simplify: true,
    splitStrings: true,
    splitStringsChunkLength: 8,
    stringArray: true,
    stringArrayEncoding: ["base64"],
    stringArrayRotate: true,
    stringArrayShuffle: true,
    stringArrayThreshold: 0.75,
    transformObjectKeys: true,
    unicodeEscapeSequence: false,
  }).getObfuscatedCode();
  result = result.replace(match[0], `<script type="module">${obfuscated}</script>`);
}

await writeFile(output, result, "utf8");
console.log(`[obfuscate] 已生成 ${path.relative(root, output)}（体积会明显变大，发布前实测）`);
