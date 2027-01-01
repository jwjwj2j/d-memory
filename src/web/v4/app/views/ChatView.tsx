import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { backlinkKindLabel, computeConversationBacklinks } from "../../backlinks";
import { isPinnedToBottom } from "../../stream-render";
import "../../styles/chat-polish.css";
import { latestValidSummary } from "../../summary";
import type { TabState } from "../../types";
import { Icon } from "../components/Icon";
import { conversationTitle, useAppStore } from "../store/useAppStore";
import { ChatFindBar } from "./ChatFindBar";
import { Composer } from "./Composer";
import { MessageItem } from "./MessageItem";
import {
  QUICK_PROMPTS,
  SCROLL_BOTTOM_THRESHOLD_PX,
  buildOutlineItems,
  computeActiveOutlineIndex,
  copyToClipboard,
  findInChatMatches,
  getMessageDisplayContent,
  resolveQuoteText,
} from "./view-helpers";

export interface ChatViewProps {
  tab: TabState;
}

export function ChatView({ tab }: ChatViewProps) {
  const conversations = useAppStore((s) => s.conversations);
  const shell = useAppStore((s) => s.shell);
  const streamingTabId = useAppStore((s) => s.streamingTabId);
  const streamingConversationId = useAppStore((s) => s.streamingConversationId);
  const regeneratingKeys = useAppStore((s) => s.regeneratingKeys);
  const speechActive = useAppStore((s) => s.speechActive);
  const revealRequest = useAppStore((s) => s.revealRequest);

  const updateTab = useAppStore((s) => s.updateTab);
  const openConversation = useAppStore((s) => s.openConversation);
  const clearRevealRequest = useAppStore((s) => s.clearRevealRequest);
  const setMobileSubView = useAppStore((s) => s.setMobileSubView);
  const renameConversation = useAppStore((s) => s.renameConversation);
  const softDeleteConversation = useAppStore((s) => s.softDeleteConversation);
  const exportSingleConversation = useAppStore((s) => s.exportSingleConversation);
  const toggleStarMessage = useAppStore((s) => s.toggleStarMessage);
  const deleteMessagePair = useAppStore((s) => s.deleteMessagePair);
  const deleteMessagesExact = useAppStore((s) => s.deleteMessagesExact);
  const switchMessageVariant = useAppStore((s) => s.switchMessageVariant);
  const continueGeneration = useAppStore((s) => s.continueGeneration);
  const regenerateMessage = useAppStore((s) => s.regenerateMessage);
  const regenerateWithInstruction = useAppStore((s) => s.regenerateWithInstruction);
  const editAndResendMessage = useAppStore((s) => s.editAndResendMessage);
  const setTabQuote = useAppStore((s) => s.setTabQuote);
  const speakMessage = useAppStore((s) => s.speakMessage);
  const stopSpeech = useAppStore((s) => s.stopSpeech);
  const openModal = useAppStore((s) => s.openModal);
  const showToast = useAppStore((s) => s.showToast);

  const conversation = useMemo(
    () =>
      tab.conversationId
        ? conversations.find((c) => c.id === tab.conversationId)
        : undefined,
    [conversations, tab.conversationId],
  );

  const messages = conversation?.messages ?? [];
  const isStreamingHere =
    streamingTabId === tab.id ||
    (Boolean(conversation?.id) && streamingConversationId === conversation?.id);

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickyBottomRef = useRef(true);
  const exportWrapRef = useRef<HTMLDivElement>(null);
  const prevConvIdRef = useRef<string | undefined>(conversation?.id);

  const [exportOpen, setExportOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findCursor, setFindCursor] = useState(0);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number | null>(null);
  const [activeOutlineIndex, setActiveOutlineIndex] = useState<number | null>(null);
  const [selectedIndexes, setSelectedIndexes] = useState<Set<number> | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 180,
    overscan: 6,
    getItemKey: (index) => messages[index]?.id ?? index,
  });

  const outlineItems = useMemo(() => buildOutlineItems(messages), [messages]);
  const backlinks = useMemo(
    () =>
      conversation
        ? computeConversationBacklinks(conversations, conversation.id)
        : [],
    [conversations, conversation],
  );

  const validSummary = useMemo(
    () =>
      conversation
        ? latestValidSummary(conversation.messages, conversation.summaries)
        : null,
    [conversation],
  );

  const findMatches = useMemo(
    () => (findOpen ? findInChatMatches(messages, findQuery) : []),
    [findOpen, messages, findQuery],
  );

  const safeFindCursor =
    findMatches.length > 0 ? Math.min(findCursor, findMatches.length - 1) : 0;
  const currentFindMatch = findMatches[safeFindCursor] ?? null;

  // Reset local selection / scroll pin / find state when switching conversation
  useEffect(() => {
    if (prevConvIdRef.current !== conversation?.id) {
      prevConvIdRef.current = conversation?.id;
      setSelectedIndexes(null);
      setExportOpen(false);
      setTocOpen(false);
      setEditingTitle(false);
      setFindOpen(false);
      setFindQuery("");
      setFindCursor(0);
      setShowScrollBottom(false);
      stickyBottomRef.current = true;
      if (messages.length > 0) {
        window.requestAnimationFrame(() => {
          const el = scrollRef.current;
          if (el && stickyBottomRef.current) {
            el.scrollTop = el.scrollHeight;
          }
        });
      }
    }
  }, [conversation?.id, messages.length]);

  // Auto-pin to bottom while streaming or when new messages arrive
  const lastMsgContentLen = messages[messages.length - 1]?.content.length ?? 0;
  const lastMsgThinkingLen = messages[messages.length - 1]?.thinking?.length ?? 0;
  useEffect(() => {
    if (!stickyBottomRef.current || messages.length === 0) return;
    const el = scrollRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      if (stickyBottomRef.current && scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [messages.length, lastMsgContentLen, lastMsgThinkingLen, isStreamingHere]);

  // Intercept Cmd/Ctrl+F to open in-chat find bar when ChatView is active
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        if (messages.length === 0) return;
        e.preventDefault();
        setFindOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [messages.length]);

  // Jump to active find match whenever cursor or query changes
  useEffect(() => {
    if (!findOpen || !currentFindMatch) return;
    stickyBottomRef.current = false;
    virtualizer.scrollToIndex(currentFindMatch.messageIndex, { align: "center" });
    setActiveOutlineIndex(
      computeActiveOutlineIndex(outlineItems, currentFindMatch.messageIndex),
    );
  }, [findOpen, currentFindMatch, virtualizer, outlineItems]);

  // Handle revealMessage requests (search hits, bookmarks, backlinks)
  useEffect(() => {
    if (!revealRequest || !conversation || revealRequest.conversationId !== conversation.id) {
      return;
    }
    const target = Math.max(0, Math.min(revealRequest.messageIndex, messages.length - 1));
    stickyBottomRef.current = false;
    if (messages.length > 0) {
      virtualizer.scrollToIndex(target, { align: "center" });
      setHighlightedIndex(target);
      setActiveOutlineIndex(computeActiveOutlineIndex(outlineItems, target));
    }
    clearRevealRequest();
    const timer = window.setTimeout(() => {
      setHighlightedIndex((prev) => (prev === target ? null : prev));
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [revealRequest, conversation, messages.length, virtualizer, clearRevealRequest, outlineItems]);

  // Close export dropdown on outside click
  useEffect(() => {
    if (!exportOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (exportWrapRef.current && !exportWrapRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [exportOpen]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickyBottomRef.current = isPinnedToBottom(
      el.scrollTop,
      el.scrollHeight,
      el.clientHeight,
    );
    const shouldShowBtn = distanceFromBottom > SCROLL_BOTTOM_THRESHOLD_PX;
    setShowScrollBottom((prev) => (prev === shouldShowBtn ? prev : shouldShowBtn));

    // Sync active outline node with top-most visible message in virtual list
    if (outlineItems.length > 0) {
      const items = virtualizer.getVirtualItems();
      if (items.length > 0) {
        const anchorRow =
          items.find((row) => row.end > el.scrollTop + 24) ?? items[0];
        const nextActive = computeActiveOutlineIndex(outlineItems, anchorRow.index);
        setActiveOutlineIndex((prev) => (prev === nextActive ? prev : nextActive));
      }
    }
  }, [outlineItems, virtualizer]);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    stickyBottomRef.current = true;
    setShowScrollBottom(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, []);

  const jumpToMessage = useCallback(
    (index: number) => {
      if (index < 0 || index >= messages.length) return;
      stickyBottomRef.current = false;
      virtualizer.scrollToIndex(index, { align: "start" });
      setActiveOutlineIndex(index);
      setHighlightedIndex(index);
      setTocOpen(false);
      window.setTimeout(() => {
        setHighlightedIndex((prev) => (prev === index ? null : prev));
      }, 1500);
    },
    [messages.length, virtualizer],
  );

  const handleFindNavigate = useCallback(
    (delta: -1 | 1) => {
      if (findMatches.length === 0) return;
      setFindCursor((prev) => {
        const len = findMatches.length;
        return ((prev + delta) % len + len) % len;
      });
    },
    [findMatches.length],
  );

  const handleFindClose = useCallback(() => {
    setFindOpen(false);
    setFindQuery("");
    setFindCursor(0);
  }, []);

  const handleTogglePick = useCallback((index: number) => {
    setSelectedIndexes((prev) => {
      if (!prev) return prev;
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }, []);

  const handleEnterSelect = useCallback((index: number) => {
    setSelectedIndexes(new Set([index]));
  }, []);

  const handleToggleSelectAll = () => {
    setSelectedIndexes((prev) => {
      if (!prev) return null;
      if (prev.size >= messages.length) return new Set();
      return new Set(messages.map((_, idx) => idx));
    });
  };

  const handleCopySelected = async () => {
    if (!selectedIndexes || selectedIndexes.size === 0) return;
    const sorted = [...selectedIndexes].sort((a, b) => a - b);
    const text = sorted
      .map((idx) => {
        const m = messages[idx];
        if (!m) return "";
        const prefix = m.role === "user" ? "用户：" : "助手：";
        return `${prefix}\n${getMessageDisplayContent(m)}`;
      })
      .filter(Boolean)
      .join("\n\n---\n\n");
    const ok = await copyToClipboard(text);
    showToast(ok ? `已复制 ${sorted.length} 条消息` : "复制失败", ok ? "success" : "error");
    setSelectedIndexes(null);
  };

  const handleDeleteSelected = () => {
    if (!conversation || !selectedIndexes || selectedIndexes.size === 0) return;
    const sorted = [...selectedIndexes].sort((a, b) => a - b);
    openModal({
      kind: "confirm",
      title: "删除选中消息",
      message: `确定删除已选中的 ${sorted.length} 条消息吗？`,
      confirmLabel: "删除",
      danger: true,
      onConfirm: async () => {
        await deleteMessagesExact(conversation.id, sorted);
        setSelectedIndexes(null);
      },
    });
  };

  const handleQuote = useCallback(
    (index: number) => {
      const msg = messages[index];
      if (!msg) return;
      let selectedText = "";
      if (typeof window !== "undefined" && typeof window.getSelection === "function") {
        const selection = window.getSelection();
        const candidate = selection?.toString() ?? "";
        if (selection && candidate.trim() && selection.rangeCount > 0) {
          const contentEl = scrollRef.current?.querySelector(
            `[data-message-index="${index}"] .message-content`,
          );
          if (contentEl) {
            const range = selection.getRangeAt(0);
            if (
              contentEl.contains(range.commonAncestorContainer) ||
              contentEl.contains(range.startContainer)
            ) {
              selectedText = candidate;
            }
          }
        }
      }
      const quoteText = resolveQuoteText(getMessageDisplayContent(msg), selectedText);
      if (!quoteText) return;
      setTabQuote(tab.id, {
        text: quoteText,
        messageId: msg.id,
        title: conversation ? conversationTitle(conversation) : undefined,
      });
    },
    [messages, setTabQuote, tab.id, conversation],
  );

  const handleDeleteMessage = useCallback(
    (index: number) => {
      if (!conversation) return;
      openModal({
        kind: "confirm",
        title: "删除消息",
        message: "将删除这条回答及其对应的提问，确认继续吗？",
        confirmLabel: "删除",
        danger: true,
        onConfirm: () => deleteMessagePair(conversation.id, index),
      });
    },
    [conversation, openModal, deleteMessagePair],
  );

  const handleCommitTitle = () => {
    setEditingTitle(false);
    if (!conversation) return;
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== conversation.title) {
      void renameConversation(conversation.id, trimmed);
    }
  };

  const displayTitle = conversation ? conversationTitle(conversation) : tab.title || "新对话";
  const isMobile = shell === "mobile";
  const hasOutlinePanel = outlineItems.length > 0 || backlinks.length > 0;

  const outlineContent = (
    <>
      <div className="conv-outline-head">
        <span>大纲 · {outlineItems.length}</span>
        {isMobile ? (
          <button
            type="button"
            className="icon-button"
            aria-label="关闭目录"
            onClick={() => setTocOpen(false)}
          >
            <Icon name="x" size={16} />
          </button>
        ) : null}
      </div>
      <div className="outline-list">
        {outlineItems.length === 0 ? (
          <p className="outline-empty">暂无提问节点</p>
        ) : (
          outlineItems.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              className={`outline-item${activeOutlineIndex === item.index ? " is-active" : ""}`}
              title={item.label}
              onClick={() => jumpToMessage(item.index)}
            >
              <span className="outline-num">{String(idx + 1).padStart(2, "0")}</span>
              <span className="outline-text">{item.label}</span>
            </button>
          ))
        )}
      </div>

      {backlinks.length > 0 ? (
        <div className="outline-backlinks">
          <div className="outline-backlinks-head">
            <span>关联与反链</span>
            <span>{backlinks.length}</span>
          </div>
          <div className="outline-backlink-list">
            {backlinks.map((link, idx) => (
              <button
                key={`${link.kind}-${link.conversationId}-${idx}`}
                type="button"
                className="outline-backlink-item"
                title={link.title}
                onClick={() => {
                  setTocOpen(false);
                  openConversation(link.conversationId, link.messageIndex);
                }}
              >
                <span className="outline-backlink-kind">
                  {backlinkKindLabel(link.kind)}
                  {link.kind === "referenced-by" && link.count > 1 ? ` ×${link.count}` : ""}
                </span>
                <span className="outline-backlink-title">{link.title}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );

  return (
    <>
      <header className="conversation-head">
        <div className="conversation-title-wrap">
          <div className="chat-header-title-row">
            {isMobile ? (
              <button
                type="button"
                className="icon-button"
                aria-label="返回列表"
                onClick={() => setMobileSubView("chats")}
              >
                <Icon name="chevron-left" size={18} />
              </button>
            ) : null}
            {editingTitle ? (
              <input
                className="field-input"
                type="text"
                value={titleDraft}
                autoFocus
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={handleCommitTitle}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCommitTitle();
                  if (e.key === "Escape") setEditingTitle(false);
                }}
              />
            ) : (
              <h1
                title={displayTitle}
                onDoubleClick={() => {
                  if (!conversation) return;
                  setTitleDraft(displayTitle);
                  setEditingTitle(true);
                }}
              >
                {displayTitle}
              </h1>
            )}
          </div>
          {conversation ? (
            <p className="conversation-meta">
              {[
                conversation.model || "默认模型",
                `${messages.length} 条消息`,
                conversation.source === "import" ? "导入历史" : "API 对话",
              ].join(" · ")}
            </p>
          ) : (
            <p className="conversation-meta">新对话 · 本地离线保存</p>
          )}
        </div>

        <div className="conversation-head-actions">
          {conversation ? (
            <>
              <span
                className={`context-badge${validSummary ? " is-summary" : ""}`}
                title={
                  validSummary
                    ? `滚动摘要已覆盖前 ${validSummary.summary.coveredCount ?? validSummary.anchorIndex + 1} 条消息`
                    : "发送全部上下文"
                }
              >
                {validSummary
                  ? `摘要 ${validSummary.summary.coveredCount ?? validSummary.anchorIndex + 1} 条`
                  : conversation.inheritMode === "recent10"
                    ? "近 10 轮"
                    : "完整上下文"}
              </span>

              {messages.length > 0 ? (
                <button
                  type="button"
                  className="icon-button"
                  title="在当前对话中查找 (Cmd/Ctrl+F)"
                  aria-label="在对话中查找"
                  aria-pressed={findOpen}
                  onClick={() => {
                    if (findOpen) handleFindClose();
                    else setFindOpen(true);
                  }}
                >
                  <Icon name="search" size={16} />
                </button>
              ) : null}

              <button
                type="button"
                className="icon-button"
                title="本对话参数与系统提示"
                aria-label="本对话参数"
                onClick={() =>
                  openModal({
                    kind: "conversation-params",
                    conversationId: conversation.id,
                  })
                }
              >
                <Icon name="filter" size={16} />
              </button>

              {hasOutlinePanel ? (
                <button
                  type="button"
                  className="icon-button"
                  title="大纲与双向反链"
                  aria-label="大纲与反链"
                  onClick={() => setTocOpen((v) => !v)}
                >
                  <Icon name="list" size={16} />
                </button>
              ) : null}

              <div className="export-dropdown chat-export-dropdown" ref={exportWrapRef}>
                <button
                  type="button"
                  className="icon-button"
                  title="导出或管理对话"
                  aria-label="更多操作"
                  aria-expanded={exportOpen}
                  onClick={() => setExportOpen((v) => !v)}
                >
                  <Icon name="more-vertical" size={16} />
                </button>

                {exportOpen ? (
                  <div className="export-menu chat-export-menu" role="menu">
                    <button
                      type="button"
                      className="attach-menu-item"
                      role="menuitem"
                      onClick={() => {
                        setExportOpen(false);
                        void exportSingleConversation(conversation.id, "markdown");
                      }}
                    >
                      导出 Markdown
                    </button>
                    <button
                      type="button"
                      className="attach-menu-item"
                      role="menuitem"
                      onClick={() => {
                        setExportOpen(false);
                        void exportSingleConversation(conversation.id, "json");
                      }}
                    >
                      导出 JSON
                    </button>
                    <button
                      type="button"
                      className="attach-menu-item"
                      role="menuitem"
                      onClick={() => {
                        setExportOpen(false);
                        void exportSingleConversation(conversation.id, "word");
                      }}
                    >
                      导出 Word
                    </button>
                    <button
                      type="button"
                      className="attach-menu-item"
                      role="menuitem"
                      onClick={() => {
                        setExportOpen(false);
                        setTitleDraft(displayTitle);
                        setEditingTitle(true);
                      }}
                    >
                      重命名对话
                    </button>
                    <button
                      type="button"
                      className="attach-menu-item is-danger"
                      role="menuitem"
                      onClick={() => {
                        setExportOpen(false);
                        openModal({
                          kind: "confirm",
                          title: "移入回收站",
                          message: `确定将《${displayTitle}》移入回收站吗？（保留 3 天，可随时恢复）`,
                          confirmLabel: "移入回收站",
                          danger: true,
                          onConfirm: () => softDeleteConversation(conversation.id),
                        });
                      }}
                    >
                      删除对话
                    </button>
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </header>

      <div className="conversation-body chat-body">
        <div className="conversation-main chat-main">
          {findOpen ? (
            <ChatFindBar
              query={findQuery}
              currentIndex={safeFindCursor}
              totalMatches={findMatches.length}
              onQueryChange={(next) => {
                setFindQuery(next);
                setFindCursor(0);
              }}
              onNavigate={handleFindNavigate}
              onClose={handleFindClose}
            />
          ) : null}

          <div
            ref={scrollRef}
            className="conv-scroll"
            onScroll={handleScroll}
          >
            {messages.length === 0 ? (
              <div className="messages">
                <div className="conversation-empty relative mx-auto flex w-full max-w-[620px] flex-col items-center pt-[12vh] text-center text-muted-foreground">
                  <div className="spotlight-glow" aria-hidden="true" />
                  <span className="empty-orbit empty-orbit-icon relative z-[1]" aria-hidden="true">
                    <Icon name="sparkles" size={28} />
                  </span>
                  <h2 className="relative z-[1] mb-2 mt-0 text-[19px] font-semibold text-foreground">
                    把一个问题留给记忆
                  </h2>
                  <p className="relative z-[1] mx-auto max-w-[440px] text-xs leading-[1.7] text-muted-foreground">
                    回答会与当前对话的历史上下文一起发给模型；结束后自动写入本地记忆库。
                  </p>
                  <div className="quick-prompts" role="group" aria-label="快捷开场提示">
                    {QUICK_PROMPTS.map((chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        className="quick-prompt-chip"
                        onClick={() => updateTab(tab.id, { inputDraft: chip.prompt })}
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div
                className={`messages chat-virtual-canvas${selectedIndexes ? " is-selecting" : ""}`}
                style={{
                  height: `${virtualizer.getTotalSize()}px`,
                }}
              >
                {virtualizer.getVirtualItems().map((virtualRow) => {
                  const msg = messages[virtualRow.index];
                  if (!msg) return null;
                  const idx = virtualRow.index;
                  const msgStreaming =
                    isStreamingHere &&
                    idx === messages.length - 1 &&
                    msg.role === "assistant" &&
                    msg.streamState === "streaming";
                  const msgRegenerating = regeneratingKeys.includes(`${tab.id}:${idx}`);
                  const msgSpeaking =
                    speechActive?.tabId === tab.id && speechActive.index === idx;
                  const activeFindOccurrence =
                    currentFindMatch && currentFindMatch.messageIndex === idx
                      ? currentFindMatch.occurrenceInMessage
                      : null;
                  return (
                    <div
                      key={virtualRow.key}
                      data-index={idx}
                      ref={virtualizer.measureElement}
                      className="chat-virtual-row"
                      style={{
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                    >
                      <MessageItem
                        message={msg}
                        index={idx}
                        conversationSource={conversation?.source}
                        conversationModel={conversation?.model}
                        isStreaming={msgStreaming}
                        isRegenerating={msgRegenerating}
                        isSpeaking={msgSpeaking}
                        isHighlighted={highlightedIndex === idx}
                        selectingMode={Boolean(selectedIndexes)}
                        isPicked={selectedIndexes?.has(idx) ?? false}
                        findQuery={findOpen ? findQuery : ""}
                        activeFindOccurrence={activeFindOccurrence}
                        onTogglePick={handleTogglePick}
                        onEnterSelect={handleEnterSelect}
                        onToggleStar={(i) => {
                          if (conversation) void toggleStarMessage(conversation.id, i);
                        }}
                        onSpeak={(i) => {
                          if (conversation) void speakMessage(tab.id, conversation.id, i);
                        }}
                        onStopSpeech={stopSpeech}
                        onQuote={handleQuote}
                        onRegenerate={(i) => void regenerateMessage(tab.id, i)}
                        onRegenerateWithInstruction={(i, instruction) =>
                          void regenerateWithInstruction(tab.id, i, instruction)
                        }
                        onEditAndResend={(i, nextText) =>
                          void editAndResendMessage(tab.id, i, nextText)
                        }
                        onContinue={(i) => void continueGeneration(tab.id, i)}
                        onFork={(i) => {
                          if (conversation) {
                            openModal({ kind: "fork", conversationId: conversation.id, messageIndex: i });
                          }
                        }}
                        onDelete={handleDeleteMessage}
                        onSwitchVariant={(i, delta) => {
                          if (conversation) void switchMessageVariant(conversation.id, i, delta);
                        }}
                        onOpenMemoryRef={(convId, msgIdx) => openConversation(convId, msgIdx)}
                        onOpenLightbox={(src, name) =>
                          openModal({ kind: "image-lightbox", src, name })
                        }
                        onCopied={() => showToast("已复制到剪贴板", "success")}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {messages.length > 0 ? (
            <button
              type="button"
              className={`chat-scroll-bottom-btn${showScrollBottom ? " is-visible" : ""}${
                isStreamingHere ? " is-streaming" : ""
              }`}
              title={isStreamingHere ? "正在生成 · 回到底部" : "回到底部"}
              aria-label="回到底部"
              tabIndex={showScrollBottom ? 0 : -1}
              onClick={scrollToBottom}
            >
              {isStreamingHere ? (
                <span className="chat-scroll-bottom-dot" aria-hidden="true" />
              ) : null}
              <Icon name="arrow-down" size={16} />
            </button>
          ) : null}

          {selectedIndexes ? (
            <div className="message-selection-bar">
              <span className="message-selection-count">已选 {selectedIndexes.size} 条</span>
              <button type="button" className="button ghost" onClick={handleToggleSelectAll}>
                {messages.length > 0 && selectedIndexes.size >= messages.length ? "取消全选" : "全选"}
              </button>
              <button
                type="button"
                className="button ghost"
                disabled={selectedIndexes.size === 0}
                onClick={() => void handleCopySelected()}
              >
                复制
              </button>
              <button
                type="button"
                className="button danger-ghost"
                disabled={selectedIndexes.size === 0}
                onClick={handleDeleteSelected}
              >
                删除
              </button>
              <button
                type="button"
                className="button ghost"
                onClick={() => setSelectedIndexes(null)}
              >
                退出
              </button>
            </div>
          ) : null}

          <Composer
            tab={tab}
            onSent={() => {
              stickyBottomRef.current = true;
              setShowScrollBottom(false);
            }}
          />
        </div>

        {!isMobile && hasOutlinePanel ? (
          <aside className="conv-outline" aria-label="对话大纲与关联反链">
            {outlineContent}
          </aside>
        ) : null}

        {isMobile && tocOpen ? (
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="对话目录与反链"
            onClick={(e) => {
              if (e.target === e.currentTarget) setTocOpen(false);
            }}
          >
            <div className="modal-card chat-mobile-toc-card">
              {outlineContent}
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}
