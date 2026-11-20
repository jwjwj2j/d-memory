import { describe, expect, it } from "vitest";
import { normalizeUsage } from "../src/web/v4/api";
import {
  accumulateUsage,
  cacheHitRate,
  equivalentSavedTokens,
} from "../src/web/v4/usage";
import { emptyUsageStats, type UsageStats } from "../src/web/v4/types";

describe("normalizeUsage", () => {
  it("解析 DeepSeek 的缓存命中/未命中字段", () => {
    const usage = normalizeUsage({
      prompt_tokens: 12000,
      completion_tokens: 800,
      total_tokens: 12800,
      prompt_cache_hit_tokens: 10000,
      prompt_cache_miss_tokens: 2000,
    });
    expect(usage).toMatchObject({
      promptTokens: 12000,
      completionTokens: 800,
      totalTokens: 12800,
      cacheHitTokens: 10000,
      cacheMissTokens: 2000,
    });
  });

  it("没有缓存字段时不写这两个属性，非官方提供商不受影响", () => {
    const usage = normalizeUsage({ prompt_tokens: 100, completion_tokens: 20 });
    expect(usage).toBeDefined();
    expect("cacheHitTokens" in usage!).toBe(false);
    expect("cacheMissTokens" in usage!).toBe(false);
  });

  it("负数与非法值被忽略，字符串数字可解析", () => {
    const usage = normalizeUsage({
      prompt_tokens: "100",
      completion_tokens: 10,
      prompt_cache_hit_tokens: -5,
      prompt_cache_miss_tokens: "90",
    });
    expect(usage?.cacheHitTokens).toBeUndefined();
    expect(usage?.cacheMissTokens).toBe(90);
  });

  it("全 0 用量返回 undefined，避免写入空记录", () => {
    expect(normalizeUsage({ prompt_tokens: 0, completion_tokens: 0 })).toBeUndefined();
    expect(normalizeUsage(null)).toBeUndefined();
  });
});

describe("cacheHitRate", () => {
  it("没有缓存数据时返回 null（界面显示 —）", () => {
    expect(cacheHitRate({})).toBeNull();
    expect(cacheHitRate({ cacheHitTokens: 0, cacheMissTokens: 0 })).toBeNull();
  });

  it("按命中/(命中+未命中)计算，支持 0 与 1 的边界", () => {
    expect(cacheHitRate({ cacheHitTokens: 8000, cacheMissTokens: 2000 })).toBeCloseTo(0.8);
    expect(cacheHitRate({ cacheHitTokens: 0, cacheMissTokens: 500 })).toBe(0);
    expect(cacheHitRate({ cacheHitTokens: 500, cacheMissTokens: 0 })).toBe(1);
  });

  it("负数被夹到 0，不产生负比率", () => {
    expect(cacheHitRate({ cacheHitTokens: -10, cacheMissTokens: 100 })).toBe(0);
  });
});

describe("equivalentSavedTokens", () => {
  it("按命中价 1/50 折算回 token 数", () => {
    expect(equivalentSavedTokens({ cacheHitTokens: 100, cacheMissTokens: 0 })).toBe(98);
    expect(equivalentSavedTokens({ cacheHitTokens: 0, cacheMissTokens: 100 })).toBe(0);
  });
});

describe("accumulateUsage", () => {
  it("首次请求创建当天记录并累加缓存字段", () => {
    const stats = accumulateUsage(
      emptyUsageStats(),
      { promptTokens: 12000, completionTokens: 800, totalTokens: 12800, cacheHitTokens: 10000, cacheMissTokens: 2000 },
      "deepseek-flash",
      "2026-11-20",
      1_700_000_000_000,
    );
    expect(stats.requests).toBe(1);
    expect(stats.promptTokens).toBe(12000);
    expect(stats.cacheHitTokens).toBe(10000);
    expect(stats.cacheMissTokens).toBe(2000);
    expect(stats.models["deepseek-flash"]).toBe(1);
    expect(stats.daily["2026-11-20"]).toMatchObject({
      promptTokens: 12000,
      completionTokens: 800,
      requests: 1,
      cacheHitTokens: 10000,
      cacheMissTokens: 2000,
    });
    expect(stats.updatedAt).toBe(1_700_000_000_000);
  });

  it("累加到已有记录，且不修改入参", () => {
    const base = accumulateUsage(
      emptyUsageStats(),
      { promptTokens: 100, completionTokens: 10, totalTokens: 110, cacheHitTokens: 80, cacheMissTokens: 20 },
      "m",
      "2026-11-20",
    );
    const snapshot = JSON.stringify(base);
    const next = accumulateUsage(
      base,
      { promptTokens: 200, completionTokens: 20, totalTokens: 220, cacheHitTokens: 180, cacheMissTokens: 20 },
      "m",
      "2026-11-20",
    );
    expect(JSON.stringify(base)).toBe(snapshot);
    expect(next.requests).toBe(2);
    expect(next.promptTokens).toBe(300);
    expect(next.cacheHitTokens).toBe(260);
    expect(next.cacheMissTokens).toBe(40);
    expect(next.daily["2026-11-20"].requests).toBe(2);
    expect(next.models["m"]).toBe(2);
  });

  it("旧统计文件没有缓存字段时按 0 处理，历史计数不丢", () => {
    const legacy: UsageStats = {
      promptTokens: 5000,
      completionTokens: 400,
      requests: 3,
      daily: {
        "2026-11-19": { date: "2026-11-19", promptTokens: 5000, completionTokens: 400, requests: 3, models: { m: 3 } },
      },
      models: { m: 3 },
      updatedAt: 1,
    };
    const next = accumulateUsage(
      legacy,
      { promptTokens: 100, completionTokens: 10, totalTokens: 110, cacheHitTokens: 60, cacheMissTokens: 40 },
      "m",
      "2026-11-20",
    );
    expect(next.requests).toBe(4);
    expect(next.promptTokens).toBe(5100);
    expect(next.cacheHitTokens).toBe(60);
    expect(next.daily["2026-11-19"].requests).toBe(3);
    expect(next.daily["2026-11-19"].cacheHitTokens ?? 0).toBe(0);
    expect(next.daily["2026-11-20"].requests).toBe(1);
  });

  it("非 DeepSeek 请求没有缓存字段时只累加普通计数", () => {
    const next = accumulateUsage(
      emptyUsageStats(),
      { promptTokens: 300, completionTokens: 50, totalTokens: 350 },
      "kimi",
      "2026-11-20",
    );
    expect(next.cacheHitTokens).toBe(0);
    expect(next.cacheMissTokens).toBe(0);
    expect(next.daily["2026-11-20"].cacheHitTokens ?? 0).toBe(0);
  });
});
