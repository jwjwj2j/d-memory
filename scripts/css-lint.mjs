import fs from "node:fs";
import path from "node:path";
import stylelint from "stylelint";

/**
 * 设计 Token 检查入口。
 *
 * 规则本身是严格的，但仓库里已有历史违规（旧 !important 强制层、少量遗留色值）。
 * 这里用 `stylelint-baseline.json` 冻结基线：只拦「新增」，不要求一次性清完。
 * 修掉一批后跑 `npm run lint:css:update` 收紧基线，债务只减不增。
 */
const FILES = ["src/web/v4/styles.css", "src/web/v4/styles/*.css", "src/web/styles.css"];
const BASELINE = "stylelint-baseline.json";
const update = process.argv.includes("--update");

const result = await stylelint.lint({
  files: FILES,
  configFile: "stylelint.config.mjs",
  formatter: "json",
});

const report = JSON.parse(result.output);
const counts = {};
const details = [];

for (const file of report) {
  const rel = path.relative(process.cwd(), file.source).split(path.sep).join("/");
  for (const warning of file.warnings) {
    counts[rel] ??= {};
    counts[rel][warning.rule] = (counts[rel][warning.rule] || 0) + 1;
    details.push({ file: rel, ...warning });
  }
}

if (update) {
  fs.writeFileSync(BASELINE, `${JSON.stringify(counts, null, 2)}\n`);
  console.log(`已更新 ${BASELINE}`);
  process.exit(0);
}

const baseline = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, "utf8")) : {};
const problems = [];

for (const [file, rules] of Object.entries(counts)) {
  for (const [rule, total] of Object.entries(rules)) {
    const allowed = baseline[file]?.[rule] ?? 0;
    if (total > allowed) {
      problems.push({ file, rule, allowed, total, added: total - allowed });
    }
  }
}

if (problems.length === 0) {
  console.log("设计 Token 检查通过：未新增违规。");
  process.exit(0);
}

for (const problem of problems) {
  console.error(`\n✗ ${problem.file} · ${problem.rule}：新增 ${problem.added} 处（基线 ${problem.allowed} → 当前 ${problem.total}）`);
  const samples = details
    .filter((item) => item.file === problem.file && item.rule === problem.rule)
    .slice(0, 5);
  for (const sample of samples) {
    console.error(`  L${sample.line}:${sample.column} ${sample.text}`);
  }
  console.error("  提示：改用 CSS 变量 / 去掉 !important / 用纯色替代渐变；历史违规请勿通过更新基线掩盖。");
}

process.exit(1);
