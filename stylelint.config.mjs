/**
 * 设计 Token 确定性检查。
 *
 * 目标只有三条，全部来自 DESIGN.md v1.0：
 * 1. 禁止硬编码十六进制颜色（必须走 CSS 变量）；
 * 2. 禁止 !important（既有强制层由 baseline 冻结，不得新增）；
 * 3. 禁止 linear-gradient（规范只允许纯色平面）。
 *
 * 历史违规已由 `stylelint-baseline.json` 冻结，只拦新增。
 */
export default {
  plugins: ["./scripts/stylelint-design-tokens.mjs"],
  rules: {
    "design-token/no-hex-outside-tokens": true,
    "declaration-no-important": true,
    "function-disallowed-list": ["linear-gradient"],
  },
};
