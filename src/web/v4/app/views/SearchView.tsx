import React, { useEffect, useMemo, useRef, useState } from "react";
import { hardenCodeBlocks, hardenLinks } from "../../../markdown";
import { isDeepSeekEndpoint } from "../../api";
import { sourceDateLabel, sourceLabel } from "../../components/source-card";
import { searchConversationsFullText } from "../../data";
import { safeExternalUrl } from "../../external";
import { retrieveMemory } from "../../memory";
import {
  categoryOptions,
  filterConversations,
  highlightSnippet,
  modelOptions,
  searchFilterCount,
  type SearchSource,
  type SearchTimeRange,
} from "../../search-filters";
import { conversationRevision } from "../../search-summary";
import type { MemoryReference, TabState } from "../../types";
import { Icon } from "../components/Icon";
import { mergeSearchHits } from "../store/slices/polish-helpers";
import { useAppStore } from "../store/useAppStore";

export interface SearchViewProps {
  tab: TabState;
}

export function SearchView({ tab }: SearchViewProps) {
  const conversations = useAppStore((s) => s.conversations);
  const settings = useAppStore((s) => s.settings);
  const searchFilters = useAppStore((s) => s.searchFilters);

  const updateTab = useAppStore((s) => s.updateTab);
  const openConversation = useAppStore((s) => s.openConversation);
  const setSearchFilters = useAppStore((s) => s.setSearchFilters);
  const resetSearchFilters = useAppStore((s) => s.resetSearchFilters);
  const runSearchSummary = useAppStore((s) => s.runSearchSummary);
  const runSearchWeb = useAppStore((s) => s.runSearchWeb);

  const [inputQuery, setInputQuery] = useState(tab.searchQuery ?? "");
  const [summarizing, setSummarizing] = useState(false);
  const [webLoading, setWebLoading] = useState(false);
  const [ftsHits, setFtsHits] = useState<MemoryReference[]>([]);
  const summaryBodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setInputQuery(tab.searchQuery ?? "");
  }, [tab.searchQuery]);

  const activeQuery = (tab.searchQuery ?? "").trim();

  const models = useMemo(() => modelOptions(conversations), [conversations]);
  const categories = useMemo(() => categoryOptions(conversations), [conversations]);
  const activeFilterCount = searchFilterCount(searchFilters);

  const filteredConversations = useMemo(
    () => filterConversations(conversations, searchFilters),
    [conversations, searchFilters],
  );
  const filteredIds = useMemo(
    () => new Set(filteredConversations.map((c) => c.id)),
    [filteredConversations],
  );

  // Local TF-IDF retrieval
  const tfidfHits = useMemo(() => {
    if (!activeQuery) return [];
    return retrieveMemory(activeQuery, filteredConversations, undefined, 24);
  }, [activeQuery, filteredConversations]);

  // Supplemental SQLite FTS5 / repository full-text search
  useEffect(() => {
    let cancelled = false;
    if (!activeQuery) {
      setFtsHits([]);
      return;
    }
    void searchConversationsFullText(activeQuery, 24)
      .then((rows) => {
        if (cancelled) return;
        const mapped: MemoryReference[] = rows
          .filter((row) => filteredIds.has(row.conversationId))
          .map((row) => ({
            conversationId: row.conversationId,
            title: row.title,
            snippet: row.snippet,
            cardSnippet: row.snippet,
            score: row.score,
            messageIndex: row.messageIndex,
          }));
        setFtsHits(mapped);
      })
      .catch(() => {
        if (!cancelled) setFtsHits([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeQuery, filteredIds]);

  // Merge TF-IDF + FTS hits without duplicates
  const localHits = useMemo(
    () => mergeSearchHits(tfidfHits, ftsHits),
    [tfidfHits, ftsHits],
  );

  const currentRev = useMemo(() => conversationRevision(conversations), [conversations]);
  const summaryStale = Boolean(
    tab.searchCachedHtml &&
      (tab.searchSummaryDirty ||
        tab.searchCachedRevision !== currentRev ||
        tab.searchCachedQuery !== activeQuery),
  );

  const activeProvider = useMemo(() => {
    const enabled = settings.providers.filter((p) => p.enabled);
    return (
      enabled.find((p) => p.id === settings.activeProviderId) ??
      enabled[0] ??
      null
    );
  }, [settings.providers, settings.activeProviderId]);

  const canWebSearch = Boolean(
    activeProvider &&
      isDeepSeekEndpoint(activeProvider.baseUrl) &&
      settings.capabilities.webSearch,
  );

  useEffect(() => {
    const el = summaryBodyRef.current;
    if (!el) return;
    hardenLinks(el);
    hardenCodeBlocks(el);
  }, [tab.searchCachedHtml]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputQuery.trim();
    updateTab(tab.id, {
      searchQuery: trimmed,
      title: trimmed ? `搜索：${trimmed.slice(0, 14)}` : "检索",
    });
  };

  const handleRunSummary = async () => {
    const q = (inputQuery || activeQuery).trim();
    if (!q || summarizing) return;
    updateTab(tab.id, {
      searchQuery: q,
      title: `搜索：${q.slice(0, 14)}`,
    });
    setSummarizing(true);
    try {
      await runSearchSummary(tab.id, q);
    } finally {
      setSummarizing(false);
    }
  };

  const handleRunWeb = async () => {
    const q = (inputQuery || activeQuery).trim();
    if (!q || webLoading) return;
    updateTab(tab.id, {
      searchQuery: q,
      title: `搜索：${q.slice(0, 14)}`,
    });
    setWebLoading(true);
    try {
      await runSearchWeb(tab.id, q);
    } finally {
      setWebLoading(false);
    }
  };

  const webHits = tab.searchWebQuery === activeQuery ? (tab.searchWebHits ?? []) : [];

  return (
    <>
      <header className="search-panel-head" style={{ padding: "18px 28px" }}>
        <form
          className="dashboard-recall"
          style={{ maxWidth: 880, margin: "0 auto", height: 48 }}
          onSubmit={handleSubmit}
        >
          <Icon name="search" size={16} />
          <input
            type="search"
            autoComplete="off"
            value={inputQuery}
            onChange={(e) => setInputQuery(e.target.value)}
            placeholder="输入关键词检索本地历史记忆（TF-IDF + 全文索引）…"
            aria-label="搜索本地记忆"
          />
          <button type="submit" className="button primary">
            检索
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={!inputQuery.trim() || summarizing}
            onClick={() => void handleRunSummary()}
          >
            {summarizing ? "摘要中…" : "AI 摘要"}
          </button>
          {canWebSearch ? (
            <button
              type="button"
              className="button secondary"
              disabled={!inputQuery.trim() || webLoading}
              onClick={() => void handleRunWeb()}
            >
              {webLoading ? "联网中…" : "联网补充"}
            </button>
          ) : null}
        </form>
      </header>

      <div
        className="search-panel-body"
        style={{
          flex: "1 1 auto",
          minHeight: 0,
          overflowY: "auto",
          padding: "20px 28px 48px",
        }}
      >
        <div className="search-result-block" style={{ maxWidth: 880, margin: "0 auto" }}>
          <div className="search-filter-bar" role="region" aria-label="检索筛选条件">
            <label className="search-filter">
              <span>时间范围</span>
              <select
                value={searchFilters.time}
                onChange={(e) =>
                  setSearchFilters({ time: e.target.value as SearchTimeRange })
                }
              >
                <option value="all">全部时间</option>
                <option value="7d">近 7 天</option>
                <option value="30d">近 30 天</option>
                <option value="90d">近 90 天</option>
              </select>
            </label>

            <label className="search-filter">
              <span>模型</span>
              <select
                value={searchFilters.model}
                onChange={(e) => setSearchFilters({ model: e.target.value })}
              >
                <option value="all">全部模型</option>
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>

            <label className="search-filter">
              <span>来源</span>
              <select
                value={searchFilters.source}
                onChange={(e) =>
                  setSearchFilters({ source: e.target.value as SearchSource })
                }
              >
                <option value="all">全部来源</option>
                <option value="api">API 对话</option>
                <option value="import">导入历史</option>
              </select>
            </label>

            <label className="search-filter">
              <span>分类</span>
              <select
                value={searchFilters.category}
                onChange={(e) => setSearchFilters({ category: e.target.value })}
              >
                <option value="all">全部分类</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              className="search-filter-reset"
              disabled={activeFilterCount === 0}
              onClick={resetSearchFilters}
            >
              重置筛选{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
            </button>
          </div>

          {tab.searchCachedHtml ? (
            <section className="search-summary" style={{ padding: "16px 18px", marginBottom: 18 }}>
              <header
                className="settings-row"
                style={{ justifyContent: "space-between", marginBottom: 10 }}
              >
                <strong>AI 记忆摘要</strong>
                <div className="settings-row search-summary-stale">
                  {summaryStale ? (
                    <span className="field-hint">
                      记忆库或筛选条件已变更，摘要可能不是最新
                    </span>
                  ) : null}
                  <button
                    type="button"
                    className="button secondary"
                    disabled={summarizing || !activeQuery}
                    onClick={() => void handleRunSummary()}
                  >
                    {summarizing ? "正在重新摘要…" : "重新摘要"}
                  </button>
                </div>
              </header>
              <div
                ref={summaryBodyRef}
                className="message-content"
                dangerouslySetInnerHTML={{ __html: tab.searchCachedHtml }}
              />
            </section>
          ) : null}

          {!activeQuery ? (
            <div className="search-empty-block" style={{ padding: "36px 20px", textAlign: "center" }}>
              <p style={{ margin: "0 0 6px", fontWeight: 600 }}>本地意图与全文检索</p>
              <p className="field-hint" style={{ margin: 0 }}>
                支持按时间、模型、来源与分类过滤；点击「AI 摘要」可基于命中的本地记忆生成结论。
              </p>
            </div>
          ) : (
            <>
              <div
                className="settings-row"
                style={{ justifyContent: "space-between", marginBottom: 12 }}
              >
                <span className="field-hint">
                  本地命中 {localHits.length} 条记录（筛选后对话池 {filteredConversations.length} 段）
                </span>
                {!tab.searchCachedHtml && localHits.length > 0 ? (
                  <button
                    type="button"
                    className="button secondary"
                    disabled={summarizing}
                    onClick={() => void handleRunSummary()}
                  >
                    {summarizing ? "正在生成摘要…" : "用 AI 归纳这批结果"}
                  </button>
                ) : null}
              </div>

              {localHits.length === 0 ? (
                <div className="search-empty-block" style={{ padding: "28px 20px", textAlign: "center" }}>
                  <p style={{ margin: "0 0 6px" }}>未找到与“{activeQuery}”匹配的本地记忆</p>
                  <p className="field-hint" style={{ margin: 0 }}>
                    试试更短的关键词，或点击「重置筛选」放宽条件。
                  </p>
                </div>
              ) : (
                <div style={{ display: "grid", gap: 10 }}>
                  {localHits.map((ref, idx) => (
                    <button
                      key={`${ref.conversationId}-${ref.messageIndex ?? idx}`}
                      type="button"
                      className="search-hit"
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "flex-start",
                        gap: 12,
                        padding: "14px 16px",
                        textAlign: "left",
                      }}
                      onClick={() => openConversation(ref.conversationId, ref.messageIndex)}
                    >
                      <span className="search-hit-index">[{idx + 1}]</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, marginBottom: 4 }}>{ref.title}</div>
                        <div
                          className="search-hit-snippet"
                          style={{ fontSize: 13, lineHeight: 1.6 }}
                          dangerouslySetInnerHTML={{
                            __html: highlightSnippet(ref.cardSnippet || ref.snippet, activeQuery),
                          }}
                        />
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {webHits.length > 0 ? (
                <div style={{ marginTop: 22 }}>
                  <h3 style={{ margin: "0 0 10px", fontSize: 14 }}>
                    DeepSeek 联网补充（{webHits.length} 条）
                  </h3>
                  <div style={{ display: "grid", gap: 10 }}>
                    {webHits.map((hit, idx) => {
                      const safe = safeExternalUrl(hit.url);
                      const meta = [sourceLabel(hit), sourceDateLabel(hit.publishedAt)]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <a
                          key={`${hit.url}-${idx}`}
                          className="search-hit is-web"
                          href={safe ?? "#"}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            display: "flex",
                            alignItems: "flex-start",
                            gap: 12,
                            padding: "14px 16px",
                            textDecoration: "none",
                            color: "inherit",
                          }}
                          onClick={(e) => {
                            if (!safe) e.preventDefault();
                          }}
                        >
                          <span className="search-hit-index is-web">WEB</span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 600, marginBottom: 3 }}>{hit.title}</div>
                            {meta ? (
                              <div className="field-hint" style={{ marginBottom: 4 }}>
                                {meta}
                              </div>
                            ) : null}
                            <div className="search-hit-snippet" style={{ fontSize: 13, lineHeight: 1.55 }}>
                              {hit.snippet || hit.summary}
                            </div>
                          </div>
                        </a>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </>
  );
}
