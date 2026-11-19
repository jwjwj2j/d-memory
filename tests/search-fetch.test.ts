import { describe, expect, it } from "vitest";
import { ApiError, apiErrorText, finalizeSourceRanges } from "../src/web/v4/api";
import { fetchFallbackText, summarizePage } from "../src/web/v4/fetch-page";
import { mergeSearchHits, normalizeSearchResults } from "../src/web/v4/search";
import type { MemoryReference } from "../src/web/v4/types";

describe("search result normalization", () => {
  it("只认带 URL 的结果，保留站点、时间与分数", () => {
    const hits = normalizeSearchResults({
      results: [
        {
          title: "甲",
          url: "https://a.example",
          snippet: "摘要",
          summary: "长摘要",
          content: "",
          site_name: "A 站",
          date: "2025-09-16T00:00:00Z",
          rerank_score: 2.4,
          authority: 3,
        },
        { title: "无地址" },
        { url: "https://b.example" },
      ],
    });
    expect(hits).toHaveLength(2);
    expect(hits[0]).toMatchObject({
      title: "甲",
      site: "A 站",
      publishedAt: "2025-09-16T00:00:00Z",
      score: 2.4,
      authority: 3,
    });
  });

  it("空 results 或畸形载荷返回空数组，界面显示未检索到可靠来源", () => {
    expect(normalizeSearchResults({ results: [] })).toEqual([]);
    expect(normalizeSearchResults(null)).toEqual([]);
  });
});

describe("mergeSearchHits", () => {
  const local: MemoryReference[] = [
    { conversationId: "c1", title: "本地 A", snippet: "本地摘要", score: 0.9 },
    { conversationId: "c2", title: "本地 B", snippet: "本地摘要", score: 0.2 },
  ];
  const web = [
    {
      title: "网页 A",
      url: "https://a.example",
      snippet: "网页摘要",
      summary: "长摘要",
      content: "",
      score: 2.4,
    },
    {
      title: "网页重复",
      url: "https://a.example",
      snippet: "重复",
      summary: "",
      content: "",
      score: 3,
    },
    {
      title: "网页 B",
      url: "https://b.example",
      snippet: "网页摘要",
      summary: "",
      content: "",
      score: 1.2,
    },
  ];

  it("本地与网页按归一相关度统一排序，网页 URL 去重", () => {
    const merged = mergeSearchHits(local, web);
    expect(merged).toHaveLength(4);
    expect(merged.map((item) => (item.kind === "local" ? item.ref.title : item.hit.title))).toEqual([
      "本地 A",
      "网页 A",
      "网页 B",
      "本地 B",
    ]);
  });

  it("本地命中保留对话 id，网页命中保留 URL", () => {
    const merged = mergeSearchHits(local, web);
    const firstLocal = merged.find((item) => item.kind === "local");
    const firstWeb = merged.find((item) => item.kind === "web");
    expect(firstLocal?.kind === "local" ? firstLocal.ref.conversationId : "").toBe("c1");
    expect(firstWeb?.kind === "web" ? firstWeb.hit.url : "").toBe("https://a.example");
  });
});

describe("fetch page helpers", () => {
  it("客户端摘要去掉 Markdown 标记且截断", () => {
    const summary = summarizePage("# 标题\n\n[链接](https://example.com) 正文", 5);
    expect(summary).toBe("标题 链接…");
  });

  it("每类取回失败都有可操作的回退文案", () => {
    expect(fetchFallbackText("timeout")).toContain("超时");
    expect(fetchFallbackText("too-large")).toContain("过大");
    expect(fetchFallbackText("login")).toContain("登录");
    expect(fetchFallbackText("unavailable")).toContain("浏览器打开");
    expect(fetchFallbackText("network")).toContain("浏览器打开");
  });
});

describe("failure matrix", () => {
  it("402/403/429 各自独立且可操作", () => {
    expect(apiErrorText(new ApiError(402, "no balance"))).toContain("余额不足");
    expect(apiErrorText(new ApiError(403, "forbidden"))).toContain("没有访问权限");
    expect(apiErrorText(new ApiError(429, "rate"))).toContain("过于频繁");
  });

  it("越界区间只清位置，不丢来源", () => {
    const sources = finalizeSourceRanges(
      [{ url: "https://a.example", title: "A", startIndex: 0, endIndex: 99 }],
      3,
    );
    expect(sources).toHaveLength(1);
    expect(sources[0].endIndex).toBeUndefined();
  });
});
