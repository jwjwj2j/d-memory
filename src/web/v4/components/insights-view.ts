/**
 * 洞察视图模块。
 *
 * 桌面洞察 Tab 与手机洞察页共用同一套统计口径、关键词派生与 ECharts 生命周期。
 * 调用方只负责提供 mount 节点和筛选状态；派生、option 与图表实例都留在模块内部。
 */
import type * as echarts from "echarts";
import { extractKeywords } from "../../keywords";
import { buildHeatmap, localDateKey } from "../../stats";
import {
  buildInsightsSourceShare,
  buildInsightsStats,
  filterInsightsConversations,
  formatCompactNumber,
  insightsRangeStart,
  type InsightsKeyword,
  type InsightsRange,
  type InsightsSourceItem,
  type InsightsStats,
} from "./insights-data";
import type { ChatPlatform } from "../../../types";
import type { UniversalConversation } from "../types";

export type { InsightsRange, InsightsStats, InsightsSourceItem, InsightsKeyword } from "./insights-data";

export type InsightsSurfaceKind = "desktop" | "mobile";

export interface InsightsViewHost {
  conversations(): UniversalConversation[];
  platform(): ChatPlatform | "all";
  range(): InsightsRange;
  theme(): "light" | "dark";
}

export interface InsightsViewApi {
  /** 桌面洞察面板挂载点；图表实例在此创建。 */
  mountDesktop(root: HTMLElement): void;
  /** 手机洞察页挂载点；隐藏时只更新数据，可见后再初始化图表。 */
  mountMobile(root: HTMLElement): void;
  /** 平台 + 周期筛选后的对话，供最近记忆与移动首页复用。 */
  filteredConversations(): UniversalConversation[];
  /** 重算派生数据并刷新所有已挂载表面的 DOM 与图表。 */
  refresh(): void;
  resize(): void;
  /** 对话数据变更后清空关键词缓存。 */
  invalidate(): void;
}

const MAX_WORDS = 60;

interface SurfaceCharts {
  heat: echarts.ECharts;
  word: echarts.ECharts;
  keywords: echarts.ECharts;
}

interface Surface {
  root: HTMLElement;
  kind: InsightsSurfaceKind;
  charts?: SurfaceCharts;
  /** 图表库按需加载期间的进行中任务，避免并发 refresh 重复 init。 */
  chartsLoading?: Promise<SurfaceCharts | undefined>;
}

/** 桌面与手机 DOM 契约的唯一映射点：模板改 data 属性时只改这里。 */
const SURFACE_SELECTORS: Record<InsightsSurfaceKind, { stats: string; source: string }> = {
  desktop: { stats: "[data-stat]", source: "[data-source-share]" },
  mobile: { stats: "[data-mstat]", source: "[data-msource-share]" },
};

interface ChartPalette {
  light: boolean;
  chartText: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipText: string;
  emptyCell: string;
  cellBorder: string;
  emptyText: string;
  accent: string;
  accentStrong: string;
  accentSoft: string;
}

export function createInsightsView(host: InsightsViewHost): InsightsViewApi {
  const surfaces: Surface[] = [];
  const keywordCache = new Map<string, InsightsKeyword[]>();

  function palette(): ChartPalette {
    const light = host.theme() === "light";
    const style = getComputedStyle(document.documentElement);
    const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    return {
      light,
      chartText: token("--text-muted", light ? "#5E5E63" : "#98989F"),
      tooltipBg: token("--elevated", light ? "#FFFFFF" : "#262832"),
      tooltipBorder: token("--border", light ? "#E5E7EB" : "#3A3C46"),
      tooltipText: token("--text", light ? "#1D1D1F" : "#F5F5F7"),
      emptyCell: token("--panel-soft", light ? "#F2F4F8" : "#242630"),
      cellBorder: token("--border", light ? "#E5E7EB" : "#3A3C46"),
      emptyText: token("--text-muted", light ? "#5E5E63" : "#98989F"),
      accent: token("--accent", light ? "#007AFF" : "#0A84FF"),
      accentStrong: token("--accent-strong", light ? "#0055CC" : "#5AC8FA"),
      accentSoft: token("--accent-soft", light ? "#DCEBFF" : "#15325B"),
    };
  }

  /** ECharts 的 canvas 只吃具体颜色：把 token 的十六进制换成带透明度的 rgba。 */
  function alphaColor(color: string, alpha: number): string {
    const hex = color.replace("#", "");
    if (/^[0-9a-f]{6}$/i.test(hex)) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    return color;
  }

  function filteredConversations(): UniversalConversation[] {
    return filterInsightsConversations(host.conversations(), host.platform(), host.range());
  }

  /** 平台筛选后的全集；热力图固定 365 天，不跟随周期筛选。 */
  function platformConversations(): UniversalConversation[] {
    return filterInsightsConversations(host.conversations(), host.platform(), "all");
  }

  function keywordWords(): InsightsKeyword[] {
    const source = filteredConversations();
    const cacheKey = `${host.platform()}|${host.range()}|${source
      .map((conversation) => `${conversation.id}:${conversation.updatedAt}`)
      .join("|")}`;
    const cached = keywordCache.get(cacheKey);
    if (cached) return cached;
    const words = extractKeywords(
      source.map((conversation) => ({
        title: conversation.title,
        platform: conversation.platform,
        messages: conversation.messages.map((message) => ({
          role: message.role,
          content: message.content,
          thinking: message.thinking,
        })),
      })),
      { maxKeywords: MAX_WORDS, includeAssistant: false },
    ).map((item) => ({ word: item.word, score: item.score }));
    keywordCache.set(cacheKey, words);
    return words;
  }

  function sourceShareHtml(items: InsightsSourceItem[]): string {
    const total = items.reduce((sum, item) => sum + item.count, 0);
    if (total === 0) return `<p class="source-share-empty">当前筛选范围内还没有对话</p>`;
    return items
      .map((item) => {
        const percent = Math.round((item.count / total) * 100);
        return `<div class="source-share-row">
        <span class="source-share-label">${item.label}</span>
        <span class="source-share-track"><span class="source-share-fill" style="width:${percent}%"></span></span>
        <span class="source-share-value">${item.count} · ${percent}%</span>
      </div>`;
      })
      .join("");
  }

  function buildHeatmapOption(): echarts.EChartsOption {
    const p = palette();
    const dayCounts = new Map<string, number>();
    for (const conversation of platformConversations()) {
      for (const message of conversation.messages) {
        const key = localDateKey(message.createdAt || conversation.updatedAt);
        dayCounts.set(key, (dayCounts.get(key) ?? 0) + 1);
      }
    }
    const maxCount = Math.max(1, ...dayCounts.values());
    // 消息量很少时按比例算出的分档会重叠（例如 max=2 时 0.2/0.4 都取整成 1），
    // ECharts 会报 lower bound > upper bound；这里保证分档严格递增且不越过 maxCount。
    const cut = (ratio: number, floor: number) =>
      Math.min(maxCount, Math.max(floor, Math.round(maxCount * ratio)));
    const t1 = cut(0.2, 1);
    const t2 = cut(0.4, t1 + 1);
    const t3 = cut(0.6, t2 + 1);
    const heatColors = [
      alphaColor(p.accent, 0.14),
      alphaColor(p.accent, 0.3),
      alphaColor(p.accent, 0.52),
      alphaColor(p.accent, 0.82),
    ];
    const pieces = maxCount <= 1
      ? [{ min: 1, color: heatColors[3] }]
      : [
          { min: 1, max: t1, color: heatColors[0] },
          ...(t1 < maxCount ? [{ min: t1 + 1, max: t2, color: heatColors[1] }] : []),
          ...(t2 < maxCount ? [{ min: t2 + 1, max: t3, color: heatColors[2] }] : []),
          ...(t3 < maxCount ? [{ min: t3 + 1, color: heatColors[3] }] : []),
        ];
    const days = buildHeatmap(dayCounts, new Date(), 365);
    const data = days.map((day) => [day.key, day.count]);
    const start = days[0]?.key ?? localDateKey(Date.now());
    const end = days[days.length - 1]?.key ?? start;
    return {
      backgroundColor: "transparent",
      tooltip: {
        backgroundColor: p.tooltipBg,
        borderColor: p.tooltipBorder,
        textStyle: { color: p.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const value = params as { value?: [string, number] };
          return `${value.value?.[0] ?? ""} · ${value.value?.[1] ?? 0} 条消息`;
        },
      },
      visualMap: {
        show: false,
        type: "piecewise",
        min: 0,
        max: maxCount,
        pieces,
      },
      calendar: {
        range: [start, end],
        left: 42,
        right: 14,
        top: 28,
        bottom: 8,
        cellSize: 10,
        splitLine: { show: false },
        itemStyle: { color: p.emptyCell, borderColor: p.cellBorder, borderWidth: 1 },
        dayLabel: { color: p.chartText, fontSize: 10, firstDay: 1, nameMap: ["日", "一", "二", "三", "四", "五", "六"] },
        monthLabel: { color: p.chartText, fontSize: 10 },
        yearLabel: { show: false },
      },
      series: [
        {
          type: "heatmap",
          coordinateSystem: "calendar",
          data,
          itemStyle: { borderRadius: 2 },
          emphasis: { itemStyle: { borderColor: p.chartText, borderWidth: 1 } },
        },
      ],
    };
  }

  function buildWordCloudOption(): echarts.EChartsOption {
    const p = palette();
    // 单色阶：次文字 → 主色，禁止彩虹；跟随当前强调色。
    const scaleColors = p.light
      ? [p.emptyText, alphaColor(p.accent, 0.3), alphaColor(p.accent, 0.52), alphaColor(p.accent, 0.76), p.accentStrong]
      : [p.emptyText, alphaColor(p.accent, 0.32), alphaColor(p.accent, 0.54), alphaColor(p.accent, 0.78), p.accentStrong];
    const words = keywordWords();
    if (words.length === 0) {
      return {
        graphic: [
          {
            type: "text",
            left: "center",
            top: "middle",
            style: { text: "还没有可分析的关键词", fill: p.emptyText, fontSize: 12 },
          },
        ],
        series: [],
      };
    }
    const maxScore = Math.max(1, ...words.map((word) => word.score));
    return {
      backgroundColor: "transparent",
      tooltip: {
        backgroundColor: p.tooltipBg,
        borderColor: p.tooltipBorder,
        textStyle: { color: p.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const value = params as { name?: string; value?: number };
          return `${value.name ?? ""} · ${(value.value ?? 0).toFixed(1)}`;
        },
      },
      series: [
        {
          type: "wordCloud",
          shape: "circle",
          left: "center",
          top: "center",
          width: "94%",
          height: "94%",
          sizeRange: [12, 32],
          rotationRange: [0, 0],
          gridSize: 8,
          drawOutOfBound: false,
          textStyle: {
            fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
            color: (params: { value?: number }) => {
              const ratio = Math.max(0, Math.min(1, (params?.value ?? 0) / maxScore));
              return scaleColors[Math.min(scaleColors.length - 1, Math.floor(ratio * scaleColors.length))];
            },
          },
          data: words.map((word) => ({ name: word.word, value: word.score })),
        },
      ],
    };
  }

  /** 关键词分布：取 TF-IDF 权重最高的 8 个词做单色阶横向条形。 */
  function buildKeywordOption(): echarts.EChartsOption {
    const p = palette();
    const textColor = p.chartText;
    const words = keywordWords().slice(0, 8);
    if (words.length === 0) {
      return {
        graphic: [
          {
            type: "text",
            left: "center",
            top: "middle",
            style: { text: "还没有可分析的关键词", fill: p.emptyText, fontSize: 12 },
          },
        ],
        series: [],
      };
    }
    return {
      backgroundColor: "transparent",
      grid: { left: 12, right: 34, top: 10, bottom: 6, containLabel: true },
      tooltip: {
        backgroundColor: p.tooltipBg,
        borderColor: p.tooltipBorder,
        textStyle: { color: p.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const value = params as { name?: string; value?: number };
          return `${value.name ?? ""} · 权重 ${(value.value ?? 0).toFixed(1)}`;
        },
      },
      xAxis: {
        type: "value",
        axisLabel: { color: textColor, fontSize: 10 },
        splitLine: { lineStyle: { color: alphaColor(p.cellBorder, p.light ? 0.4 : 0.45) } },
      },
      yAxis: {
        type: "category",
        inverse: true,
        data: words.map((word) => word.word),
        axisLabel: { color: textColor, fontSize: 11 },
        axisTick: { show: false },
        axisLine: { show: false },
      },
      series: [
        {
          type: "bar",
          data: words.map((word) => Number(word.score.toFixed(1))),
          barWidth: 10,
          label: { show: true, position: "right", color: textColor, fontSize: 10 },
          itemStyle: { color: alphaColor(p.accent, 0.55), borderRadius: [0, 4, 4, 0] },
        },
      ],
    };
  }

  /** ECharts 与词云扩展按需加载：不进入洞察视图就不下载这两个大依赖。 */
  let echartsLoader: Promise<typeof import("echarts")> | undefined;

  function loadEcharts(): Promise<typeof import("echarts")> {
    if (!echartsLoader) {
      echartsLoader = import("echarts").then(async (lib) => {
        await import("echarts-wordcloud");
        return lib;
      });
    }
    return echartsLoader;
  }

  function ensureCharts(surface: Surface): Promise<SurfaceCharts | undefined> {
    if (surface.charts) return Promise.resolve(surface.charts);
    if (surface.chartsLoading) return surface.chartsLoading;
    // 隐藏容器宽度为 0；等 surface 可见后由 refresh() 再初始化。
    if (!surface.root.isConnected || surface.root.clientWidth === 0) return Promise.resolve(undefined);
    const heatEl = surface.root.querySelector<HTMLElement>('[data-chart="heatmap"], [data-mchart="heatmap"]');
    const wordEl = surface.root.querySelector<HTMLElement>('[data-chart="wordcloud"], [data-mchart="wordcloud"]');
    const keywordEl = surface.root.querySelector<HTMLElement>('[data-chart="keywords"], [data-mchart="keywords"]');
    if (!heatEl || !wordEl || !keywordEl) return Promise.resolve(undefined);
    const loading = loadEcharts().then((echartsLib) => {
      surface.chartsLoading = undefined;
      if (surface.charts) return surface.charts;
      surface.charts = {
        heat: echartsLib.init(heatEl, undefined, { renderer: "canvas" }),
        word: echartsLib.init(wordEl, undefined, { renderer: "canvas" }),
        keywords: echartsLib.init(keywordEl, undefined, { renderer: "canvas" }),
      };
      return surface.charts;
    });
    surface.chartsLoading = loading;
    return loading;
  }

  function applyStats(surface: Surface, stats: InsightsStats): void {
    const selectors = SURFACE_SELECTORS[surface.kind];
    surface.root.querySelectorAll<HTMLElement>(selectors.stats).forEach((element) => {
      const key = element.dataset.stat ?? element.dataset.mstat;
      if (!key) return;
      const value = stats[key as keyof InsightsStats];
      if (value === undefined) return;
      element.textContent = key === "characters" ? formatCompactNumber(value) : String(value);
    });
  }

  function applySource(surface: Surface, html: string): void {
    const target = surface.root.querySelector<HTMLElement>(SURFACE_SELECTORS[surface.kind].source);
    if (target) target.innerHTML = html;
  }

  function scrollHeatToLatest(surface: Surface): void {
    const heatCard = surface.root
      .querySelector<HTMLElement>('[data-mchart="heatmap"]')
      ?.closest<HTMLElement>(".chart-card");
    if (heatCard) heatCard.scrollLeft = Math.max(0, heatCard.scrollWidth - heatCard.clientWidth);
  }

  function mount(kind: InsightsSurfaceKind, root: HTMLElement): void {
    const existing = surfaces.find((surface) => surface.kind === kind);
    if (existing) {
      if (existing.root === root) return;
      existing.charts?.heat.dispose();
      existing.charts?.word.dispose();
      existing.charts?.keywords.dispose();
      existing.root = root;
      existing.charts = undefined;
      existing.chartsLoading = undefined;
      return;
    }
    surfaces.push({ root, kind });
  }

  async function refreshAsync(): Promise<void> {
    const now = Date.now();
    const filtered = filterInsightsConversations(host.conversations(), host.platform(), host.range(), now);
    const stats = buildInsightsStats(filtered, insightsRangeStart(host.range(), now));
    const sourceHtml = sourceShareHtml(buildInsightsSourceShare(filtered));
    // option 与数据无关，只按当前主题构建一次，供所有 surface 复用。
    const heatOption = buildHeatmapOption();
    const wordOption = buildWordCloudOption();
    const keywordOption = buildKeywordOption();
    for (const surface of surfaces) {
      const firstMount = !surface.charts;
      applyStats(surface, stats);
      applySource(surface, sourceHtml);
      const charts = await ensureCharts(surface);
      if (!charts) continue;
      charts.heat.setOption(heatOption, true);
      charts.word.setOption(wordOption, true);
      charts.keywords.setOption(keywordOption, true);
      charts.heat.resize();
      charts.word.resize();
      charts.keywords.resize();
      // 只在首次初始化时定位到最近日期；换主题/刷新不重置用户滚动位置。
      if (surface.kind === "mobile" && firstMount) scrollHeatToLatest(surface);
    }
  }

  function refresh(): void {
    void refreshAsync();
  }

  function resize(): void {
    for (const surface of surfaces) {
      surface.charts?.heat.resize();
      surface.charts?.word.resize();
      surface.charts?.keywords.resize();
    }
  }

  return {
    mountDesktop: (root) => mount("desktop", root),
    mountMobile: (root) => mount("mobile", root),
    filteredConversations,
    refresh,
    resize,
    invalidate: () => keywordCache.clear(),
  };
}
