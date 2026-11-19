import { describe, expect, it } from "vitest";
import { sourceCardsHtml, sourceDateLabel, sourceLabel, sourceSnippetLabel } from "../src/web/v4/components/source-card";

describe("source cards", () => {
  it("站点缺失回退域名，非法 URL 保留原文", () => {
    expect(sourceLabel({ url: "https://www.example.com/a", site: "Example" })).toBe("Example");
    expect(sourceLabel({ url: "https://www.example.com/a" })).toBe("example.com");
    expect(sourceLabel({ url: "not a url" })).toBe("not a url");
  });

  it("日期只保留 ISO 日期，摘要压缩空白并截断", () => {
    expect(sourceDateLabel("2025-09-16T16:0:00+00:00")).toBe("2025-09-16");
    expect(sourceDateLabel(undefined)).toBe("");
    expect(sourceSnippetLabel("  a\n b  ", 4)).toBe("a b");
    expect(sourceSnippetLabel("abcdef", 4)).toBe("abcd…");
  });

  it("前 9 条直接显示，其余折叠；空集合不渲染", () => {
    const sources = Array.from({ length: 12 }, (_, index) => ({
      url: `https://example.com/${index}`,
      title: `来源 ${index}`,
      site: "example.com",
    }));
    const html = sourceCardsHtml(sources);
    const visible = html.split('<details class="message-sources-more">')[0];
    expect((visible.match(/class="message-source-card"/g) ?? []).length).toBe(9);
    expect(html).toContain("还有 3 条来源");
    expect(sourceCardsHtml([])).toBe("");
  });

  it("带 snippet、时间与非 http 链接时仍生成稳定卡片", () => {
    const html = sourceCardsHtml([
      {
        url: "mailto:test@example.com",
        title: "邮件",
        site: "example.com",
        publishedAt: "2025-09-16T00:00:00Z",
        snippet: "一段摘要",
      },
    ]);
    expect(html).toContain("is-unsafe");
    expect(html).toContain("2025-09-16");
    expect(html).toContain("一段摘要");
    expect(html).toContain('href="#"');
  });
});
