import { describe, expect, it } from "vitest";
import { formatLatexToHtml, preprocessOfflineMath } from "../src/web/math-render";
import { filterSlashCommands } from "../src/web/v4/slash-commands";

describe("math-render", () => {
  it("离线渲染常见 LaTeX 分数、希腊字母、上下标", () => {
    const html = formatLatexToHtml("\\frac{\\alpha + 1}{x^2 + y_0}");
    expect(html).toContain("md-math-frac");
    expect(html).toContain("α");
    expect(html).toContain("<sup>2</sup>");
    expect(html).toContain("<sub>0</sub>");
  });

  it("保护代码块与普通货币价格不被误识别为数学公式", () => {
    const src = "价格是 $100 到 $200，代码 `$x + y$` 不动，但公式 $E = mc^2$ 和 $$\\sum_{i=1}^n i$$ 渲染。";
    const out = preprocessOfflineMath(src);
    expect(out).toContain("$100 到 $200");
    expect(out).toContain("`$x + y$`");
    expect(out).toContain('class="md-math-inline"');
    expect(out).toContain('class="md-math-block"');
    expect(out).toContain("∑");
  });
});

describe("filterSlashCommands", () => {
  it("单行斜杠前缀过滤，带空格或非斜杠返回空", () => {
    expect(filterSlashCommands("/").length).toBeGreaterThanOrEqual(5);
    expect(filterSlashCommands("/se").map((c) => c.name)).toEqual(["search"]);
    expect(filterSlashCommands("/压缩").map((c) => c.name)).toEqual(["compact"]);
    expect(filterSlashCommands("/search 关键词")).toEqual([]);
    expect(filterSlashCommands("普通文本")).toEqual([]);
  });
});
