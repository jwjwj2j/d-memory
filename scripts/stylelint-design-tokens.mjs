import stylelint from "stylelint";

/**
 * 自定义规则：Token 块之外禁止硬编码十六进制色。
 *
 * `:root` 与 `[data-theme="light"]` 是 Token 唯一允许写死十六进制的地方，
 * 其余选择器必须引用 CSS 变量。
 */
const ruleName = "design-token/no-hex-outside-tokens";

const messages = stylelint.utils.ruleMessages(ruleName, {
  rejected: (hex) => `Unexpected hardcoded hex color "${hex}" outside token blocks`,
});

const rule = (primary) => (root, result) => {
  const validOptions = stylelint.utils.validateOptions(result, ruleName, { actual: primary });
  if (!validOptions) return;

  root.walkRules((ruleNode) => {
    const selector = ruleNode.selector || "";
    if (/:root|\[data-theme/.test(selector)) return;
    ruleNode.walkDecls((decl) => {
      const matches = decl.value.match(/(?<![\w-])#[0-9a-fA-F]{3,8}\b/g);
      if (!matches) return;
      for (const hex of matches) {
        stylelint.utils.report({ message: messages.rejected(hex), node: decl, result, ruleName });
      }
    });
  });
};

rule.ruleName = ruleName;
rule.messages = messages;

export default stylelint.createPlugin(ruleName, rule);
