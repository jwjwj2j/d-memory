/**
 * 用量累计与缓存命中率。
 *
 * 只输出 token 计数与比率，不折算金额：产品已彻底移除费用/价格统计。
 * 「等价省下」是把命中 tokens 按未命中价计费的差额换算回 token 数，
 * 用来让用户看清优化幅度，不是账单。
 */
import type { TokenUsage, UsageStats } from "./types";

/** 命中价约为未命中价的 1/50（DeepSeek 官方定价口径）。 */
const CACHE_HIT_PRICE_RATIO = 1 / 50;

type CacheCounts = Pick<TokenUsage, "cacheHitTokens" | "cacheMissTokens">;

/** 命中率 0–1；没有缓存数据（总数为 0）时返回 null，界面显示「—」。 */
export function cacheHitRate(usage: CacheCounts): number | null {
  const hit = Math.max(0, usage.cacheHitTokens ?? 0);
  const miss = Math.max(0, usage.cacheMissTokens ?? 0);
  const total = hit + miss;
  if (total === 0) return null;
  return hit / total;
}

/** 命中 tokens 若按未命中价计费会多花多少，换算成「等价 token 数」。 */
export function equivalentSavedTokens(usage: CacheCounts): number {
  const hit = Math.max(0, usage.cacheHitTokens ?? 0);
  return Math.round(hit * (1 - CACHE_HIT_PRICE_RATIO));
}

/**
 * 把一次请求的用量并入统计；纯函数，返回新对象，不修改入参。
 * 旧统计文件没有缓存字段时按 0 处理，不影响已有计数。
 */
export function accumulateUsage(
  stats: UsageStats,
  usage: TokenUsage,
  model: string,
  dayKey: string,
  now: number = Date.now(),
): UsageStats {
  const hit = Math.max(0, usage.cacheHitTokens ?? 0);
  const miss = Math.max(0, usage.cacheMissTokens ?? 0);
  const day = stats.daily[dayKey] ?? {
    date: dayKey,
    promptTokens: 0,
    completionTokens: 0,
    requests: 0,
    models: {},
  };
  return {
    ...stats,
    promptTokens: stats.promptTokens + usage.promptTokens,
    completionTokens: stats.completionTokens + usage.completionTokens,
    requests: stats.requests + 1,
    cacheHitTokens: (stats.cacheHitTokens ?? 0) + hit,
    cacheMissTokens: (stats.cacheMissTokens ?? 0) + miss,
    models: { ...stats.models, [model]: (stats.models[model] ?? 0) + 1 },
    daily: {
      ...stats.daily,
      [dayKey]: {
        ...day,
        promptTokens: day.promptTokens + usage.promptTokens,
        completionTokens: day.completionTokens + usage.completionTokens,
        requests: day.requests + 1,
        cacheHitTokens: (day.cacheHitTokens ?? 0) + hit,
        cacheMissTokens: (day.cacheMissTokens ?? 0) + miss,
        models: { ...day.models, [model]: (day.models[model] ?? 0) + 1 },
      },
    },
    updatedAt: now,
  };
}
