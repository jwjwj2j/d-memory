import React, { useEffect, useRef } from "react";
import { Icon } from "../components/Icon";

export interface ChatFindBarProps {
  query: string;
  currentIndex: number;
  totalMatches: number;
  onQueryChange: (next: string) => void;
  onNavigate: (delta: -1 | 1) => void;
  onClose: () => void;
}

/**
 * 会话内 Liquid Glass 查找栏（Cmd/Ctrl+F）。
 * 支持大小写不敏感检索、N/M 计数、Enter / Shift+Enter / ↑ / ↓ 跳转、Esc 关闭。
 */
export function ChatFindBar({
  query,
  currentIndex,
  totalMatches,
  onQueryChange,
  onNavigate,
  onClose,
}: ChatFindBarProps): React.ReactElement {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const hasQuery = query.trim().length > 0;
  const countText = !hasQuery
    ? "0 / 0"
    : totalMatches > 0
      ? `${currentIndex + 1} / ${totalMatches}`
      : "无匹配";

  return (
    <div
      className="chat-find-bar"
      role="search"
      aria-label="在当前对话中查找"
    >
      <span className="chat-find-icon" aria-hidden="true">
        <Icon name="search" size={14} />
      </span>
      <input
        ref={inputRef}
        type="text"
        className="chat-find-input"
        placeholder="在当前对话中查找…"
        aria-label="查找关键词"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (totalMatches > 0) onNavigate(e.shiftKey ? -1 : 1);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            if (totalMatches > 0) onNavigate(1);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            if (totalMatches > 0) onNavigate(-1);
          }
        }}
      />
      <span
        className={`chat-find-count${hasQuery && totalMatches === 0 ? " is-empty" : ""}`}
        aria-live="polite"
      >
        {countText}
      </span>
      <span className="chat-find-divider" aria-hidden="true" />
      <button
        type="button"
        className="chat-find-btn"
        title="上一个匹配 (Shift+Enter / ↑)"
        aria-label="上一个匹配"
        disabled={totalMatches === 0}
        onClick={() => onNavigate(-1)}
      >
        <Icon name="arrow-up" size={14} />
      </button>
      <button
        type="button"
        className="chat-find-btn"
        title="下一个匹配 (Enter / ↓)"
        aria-label="下一个匹配"
        disabled={totalMatches === 0}
        onClick={() => onNavigate(1)}
      >
        <Icon name="arrow-down" size={14} />
      </button>
      <button
        type="button"
        className="chat-find-btn"
        title="关闭查找 (Esc)"
        aria-label="关闭查找"
        onClick={onClose}
      >
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}
