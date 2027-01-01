import { escapeHtml } from "./html";

const SYMBOLS: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε",
  zeta: "ζ", eta: "η", theta: "θ", iota: "ι", kappa: "κ", lambda: "λ",
  mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ",
  upsilon: "υ", phi: "φ", varphi: "ϕ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
  Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  infty: "∞", pm: "±", mp: "∓", times: "×", cdot: "·", div: "÷",
  leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈", equiv: "≡",
  sum: "∑", prod: "∏", int: "∫", partial: "∂", nabla: "∇",
  rightarrow: "→", to: "→", leftarrow: "←", Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔",
  in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", cup: "∪", cap: "∩",
  forall: "∀", exists: "∃", ldots: "…", cdots: "⋯",
};

/** 离线轻量 LaTeX 片段转可读 HTML（不依赖在线 CDN 或大体积字库）。 */
export function formatLatexToHtml(raw: string): string {
  let out = escapeHtml(raw.trim());
  // \frac{a}{b}
  out = out.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '<span class="md-math-frac"><span class="md-math-num">$1</span><span class="md-math-den">$2</span></span>');
  // \sqrt{x}
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, "√($1)");
  // \text{...} / \mathrm{...}
  out = out.replace(/\\(?:text|mathrm|mathbf|mathit)\{([^{}]+)\}/g, "$1");
  // Greek letters and common operators
  out = out.replace(/\\([a-zA-Z]+)/g, (match, name: string) => SYMBOLS[name] ?? match);
  // Superscripts & subscripts
  out = out.replace(/\^\{([^{}]+)\}/g, "<sup>$1</sup>");
  out = out.replace(/_\{([^{}]+)\}/g, "<sub>$1</sub>");
  out = out.replace(/\^([a-zA-Z0-9])/g, "<sup>$1</sup>");
  out = out.replace(/_([a-zA-Z0-9])/g, "<sub>$1</sub>");
  // Remove remaining simple braces used for grouping
  out = out.replace(/[{}]/g, "");
  return out;
}

/**
 * 在 Markdown 文本中保护代码块后，把 $$...$$ 块级公式和 $...$ 行内公式
 * 预处理为安全占位 HTML，交给 marked 与 DOMPurify 渲染。
 */
export function preprocessOfflineMath(markdown: string): string {
  if (!markdown || !markdown.includes("$")) return markdown;
  const codeSegments: string[] = [];
  // 先抽出围栏代码块与行内反引号，防止误伤代码里的 `$1` / `$HOME`。
  const protectedText = markdown.replace(/(```[\s\S]*?```|`[^`\n]+`)/g, (segment) => {
    const token = `\u0000CODE_SEG_${codeSegments.length}\u0000`;
    codeSegments.push(segment);
    return token;
  });

  let transformed = protectedText.replace(/\$\$([\s\S]+?)\$\$/g, (_match, expr: string) => {
    const body = expr.trim();
    if (!body) return _match;
    return `\n<div class="md-math-block">${formatLatexToHtml(body)}</div>\n`;
  });

  // 行内公式：$...$，排除纯货币数字如 $100 或跨行表达式
  transformed = transformed.replace(
    /(?<!\\)\$(?!\s)(?!\d+(?:[.,]\d+)?(?:\s|$))([^$\n]+?)(?<!\s)\$/g,
    (match, expr: string) => {
      // 至少包含字母、反斜杠或数学运算符才视为公式，避免两个价格 $10 ... $20 被误吞
      if (!/[\\^_=+\-*/]|[a-zA-Z]/.test(expr)) return match;
      return `<span class="md-math-inline">${formatLatexToHtml(expr)}</span>`;
    },
  );

  return transformed.replace(/\u0000CODE_SEG_(\d+)\u0000/g, (_match, idx: string) => codeSegments[Number(idx)] ?? "");
}
