import React, { useEffect, useMemo, useRef, useState } from "react";
import type * as EChartsNamespace from "echarts";
import { extractKeywords } from "../../../keywords";
import { buildHeatmap, localDateKey } from "../../../stats";
import { collectBookmarkedMessages } from "../../bookmarks";
import {
  buildInsightsSourceShare,
  buildInsightsStats,
  filterInsightsConversations,
  formatCompactNumber,
  insightsRangeStart,
} from "../../components/insights-data";
import { Icon } from "../components/Icon";
import { conversationTitle, formatShortDate, useAppStore } from "../store/useAppStore";
import {
  INSIGHTS_RANGE_OPTIONS,
  PLATFORM_LABELS,
  collectAvailablePlatforms,
  filterBookmarkedByQuery,
} from "./view-helpers";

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

function readChartPalette(light: boolean) {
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
  };
}

export function InsightsView() {
  const conversations = useAppStore((s) => s.conversations);
  const insightsPlatform = useAppStore((s) => s.insightsPlatform);
  const insightsRange = useAppStore((s) => s.insightsRange);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const accent = useAppStore((s) => s.settings.appearance.accent);

  const setInsightsPlatform = useAppStore((s) => s.setInsightsPlatform);
  const setInsightsRange = useAppStore((s) => s.setInsightsRange);
  const openSearchTab = useAppStore((s) => s.openSearchTab);
  const openConversation = useAppStore((s) => s.openConversation);
  const createDraftTab = useAppStore((s) => s.createDraftTab);
  const openView = useAppStore((s) => s.openView);
  const setSettingsGroup = useAppStore((s) => s.setSettingsGroup);
  const exportAllBookmarks = useAppStore((s) => s.exportAllBookmarks);

  const [recallQuery, setRecallQuery] = useState("");
  const [bookmarkFilter, setBookmarkFilter] = useState("");

  const heatRef = useRef<HTMLDivElement>(null);
  const wordRef = useRef<HTMLDivElement>(null);
  const kwRef = useRef<HTMLDivElement>(null);
  const chartsRef = useRef<{
    heat: EChartsNamespace.ECharts;
    word: EChartsNamespace.ECharts;
    keywords: EChartsNamespace.ECharts;
  } | null>(null);

  const availablePlatforms = useMemo(
    () => collectAvailablePlatforms(conversations),
    [conversations],
  );

  const filteredConversations = useMemo(
    () => filterInsightsConversations(conversations, insightsPlatform, insightsRange),
    [conversations, insightsPlatform, insightsRange],
  );

  const platformConversations = useMemo(
    () => filterInsightsConversations(conversations, insightsPlatform, "all"),
    [conversations, insightsPlatform],
  );

  const stats = useMemo(
    () => buildInsightsStats(filteredConversations, insightsRangeStart(insightsRange)),
    [filteredConversations, insightsRange],
  );

  const sourceShare = useMemo(
    () => buildInsightsSourceShare(filteredConversations),
    [filteredConversations],
  );
  const sourceTotal = useMemo(
    () => sourceShare.reduce((sum, item) => sum + item.count, 0),
    [sourceShare],
  );

  const keywords = useMemo(
    () =>
      extractKeywords(
        filteredConversations.map((c) => ({
          title: c.title,
          platform: c.platform,
          messages: c.messages.map((m) => ({
            role: m.role,
            content: m.content,
            thinking: m.thinking,
          })),
        })),
        { maxKeywords: 60, includeAssistant: false },
      ).map((item) => ({ word: item.word, score: item.score })),
    [filteredConversations],
  );

  const recentConversations = useMemo(
    () =>
      [...filteredConversations]
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 8),
    [filteredConversations],
  );

  const allBookmarks = useMemo(
    () => collectBookmarkedMessages(conversations, 60),
    [conversations],
  );
  const visibleBookmarks = useMemo(
    () => filterBookmarkedByQuery(allBookmarks, bookmarkFilter).slice(0, 12),
    [allBookmarks, bookmarkFilter],
  );

  // Lazy-load and update ECharts instances
  useEffect(() => {
    let disposed = false;

    const renderCharts = async () => {
      const heatEl = heatRef.current;
      const wordEl = wordRef.current;
      const kwEl = kwRef.current;
      if (!heatEl || !wordEl || !kwEl) return;

      const echartsLib = await loadEcharts();
      if (disposed) return;

      if (!chartsRef.current) {
        chartsRef.current = {
          heat: echartsLib.init(heatEl, undefined, { renderer: "canvas" }),
          word: echartsLib.init(wordEl, undefined, { renderer: "canvas" }),
          keywords: echartsLib.init(kwEl, undefined, { renderer: "canvas" }),
        };
      }

      const p = readChartPalette(resolvedTheme === "light");

      // 1. 365-day Heatmap
      const dayCounts = new Map<string, number>();
      for (const conv of platformConversations) {
        for (const msg of conv.messages) {
          const key = localDateKey(msg.createdAt || conv.updatedAt);
          dayCounts.set(key, (dayCounts.get(key) ?? 0) + 1);
        }
      }
      const maxCount = Math.max(1, ...dayCounts.values());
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
      const pieces =
        maxCount <= 1
          ? [{ min: 1, color: heatColors[3] }]
          : [
              { min: 1, max: t1, color: heatColors[0] },
              ...(t1 < maxCount ? [{ min: t1 + 1, max: t2, color: heatColors[1] }] : []),
              ...(t2 < maxCount ? [{ min: t2 + 1, max: t3, color: heatColors[2] }] : []),
              ...(t3 < maxCount ? [{ min: t3 + 1, color: heatColors[3] }] : []),
            ];
      const days = buildHeatmap(dayCounts, new Date(), 365);
      const heatStart = days[0]?.key ?? localDateKey(Date.now());
      const heatEnd = days[days.length - 1]?.key ?? heatStart;

      chartsRef.current.heat.setOption(
        {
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
          visualMap: { show: false, type: "piecewise", min: 0, max: maxCount, pieces },
          calendar: {
            range: [heatStart, heatEnd],
            left: 42,
            right: 14,
            top: 28,
            bottom: 8,
            cellSize: 10,
            splitLine: { show: false },
            itemStyle: { color: p.emptyCell, borderColor: p.cellBorder, borderWidth: 1 },
            dayLabel: {
              color: p.chartText,
              fontSize: 10,
              firstDay: 1,
              nameMap: ["日", "一", "二", "三", "四", "五", "六"],
            },
            monthLabel: { color: p.chartText, fontSize: 10 },
            yearLabel: { show: false },
          },
          series: [
            {
              type: "heatmap",
              coordinateSystem: "calendar",
              data: days.map((d) => [d.key, d.count]),
              itemStyle: { borderRadius: 2 },
              emphasis: { itemStyle: { borderColor: p.chartText, borderWidth: 1 } },
            },
          ],
        },
        true,
      );

      // 2. WordCloud
      const scaleColors = [
        p.emptyText,
        alphaColor(p.accent, 0.32),
        alphaColor(p.accent, 0.54),
        alphaColor(p.accent, 0.78),
        p.accentStrong,
      ];
      if (keywords.length === 0) {
        chartsRef.current.word.setOption(
          {
            graphic: [
              {
                type: "text",
                left: "center",
                top: "middle",
                style: { text: "还没有可分析的关键词", fill: p.emptyText, fontSize: 12 },
              },
            ],
            series: [],
          },
          true,
        );
      } else {
        const maxScore = Math.max(1, ...keywords.map((w) => w.score));
        chartsRef.current.word.setOption(
          {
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
                    return scaleColors[
                      Math.min(scaleColors.length - 1, Math.floor(ratio * scaleColors.length))
                    ];
                  },
                },
                data: keywords.map((w) => ({ name: w.word, value: w.score })),
              },
            ],
          } as EChartsNamespace.EChartsOption,
          true,
        );
      }

      // 3. Top 8 Keywords
      const top8 = keywords.slice(0, 8);
      if (top8.length === 0) {
        chartsRef.current.keywords.setOption(
          {
            graphic: [
              {
                type: "text",
                left: "center",
                top: "middle",
                style: { text: "还没有可分析的关键词", fill: p.emptyText, fontSize: 12 },
              },
            ],
            series: [],
          },
          true,
        );
      } else {
        chartsRef.current.keywords.setOption(
          {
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
              axisLabel: { color: p.chartText, fontSize: 10 },
              splitLine: { lineStyle: { color: alphaColor(p.cellBorder, 0.42) } },
            },
            yAxis: {
              type: "category",
              inverse: true,
              data: top8.map((w) => w.word),
              axisLabel: { color: p.chartText, fontSize: 11 },
              axisTick: { show: false },
              axisLine: { show: false },
            },
            series: [
              {
                type: "bar",
                data: top8.map((w) => Number(w.score.toFixed(1))),
                barWidth: 10,
                label: { show: true, position: "right", color: p.chartText, fontSize: 10 },
                itemStyle: { color: alphaColor(p.accent, 0.58), borderRadius: [0, 4, 4, 0] },
              },
            ],
          },
          true,
        );
      }

      chartsRef.current.heat.resize();
      chartsRef.current.word.resize();
      chartsRef.current.keywords.resize();
    };

    void renderCharts();
    return () => {
      disposed = true;
    };
  }, [platformConversations, keywords, resolvedTheme, accent]);

  // ResizeObserver & unmount disposal
  useEffect(() => {
    const onResize = () => {
      chartsRef.current?.heat.resize();
      chartsRef.current?.word.resize();
      chartsRef.current?.keywords.resize();
    };
    const ro = new ResizeObserver(onResize);
    if (heatRef.current) ro.observe(heatRef.current);
    if (wordRef.current) ro.observe(wordRef.current);
    if (kwRef.current) ro.observe(kwRef.current);
    window.addEventListener("resize", onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", onResize);
      chartsRef.current?.heat.dispose();
      chartsRef.current?.word.dispose();
      chartsRef.current?.keywords.dispose();
      chartsRef.current = null;
    };
  }, []);

  const handleRecallSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = recallQuery.trim();
    if (!trimmed) return;
    openSearchTab(trimmed, true);
  };

  return (
    <>
      <div className="dashboard-scroll">
        <div className="dashboard-grid">
          <header className="dashboard-head">
            <div>
              <p className="eyebrow">MEMORY INSIGHTS</p>
              <h1>记忆洞察</h1>
              <p className="dashboard-subtitle">
                所有对话、热力分布与关键词均在本地离线计算，不上传云端。
              </p>
            </div>
          </header>

          <form className="dashboard-recall" onSubmit={handleRecallSubmit}>
            <Icon name="search" size={16} />
            <input
              type="search"
              autoComplete="off"
              value={recallQuery}
              onChange={(e) => setRecallQuery(e.target.value)}
              placeholder="描述你的想法，我来帮你从历史记忆中回忆…"
              aria-label="描述你的想法，我来帮你回忆"
            />
            <button className="button primary" type="submit">
              回忆
            </button>
          </form>

          <nav className="platform-pills" aria-label="按平台筛选">
            {availablePlatforms.map((platform) => (
              <button
                key={platform}
                type="button"
                className={`platform-pill${insightsPlatform === platform ? " is-active" : ""}`}
                onClick={() => setInsightsPlatform(platform)}
              >
                {PLATFORM_LABELS[platform] ?? platform}
              </button>
            ))}
          </nav>

          <nav className="platform-pills range-pills" aria-label="按周期筛选">
            {INSIGHTS_RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`range-pill${insightsRange === opt.value ? " is-active" : ""}`}
                onClick={() => setInsightsRange(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </nav>

          {conversations.length === 0 ? (
            <article className="onboarding-card">
              <p className="eyebrow">GET STARTED</p>
              <h2>欢迎使用 AI 记忆中枢</h2>
              <p>
                本地记忆库目前为空。你可以直接开始一段新对话，或导入 DeepSeek、ChatGPT、Claude 的官方导出文件（JSON / ZIP）。
              </p>
              <div className="onboarding-actions">
                <button
                  type="button"
                  className="button primary"
                  onClick={() => createDraftTab()}
                >
                  新建对话
                </button>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => document.getElementById("global-import-file-input")?.click()}
                >
                  导入历史 JSON / ZIP
                </button>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    openView("settings");
                    setSettingsGroup("model");
                  }}
                >
                  配置模型 API
                </button>
              </div>
              <span className="onboarding-foot">
                100% 本地离线存储 · SQLite / IndexedDB 无 5MB 限制
              </span>
            </article>
          ) : null}

          <div className="stats-grid">
            <article className="stat-card">
              <span className="stat-label">对话数</span>
              <strong>{stats.conversations}</strong>
              <span className="stat-foot">当前筛选范围</span>
            </article>
            <article className="stat-card">
              <span className="stat-label">消息数</span>
              <strong>{stats.messages}</strong>
              <span className="stat-foot">API + 导入</span>
            </article>
            <article className="stat-card">
              <span className="stat-label">正文字符</span>
              <strong>{formatCompactNumber(stats.characters)}</strong>
              <span className="stat-foot">不含思考内容</span>
            </article>
            <article className="stat-card">
              <span className="stat-label">活跃天</span>
              <strong>{stats.activeDays}</strong>
              <span className="stat-foot">有记录日期</span>
            </article>
          </div>

          <section className="chart-card heat-card">
            <header className="chart-head">
              <div>
                <h2>活跃度热力图</h2>
                <p>最近 365 天 · 每天的消息密度</p>
              </div>
              <span className="chart-tag">365 DAYS</span>
            </header>
            <div className="heatmap-chart" ref={heatRef} />
            <div className="heat-legend" aria-label="活跃度图例：较少到较密集">
              <span>较少</span>
              <i className="heat-cell is-empty" aria-hidden="true" />
              <i className="heat-cell is-l1" aria-hidden="true" />
              <i className="heat-cell is-l2" aria-hidden="true" />
              <i className="heat-cell is-l3" aria-hidden="true" />
              <i className="heat-cell is-l4" aria-hidden="true" />
              <span>较密集</span>
            </div>
          </section>

          <section className="chart-card word-card">
            <header className="chart-head">
              <div>
                <h2>记忆关键词</h2>
                <p>只统计你的提问，按 TF-IDF 权重排序</p>
              </div>
              <span className="chart-tag">TF-IDF</span>
            </header>
            <div className="wordcloud-chart" ref={wordRef} />
          </section>

          <section className="chart-card recent-card">
            <header className="chart-head">
              <div>
                <h2>最近记忆</h2>
                <p>点击快速回到对应对话</p>
              </div>
              <span className="chart-tag">RECENT</span>
            </header>
            <div className="recent-list">
              {recentConversations.length === 0 ? (
                <p className="source-share-empty" style={{ padding: "16px 12px" }}>
                  当前筛选范围内还没有对话
                </p>
              ) : (
                recentConversations.map((conv) => (
                  <button
                    key={conv.id}
                    type="button"
                    className="recent-item"
                    onClick={() => openConversation(conv.id)}
                  >
                    <span className="recent-title">{conversationTitle(conv)}</span>
                    <span className="recent-meta">
                      {conv.messages.length} 条消息 · {formatShortDate(conv.updatedAt)}
                    </span>
                  </button>
                ))
              )}
            </div>
          </section>

          <section className="chart-card word-card">
            <header className="chart-head">
              <div>
                <h2>关键词分布</h2>
                <p>TF-IDF 权重最高的 8 个词</p>
              </div>
              <span className="chart-tag">TOP 8</span>
            </header>
            <div className="keyword-chart" ref={kwRef} style={{ height: 240, margin: "0 4px 10px" }} />
          </section>

          <section className="chart-card recent-card">
            <header className="chart-head">
              <div>
                <h2>数据源占比</h2>
                <p>API 生成与导入历史的对话占比</p>
              </div>
              <span className="chart-tag">SOURCE</span>
            </header>
            <div className="source-share" style={{ padding: "4px 18px 18px" }}>
              {sourceTotal === 0 ? (
                <p className="source-share-empty">当前筛选范围内还没有对话</p>
              ) : (
                sourceShare.map((item) => {
                  const pct = Math.round((item.count / sourceTotal) * 100);
                  return (
                    <div key={item.label} className="source-share-row">
                      <span className="source-share-label">{item.label}</span>
                      <span className="source-share-track">
                        <span className="source-share-fill" style={{ width: `${pct}%` }} />
                      </span>
                      <span className="source-share-value">
                        {item.count} · {pct}%
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          <section className="chart-card heat-card">
            <header className="chart-head">
              <div>
                <h2>精选摘录</h2>
                <p>你在对话中星标收藏的高价值回答（共 {allBookmarks.length} 条）</p>
              </div>
              <div className="bookmarks-card-head-actions">
                {allBookmarks.length > 0 ? (
                  <>
                    <input
                      type="search"
                      className="field-input"
                      style={{ height: 30, width: 160, fontSize: 12 }}
                      placeholder="筛选摘录…"
                      value={bookmarkFilter}
                      onChange={(e) => setBookmarkFilter(e.target.value)}
                    />
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => void exportAllBookmarks()}
                    >
                      导出 Markdown
                    </button>
                  </>
                ) : null}
                <span className="chart-tag">BOOKMARKS</span>
              </div>
            </header>
            <div className="bookmarks-list" style={{ padding: "0 18px 18px" }}>
              {visibleBookmarks.length === 0 ? (
                <p className="source-share-empty">
                  {allBookmarks.length === 0
                    ? "还没有精选摘录。在任意 AI 回复操作栏点亮星标即可收藏到这里。"
                    : "没有匹配的精选摘录。"}
                </p>
              ) : (
                visibleBookmarks.map((item) => (
                  <button
                    key={`${item.conversationId}-${item.messageId}`}
                    type="button"
                    className="bookmark-item"
                    onClick={() => openConversation(item.conversationId, item.messageIndex)}
                  >
                    <div className="bookmark-item-head">
                      <strong>{item.conversationTitle}</strong>
                      <span>
                        {[item.model, formatShortDate(item.createdAt)].filter(Boolean).join(" · ")}
                      </span>
                    </div>
                    <span className="bookmark-item-snippet">{item.snippet}</span>
                  </button>
                ))
              )}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
