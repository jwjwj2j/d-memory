import React, { useEffect, useMemo, useRef, useState } from "react";
import { collectBookmarkedMessages } from "../../bookmarks";
import {
  PALETTE_GROUP_LABELS,
  buildPaletteItems,
  filterPaletteItems,
  type CommandPaletteItem,
  type PaletteItemGroup,
} from "../../command-palette";
import { Icon } from "../components/Icon";
import { useAppStore } from "../store/useAppStore";

export function CommandPalette(): React.ReactElement | null {
  const open = useAppStore((s) => s.commandPaletteOpen);
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const executePaletteItem = useAppStore((s) => s.executePaletteItem);
  const conversations = useAppStore((s) => s.conversations);
  const memoryEntries = useAppStore((s) => s.settings.memoryEntries);
  const providers = useAppStore((s) => s.settings.providers);
  const activeProviderId = useAppStore((s) => s.settings.activeProviderId);

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const allItems = useMemo(() => {
    if (!open) return [];
    const bookmarks = collectBookmarkedMessages(conversations, 40);
    return buildPaletteItems({
      conversations,
      bookmarks,
      memoryEntries,
      providers,
      activeProviderId,
    });
  }, [open, conversations, memoryEntries, providers, activeProviderId]);

  const visibleItems = useMemo(
    () => filterPaletteItems(allItems, query),
    [allItems, query],
  );

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector<HTMLElement>(".cmd-palette-item.is-selected")
      ?.scrollIntoView({ block: "nearest" });
  }, [open, selectedIndex]);

  if (!open) return null;

  const grouped = new Map<
    PaletteItemGroup,
    Array<{ item: CommandPaletteItem; flatIndex: number }>
  >();
  visibleItems.forEach((item, flatIndex) => {
    const bucket = grouped.get(item.group) ?? [];
    bucket.push({ item, flatIndex });
    grouped.set(item.group, bucket);
  });

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (visibleItems.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % visibleItems.length);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (visibleItems.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + visibleItems.length) % visibleItems.length);
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const current = visibleItems[selectedIndex];
      if (current) executePaletteItem(current);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div
      id="command-palette"
      className="cmd-palette-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="全局命令面板"
      onClick={(event) => {
        if (event.target === event.currentTarget) setOpen(false);
      }}
    >
      <div className="cmd-palette-card">
        <div className="cmd-palette-head">
          <span className="cmd-palette-search-icon" aria-hidden="true">
            <Icon name="search" size={18} strokeWidth={1.8} />
          </span>
          <input
            ref={inputRef}
            id="command-palette-input"
            className="cmd-palette-input"
            type="search"
            autoComplete="off"
            spellCheck={false}
            placeholder="跳转对话、精选摘录、长期记忆或执行操作…"
            aria-label="搜索命令或对话"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          <kbd className="cmd-palette-kbd">ESC</kbd>
        </div>

        <div
          ref={listRef}
          id="command-palette-list"
          className="cmd-palette-list"
          role="listbox"
        >
          {visibleItems.length === 0 ? (
            <div className="cmd-palette-empty">没有找到匹配的对话、摘录或操作</div>
          ) : (
            Array.from(grouped.entries()).map(([group, entries]) => (
              <React.Fragment key={group}>
                <div className="cmd-palette-group-label">
                  {PALETTE_GROUP_LABELS[group]}
                </div>
                {entries.map(({ item, flatIndex }) => {
                  const selected = flatIndex === selectedIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={`cmd-palette-item${selected ? " is-selected" : ""}`}
                      onMouseEnter={() => setSelectedIndex(flatIndex)}
                      onClick={() => executePaletteItem(item)}
                    >
                      <span className="cmd-palette-item-badge">{item.badge}</span>
                      <span className="cmd-palette-item-body">
                        <span className="cmd-palette-item-title">{item.title}</span>
                        {item.subtitle && (
                          <span className="cmd-palette-item-sub">{item.subtitle}</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </React.Fragment>
            ))
          )}
        </div>

        <div className="cmd-palette-foot">
          <span>
            <Icon name="arrow-up" size={12} strokeWidth={2} />
            <Icon name="arrow-down" size={12} strokeWidth={2} />
            选择
          </span>
          <span>
            <Icon name="corner-down-left" size={12} strokeWidth={2} />
            打开
          </span>
          <span>ESC 关闭</span>
        </div>
      </div>
    </div>
  );
}
