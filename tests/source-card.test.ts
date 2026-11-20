import { describe, expect, it } from "vitest";
import {
  fallbackSiteIcon,
  sourceCardsHtml,
  sourceDateLabel,
  sourceLabel,
  sourceSnippetLabel,
} from "../src/web/v4/components/source-card";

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

  it("站点图标只在 http(s) 时渲染，缺失或非法时退回首字占位", () => {
    const html = sourceCardsHtml([
      {
        url: "https://example.com/a",
        title: "A",
        site: "Example",
        siteIcon: "https://cdn.deepseek.com/site-icons/example.com",
      },
      { url: "https://example.org/b", title: "B", site: "示例站" },
      { url: "https://example.net/c", title: "C", site: "Evil", siteIcon: "javascript:alert(1)" },
    ]);
    expect(html).toContain('src="https://cdn.deepseek.com/site-icons/example.com"');
    expect(html).not.toContain("javascript:alert");
    // 三张卡都有图标位：缺 siteIcon 的按域名拼 CDN 直链，非法直链也回落到同一套。
    expect((html.match(/class="message-source-icon(?:"| has-icon")/g) ?? []).length).toBe(3);
    expect((html.match(/message-source-icon has-icon/g) ?? []).length).toBe(3);
    expect(html).toContain('src="https://cdn.deepseek.com/site-icons/example.org"');
    expect(html).toContain('src="https://cdn.deepseek.com/site-icons/example.net"');
    // 首字占位始终在，加载失败（404）由捕获阶段监听打 is-missing 露出它。
    expect(html).toContain(">示</span>");
  });

  it("域名兜底直链只对可解析的 http(s) URL 生效", () => {
    expect(fallbackSiteIcon("https://www.example.com/a/b")).toBe(
      "https://cdn.deepseek.com/site-icons/www.example.com",
    );
    expect(fallbackSiteIcon("https://EXAMPLE.com/x")).toBe("https://cdn.deepseek.com/site-icons/example.com");
    expect(fallbackSiteIcon("not a url")).toBeNull();
    expect(fallbackSiteIcon("")).toBeNull();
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
