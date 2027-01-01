import React, { useMemo, useRef, useState } from "react";
import type { ExportFormatChoice } from "../../export";
import type { UniversalConversation } from "../../types";
import "../../styles/polish.css";
import { ContextMenu, type ContextMenuItem } from "../components/ContextMenu";
import { Icon } from "../components/Icon";
import { Modal } from "../components/Modal";
import {
  conversationTitle,
  formatShortDate,
  selectConversationStatus,
  useAppStore,
} from "../store/useAppStore";

const PAGE_SIZE = 50;

function monthKey(timestamp: number): string {
  const date = new Date(timestamp || Date.now());
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(key: string): string {
  const [year, month] = key.split("-");
  return `${year} 年 ${Number(month)} 月`;
}

function matchesQuery(conversation: UniversalConversation, query: string): boolean {
  if (!query) return true;
  if (conversation.title.toLowerCase().includes(query)) return true;
  return conversation.messages.some((m) => m.content.toLowerCase().includes(query));
}

export function Sidebar(): React.ReactElement {
  const shell = useAppStore((s) => s.shell);
  const conversations = useAppStore((s) => s.conversations);
  const activeTab = useAppStore((s) => s.getActiveTab());
  const activeProvider = useAppStore((s) => s.getActiveProvider());
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const drawerOpen = useAppStore((s) => s.drawerOpen);
  const sidebarSearch = useAppStore((s) => s.sidebarSearch);
  const selectionMode = useAppStore((s) => s.selectionMode);
  const selectedConversationIds = useAppStore((s) => s.selectedConversationIds);
  const expandedBranchParents = useAppStore((s) => s.expandedBranchParents);
  const streamingConversationId = useAppStore((s) => s.streamingConversationId);
  const errorConversationIds = useAppStore((s) => s.errorConversationIds);

  const toggleSidebarCollapsed = useAppStore((s) => s.toggleSidebarCollapsed);
  const setDrawerOpen = useAppStore((s) => s.setDrawerOpen);
  const setSidebarSearch = useAppStore((s) => s.setSidebarSearch);
  const setSelectionMode = useAppStore((s) => s.setSelectionMode);
  const toggleSelectConversation = useAppStore((s) => s.toggleSelectConversation);
  const selectAllVisibleConversations = useAppStore((s) => s.selectAllVisibleConversations);
  const toggleBranchExpanded = useAppStore((s) => s.toggleBranchExpanded);
  const openView = useAppStore((s) => s.openView);
  const openConversation = useAppStore((s) => s.openConversation);
  const createDraftTab = useAppStore((s) => s.createDraftTab);
  const openSearchTab = useAppStore((s) => s.openSearchTab);
  const toggleCommandPalette = useAppStore((s) => s.toggleCommandPalette);
  const togglePinConversation = useAppStore((s) => s.togglePinConversation);
  const renameConversation = useAppStore((s) => s.renameConversation);
  const exportSingleConversation = useAppStore((s) => s.exportSingleConversation);
  const softDeleteConversation = useAppStore((s) => s.softDeleteConversation);
  const batchSoftDeleteSelected = useAppStore((s) => s.batchSoftDeleteSelected);
  const exportSelectedConversations = useAppStore((s) => s.exportSelectedConversations);
  const runMobileScanSync = useAppStore((s) => s.runMobileScanSync);

  const [renderLimit, setRenderLimit] = useState(PAGE_SIZE);
  const [exportFormat, setExportFormat] = useState<ExportFormatChoice>("all");
  const [contextMenu, setContextMenu] = useState<{
    conversation: UniversalConversation;
    x: number;
    y: number;
  } | null>(null);
  const [renameTarget, setRenameTarget] = useState<UniversalConversation | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const historyRef = useRef<HTMLElement | null>(null);

  const statusSnapshot = useMemo(
    () => ({ streamingConversationId, errorConversationIds }),
    [streamingConversationId, errorConversationIds],
  );

  const normalizedQuery = sidebarSearch.trim().toLowerCase();

  const { filtered, childMap, pinned, regular, monthGroups } = useMemo(() => {
    const sorted = [...conversations].sort(
      (a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt),
    );
    const matched = sorted.filter((c) => matchesQuery(c, normalizedQuery));
    const cMap = new Map<string, UniversalConversation[]>();
    for (const c of matched) {
      if (c.parentSessionId) {
        const bucket = cMap.get(c.parentSessionId) ?? [];
        bucket.push(c);
        cMap.set(c.parentSessionId, bucket);
      }
    }
    const topLevel = matched.filter((c) => !c.parentSessionId);
    const pinList = topLevel.filter((c) => c.pinned);
    const regList = topLevel.filter((c) => !c.pinned);
    const shown = regList.slice(0, renderLimit);
    const groups = new Map<string, UniversalConversation[]>();
    for (const c of shown) {
      const k = monthKey(c.updatedAt || c.createdAt);
      const bucket = groups.get(k) ?? [];
      bucket.push(c);
      groups.set(k, bucket);
    }
    const sortedGroups = [...groups.entries()].sort(([a], [b]) => b.localeCompare(a));
    return {
      filtered: matched,
      childMap: cMap,
      pinned: pinList,
      regular: regList,
      monthGroups: sortedGroups,
    };
  }, [conversations, normalizedQuery, renderLimit]);

  const selectedSet = useMemo(
    () => new Set(selectedConversationIds),
    [selectedConversationIds],
  );
  const expandedSet = useMemo(
    () => new Set(expandedBranchParents),
    [expandedBranchParents],
  );

  const visibleIds = useMemo(() => filtered.map((c) => c.id), [filtered]);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedSet.has(id));

  const contextMenuItems = useMemo<ContextMenuItem[]>(() => {
    if (!contextMenu) return [];
    const target = contextMenu.conversation;
    return [
      {
        id: "open",
        label: "打开",
        icon: "message-circle",
        onSelect: () => openConversation(target.id),
      },
      {
        id: "rename",
        label: "重命名",
        icon: "edit-3",
        onSelect: () => {
          setRenameTarget(target);
          setRenameValue(conversationTitle(target));
        },
      },
      {
        id: "pin",
        label: target.pinned ? "取消置顶" : "置顶",
        icon: "pin",
        onSelect: () => void togglePinConversation(target.id),
      },
      {
        id: "export-md",
        label: "导出 Markdown",
        icon: "download",
        onSelect: () => void exportSingleConversation(target.id, "markdown"),
      },
      {
        id: "trash",
        label: "移入回收站",
        icon: "trash",
        danger: true,
        dividerBefore: true,
        onSelect: () => void softDeleteConversation(target.id),
      },
    ];
  }, [
    contextMenu,
    openConversation,
    togglePinConversation,
    exportSingleConversation,
    softDeleteConversation,
  ]);

  const submitRename = (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!renameTarget) return;
    const trimmed = renameValue.trim();
    if (trimmed) {
      void renameConversation(renameTarget.id, trimmed);
    }
    setRenameTarget(null);
  };

  const handleHistoryScroll = (event: React.UIEvent<HTMLElement>) => {
    const box = event.currentTarget;
    if (box.scrollHeight - box.scrollTop - box.clientHeight < 140) {
      if (renderLimit < regular.length) {
        setRenderLimit((prev) => prev + PAGE_SIZE);
      }
    }
  };

  const handleHistoryKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const container = historyRef.current;
    if (!container) return;
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select")) return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      const entries = Array.from(
        container.querySelectorAll<HTMLElement>(".history-entry[data-conversation-id]"),
      ).filter((el) => {
        const details = el.closest("details");
        return !details || details.open;
      });
      if (entries.length === 0) return;

      event.preventDefault();
      const activeEntry = target.closest<HTMLElement>(".history-entry[data-conversation-id]");
      const currentIndex = activeEntry ? entries.indexOf(activeEntry) : -1;

      let nextIndex = 0;
      if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = entries.length - 1;
      } else if (event.key === "ArrowDown") {
        nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % entries.length;
      } else {
        nextIndex =
          currentIndex === -1
            ? entries.length - 1
            : (currentIndex - 1 + entries.length) % entries.length;
      }

      const nextEntry = entries[nextIndex];
      nextEntry.focus();
      nextEntry.scrollIntoView({ block: "nearest" });
      return;
    }

    if (event.key === "Enter") {
      const activeEntry = target.closest<HTMLElement>(".history-entry[data-conversation-id]");
      if (!activeEntry || target.closest("button")) return;
      const id = activeEntry.dataset.conversationId;
      if (!id) return;
      event.preventDefault();
      if (selectionMode) {
        toggleSelectConversation(id);
      } else {
        openConversation(id);
      }
    }
  };

  const renderEntry = (conversation: UniversalConversation, depth = 0): React.ReactElement => {
    const isCurrent = activeTab.conversationId === conversation.id;
    const isSelected = selectedSet.has(conversation.id);
    const children = childMap.get(conversation.id) ?? [];
    const hasChildren = children.length > 0;
    const isExpanded = expandedSet.has(conversation.id);
    const source = conversation.source === "api" ? "API" : "IMPORT";
    const status = selectConversationStatus(statusSnapshot, conversation);
    const title = conversationTitle(conversation);

    return (
      <div
        key={conversation.id}
        tabIndex={0}
        className={[
          "history-entry",
          depth > 0 ? "is-child" : "",
          isCurrent ? "is-current" : "",
          isSelected ? "is-selected" : "",
          selectionMode ? "is-selecting" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        data-conversation-id={conversation.id}
        onClick={() => {
          if (selectionMode) {
            toggleSelectConversation(conversation.id);
            return;
          }
          openConversation(conversation.id);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setContextMenu({
            conversation,
            x: event.clientX,
            y: event.clientY,
          });
        }}
      >
        <div className="history-card">
          <div className="history-card-top">
            {selectionMode && (
              <span
                className={`history-check${isSelected ? " is-checked" : ""}`}
                aria-hidden="true"
              >
                {isSelected && <Icon name="check" size={12} strokeWidth={2.5} />}
              </span>
            )}

            {hasChildren ? (
              <button
                type="button"
                className="tree-toggle"
                aria-label={isExpanded ? "收起分支" : "展开分支"}
                aria-expanded={isExpanded}
                onClick={(event) => {
                  event.stopPropagation();
                  toggleBranchExpanded(conversation.id);
                }}
              >
                <Icon
                  name="chevron-right"
                  size={14}
                  strokeWidth={2}
                  className={isExpanded ? "is-open" : ""}
                />
              </button>
            ) : (
              <span className="tree-toggle tree-toggle-placeholder" />
            )}

            <button
              type="button"
              className="history-open"
              title={title}
              onClick={(event) => {
                event.stopPropagation();
                if (selectionMode) {
                  toggleSelectConversation(conversation.id);
                } else {
                  openConversation(conversation.id);
                }
              }}
            >
              {status.status !== "idle" && (
                <span
                  className={`session-status-dot is-${status.status}`}
                  title={status.label}
                  aria-label={status.label}
                />
              )}
              <span className="history-item-title">{title}</span>
            </button>

            {hasChildren && (
              <span className="history-branch-count">{children.length} 分支</span>
            )}

            <span className="history-actions">
              <button
                type="button"
                className="history-delete"
                aria-label="移到回收站"
                title="移到回收站"
                onClick={(event) => {
                  event.stopPropagation();
                  void softDeleteConversation(conversation.id);
                }}
              >
                <Icon name="trash" size={14} strokeWidth={1.8} />
              </button>
              <button
                type="button"
                className={`history-pin${conversation.pinned ? " is-pinned" : ""}`}
                aria-label={conversation.pinned ? "取消置顶" : "置顶对话"}
                title={conversation.pinned ? "取消置顶" : "置顶对话"}
                onClick={(event) => {
                  event.stopPropagation();
                  void togglePinConversation(conversation.id);
                }}
              >
                <Icon name="pin" size={14} strokeWidth={1.8} />
              </button>
            </span>
          </div>

          <div className="history-card-meta">
            <span className={`history-source ${source === "API" ? "is-api" : "is-import"}`}>
              {source}
            </span>
            <span className="history-meta">
              {formatShortDate(conversation.updatedAt || conversation.createdAt)} ·{" "}
              {conversation.messages.length} 条
            </span>
          </div>
        </div>

        {hasChildren && isExpanded && children.map((child) => renderEntry(child, depth + 1))}
      </div>
    );
  };

  return (
    <>
      {shell === "mobile" && drawerOpen && (
        <div
          id="drawer-backdrop"
          className="drawer-backdrop"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      <aside
        className={`sidebar flex min-h-0 min-w-0 flex-col overflow-hidden${drawerOpen ? " is-open" : ""}`}
        id="sidebar"
      >
        <header className="sidebar-top relative flex h-16 shrink-0 items-center justify-between gap-3 px-4">
          <div className="sidebar-drag" data-tauri-drag-region="" aria-hidden="true" />
          <div className="brand relative z-[1] flex min-w-0 items-center gap-2.5">
            <div className="brand-mark" aria-hidden="true">
              <Icon name="brand-nodes" size={20} strokeWidth={1.6} />
            </div>
            <span className="brand-label">AI 记忆中枢</span>
          </div>

          <button
            id="sidebar-toggle"
            className="sidebar-toggle relative z-[2]"
            type="button"
            aria-label={sidebarCollapsed ? "展开侧边栏" : "折叠侧边栏"}
            aria-expanded={!sidebarCollapsed}
            title={sidebarCollapsed ? "展开侧边栏（Ctrl/Cmd + \\）" : "折叠侧边栏（Ctrl/Cmd + \\）"}
            onClick={toggleSidebarCollapsed}
          >
            <Icon name="panel-left" size={18} strokeWidth={1.75} />
          </button>
        </header>

        <div className="sidebar-new shrink-0 px-3 pt-2 pb-1.5">
          <button
            className="new-chat"
            id="new-chat"
            type="button"
            title="新建对话（Ctrl/Cmd + N）"
            onClick={() => createDraftTab()}
          >
            <span className="new-chat-icon" aria-hidden="true">
              <Icon name="plus" size={16} strokeWidth={2} />
            </span>
            <span className="new-chat-label">新建对话</span>
          </button>
        </div>

        <div className="sidebar-rail-actions shrink-0">
          <button
            id="sidebar-search-rail"
            className="rail-button"
            type="button"
            aria-label="打开命令面板"
            title="搜索 / 命令面板（Ctrl/Cmd + K）"
            onClick={toggleCommandPalette}
          >
            <Icon name="search" size={18} strokeWidth={2} />
          </button>
        </div>

        <div className="search-wrap shrink-0 px-3 pb-1">
          <span className="search-icon" aria-hidden="true">
            <Icon name="search" size={16} strokeWidth={1.75} />
          </span>
          <input
            ref={searchInputRef}
            id="global-search"
            className="search-input"
            type="search"
            autoComplete="off"
            placeholder="搜索全部对话…"
            aria-label="搜索全部对话"
            value={sidebarSearch}
            onChange={(e) => {
              setSidebarSearch(e.target.value);
              setRenderLimit(PAGE_SIZE);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && sidebarSearch.trim()) {
                e.preventDefault();
                openSearchTab(sidebarSearch, true);
              }
            }}
          />
          <button
            id="spotlight-trigger"
            className="search-shortcut"
            type="button"
            title="打开命令面板（Ctrl/Cmd + K）"
            aria-label="打开命令面板"
            onClick={toggleCommandPalette}
          >
            <Icon name="keyboard" size={12} strokeWidth={1.75} />
            <kbd>K</kbd>
          </button>
          <button
            id="ai-search-button"
            className="search-ai"
            type="button"
            title="用 AI 搜索（Ctrl+Enter）"
            aria-label="用 AI 搜索"
            onClick={() => openSearchTab(sidebarSearch, Boolean(sidebarSearch.trim()))}
          >
            <Icon name="sparkles" size={15} strokeWidth={1.75} />
          </button>
        </div>

        <nav className="side-nav" aria-label="视图导航">
          <button
            type="button"
            className={`side-nav-item${activeTab.kind === "dashboard" ? " is-active" : ""}`}
            data-view-kind="dashboard"
            title="洞察"
            onClick={() => openView("dashboard")}
          >
            <Icon name="bar-chart" size={18} strokeWidth={1.75} />
            <span className="side-nav-label">洞察</span>
            <span className="side-nav-dot" aria-hidden="true" />
          </button>

          <button
            type="button"
            className={`side-nav-item${activeTab.kind === "conversation" ? " is-active" : ""}`}
            data-view-kind="conversation"
            title="对话"
            onClick={() => openView("conversation")}
          >
            <Icon name="message-circle" size={18} strokeWidth={1.75} />
            <span className="side-nav-label">对话</span>
            <span className="side-nav-dot" aria-hidden="true" />
          </button>

          <button
            type="button"
            className={`side-nav-item${activeTab.kind === "search" ? " is-active" : ""}`}
            data-view-kind="search"
            title="检索"
            onClick={() => openView("search")}
          >
            <Icon name="search" size={18} strokeWidth={1.75} />
            <span className="side-nav-label">检索</span>
            <span className="side-nav-dot" aria-hidden="true" />
          </button>

          <button
            type="button"
            className={`side-nav-item${activeTab.kind === "settings" ? " is-active" : ""}`}
            data-view-kind="settings"
            title="设置（Ctrl/Cmd + ,）"
            onClick={() => openView("settings")}
          >
            <Icon name="settings" size={18} strokeWidth={1.75} />
            <span className="side-nav-label">设置</span>
            <span className="side-nav-dot" aria-hidden="true" />
          </button>
        </nav>

        <nav
          ref={historyRef}
          className="history"
          id="history"
          aria-label="历史对话"
          onScroll={handleHistoryScroll}
          onKeyDown={handleHistoryKeyDown}
        >
          {filtered.length === 0 ? (
            <div className="history-empty">
              <p>{normalizedQuery ? "没有匹配的对话" : "还没有对话"}</p>
              <span>
                {normalizedQuery
                  ? "换个更短的关键词，或点上方「用 AI 搜索」"
                  : "新建对话，或导入历史 JSON"}
              </span>
            </div>
          ) : (
            <>
              <div className="history-tools-bar">
                <button
                  id="select-mode-button"
                  className={`history-tool-button${selectionMode ? " is-on" : ""}`}
                  type="button"
                  aria-pressed={selectionMode}
                  onClick={() => setSelectionMode()}
                >
                  {selectionMode ? "退出选择" : "选择模式"}
                </button>
              </div>

              {pinned.length > 0 && (
                <details className="month-group pinned-group" open>
                  <summary>
                    <span className="month-label">置顶</span>
                    <span className="month-count">{pinned.length}</span>
                  </summary>
                  <div className="month-items">
                    {pinned.map((c) => renderEntry(c))}
                  </div>
                </details>
              )}

              {shell === "mobile" ? (
                <div className="history-flat-list">
                  {regular.slice(0, renderLimit).map((c) => renderEntry(c))}
                </div>
              ) : (
                monthGroups.map(([key, items], index) => (
                  <details
                    key={key}
                    className="month-group"
                    data-month={key}
                    open={index === 0 || Boolean(normalizedQuery)}
                  >
                    <summary>
                      <span className="month-label">{monthLabel(key)}</span>
                      <span className="month-count">{items.length}</span>
                    </summary>
                    <div className="month-items">
                      {items.map((c) => renderEntry(c))}
                    </div>
                  </details>
                ))
              )}

              {regular.length > renderLimit && (
                <button
                  type="button"
                  className="history-load-more-btn"
                  onClick={() => setRenderLimit((prev) => prev + PAGE_SIZE)}
                >
                  加载更多（剩余 {regular.length - renderLimit} 条）
                </button>
              )}
            </>
          )}
        </nav>

        {selectionMode && (
          <div className="selection-bar" id="selection-bar">
            <span className="selection-count" id="selection-count">
              已选 {selectedConversationIds.length} 项
            </span>
            <div className="selection-actions">
              <button
                id="selection-select-all"
                className="button ghost"
                type="button"
                disabled={visibleIds.length === 0}
                onClick={() => selectAllVisibleConversations(visibleIds)}
              >
                {allVisibleSelected ? "取消全选" : "全选"}
              </button>
              <select
                id="selection-format"
                className="selection-format"
                aria-label="导出格式"
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as ExportFormatChoice)}
              >
                <option value="all">全部格式</option>
                <option value="json">JSON</option>
                <option value="markdown">Markdown</option>
                <option value="word">Word</option>
              </select>
              <button
                id="selection-delete"
                className="button danger-ghost"
                type="button"
                disabled={selectedConversationIds.length === 0}
                onClick={() => void batchSoftDeleteSelected()}
              >
                移入回收站
              </button>
              <button
                id="selection-export"
                className="button primary"
                type="button"
                disabled={selectedConversationIds.length === 0}
                onClick={() => void exportSelectedConversations(exportFormat)}
              >
                导出选中
              </button>
            </div>
          </div>
        )}

        {shell === "mobile" && (
          <div className="mobile-drawer-actions" id="mobile-drawer-actions">
            <p className="mobile-drawer-title">同步与导入</p>
            <button
              className="mobile-drawer-action"
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                void runMobileScanSync();
              }}
            >
              <span>
                <strong>扫码同步电脑端</strong>
                <em>导入记忆与本地授权</em>
              </span>
            </button>
            <button
              className="mobile-drawer-action"
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                document.getElementById("global-import-file-input")?.click();
              }}
            >
              <span>
                <strong>导入历史</strong>
                <em>支持 JSON / ZIP 归档</em>
              </span>
            </button>
            <button
              className="mobile-drawer-action"
              type="button"
              onClick={() => setSelectionMode()}
            >
              <span>
                <strong>管理对话</strong>
                <em>批量移入回收站或导出</em>
              </span>
            </button>
          </div>
        )}

        <footer className="sidebar-footer shrink-0 px-3 py-2">
          <div className="footer-row footer-tools">
            <button
              id="import-button"
              type="button"
              className="footer-button"
              title="导入历史 JSON / ZIP"
              aria-label="导入历史"
              onClick={() => document.getElementById("global-import-file-input")?.click()}
            >
              <span className="footer-icon" aria-hidden="true">
                <Icon name="upload" size={15} strokeWidth={1.8} />
              </span>
            </button>
            <button
              id="tab-settings"
              type="button"
              className="footer-button"
              title="设置（Ctrl/Cmd + ,）"
              aria-label="设置"
              onClick={() => openView("settings")}
            >
              <span className="footer-icon" aria-hidden="true">
                <Icon name="settings" size={15} strokeWidth={1.8} />
              </span>
            </button>
            <button
              type="button"
              className="model-badge"
              id="model-badge"
              title="点击切换模型或打开设置"
              onClick={toggleCommandPalette}
            >
              {activeProvider
                ? `${activeProvider.alias || activeProvider.model}`
                : "未配置模型"}
            </button>
          </div>
        </footer>
      </aside>

      <ContextMenu
        open={Boolean(contextMenu)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        items={contextMenuItems}
        onClose={() => setContextMenu(null)}
        ariaLabel="对话操作菜单"
      />

      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title="重命名对话"
        size="sm"
        footer={
          <>
            <button
              type="button"
              className="button ghost"
              onClick={() => setRenameTarget(null)}
            >
              取消
            </button>
            <button
              type="button"
              className="button primary"
              disabled={!renameValue.trim()}
              onClick={() => submitRename()}
            >
              保存
            </button>
          </>
        }
      >
        <form onSubmit={submitRename}>
          <input
            type="text"
            className="sidebar-rename-input"
            aria-label="新对话标题"
            placeholder="输入新的对话标题"
            value={renameValue}
            autoFocus
            onChange={(e) => setRenameValue(e.target.value)}
          />
        </form>
      </Modal>
    </>
  );
}
