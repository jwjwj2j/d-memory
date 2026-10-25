import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseOfficialExport } from "../src/core/official-export";
import { buildZip } from "../src/core/zip-builder";

/**
 * 桌面端一键转换：DeepSeek 官方 conversations.json → 分类 Markdown ZIP。
 * 用法：npm run convert -- <conversations.json> [输出.zip]
 */
async function main(): Promise<void> {
  const input = process.argv[2];
  if (!input) {
    console.error("用法: npm run convert -- <conversations.json> [输出.zip]");
    process.exit(1);
  }

  const started = Date.now();
  const raw = JSON.parse(readFileSync(input, "utf8")) as unknown;
  const parsed = parseOfficialExport(raw);
  console.log(`解析完成: ${parsed.conversations.length} 条对话，跳过 ${parsed.skipped} 条`);

  let lastPercent = -1;
  const result = await buildZip(parsed.conversations, (ratio, text) => {
    const percent = Math.round(ratio * 100);
    if (percent >= lastPercent + 10 || ratio === 1) {
      lastPercent = percent;
      console.log(`  ${percent}% ${text}`);
    }
  });

  const buffer = Buffer.from(await result.blob.arrayBuffer());
  const output = process.argv[3] ?? path.join("out", result.filename);
  mkdirSync(path.dirname(output), { recursive: true });
  writeFileSync(output, buffer);

  console.log(
    `ZIP: ${output} (${(buffer.length / 1024 / 1024).toFixed(2)} MB, ` +
      `${result.categories} 个分类, ${result.totalConversations} 条对话, ` +
      `用时 ${((Date.now() - started) / 1000).toFixed(1)}s)`,
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
