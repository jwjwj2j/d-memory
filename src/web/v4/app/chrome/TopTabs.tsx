import React, { useEffect, useMemo, useState } from "react";
import { setupWindowChrome } from "../../../tauri";
import "../../styles/polish.css";
import { Icon } from "../components/Icon";
import { selectConversationStatus, useAppStore } from "../store/useAppStore";

export function TopTabs(): React.ReactElement {
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const conversations = useAppStore((s) => s.conversations);
  const streamingConversationId = useAppStore((s) => s.streamingConversationId);
  const errorConversationIds = useAppStore((s) => s.errorConversationIds);
  const activateTab = useAppStore((s) => s.activateTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const reorderTabs = useAppStore((s) => s.reorderTabs);
  const headerQuickToggle = useAppStore((s) => s.settings.appearance.wallpaper.headerQuickToggle);
  const wallpaperMode = useAppStore((s) => s.settings.appearance.wallpaper.mode);
  const toggleNativeWallpaperQuick = useAppStore((s) => s.toggleNativeWallpaperQuick);

  const [dragTabId, setDragTabId] = useState<string | null>(null);

  const statusSnapshot = useMemo(
    () => ({ streamingConversationId, errorConversationIds }),
    [streamingConversationId, errorConversationIds],
  );

  useEffect(() => {
    void setupWindowChrome();
  }, []);

  return (
    <>
      <header
        className="tabs"
        id="tabs"
        role="tablist"
        aria-label="打开的标签"
        data-tauri-drag-region=""
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const conv = tab.conversationId
            ? conversations.find((c) => c.id === tab.conversationId)
            : undefined;
          const status = selectConversationStatus(statusSnapshot, conv);
          const canClose = tabs.length > 1 && tab.kind !== "dashboard";

          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              draggable
              className={`tab${isActive ? " is-active" : ""}${dragTabId === tab.id ? " is-dragging" : ""}`}
              data-tab-id={tab.id}
              onClick={() => activateTab(tab.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  activateTab(tab.id);
                }
              }}
              onDragStart={() => setDragTabId(tab.id)}
              onDragOver={(event) => {
                event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragTabId && dragTabId !== tab.id) {
                  reorderTabs(dragTabId, tab.id);
                }
                setDragTabId(null);
              }}
              onDragEnd={() => setDragTabId(null)}
            >
              {status.status !== "idle" && (
                <span
                  className={`session-status-dot is-${status.status}`}
                  title={status.label}
                  aria-label={status.label}
                />
              )}
              <span className="tab-title" title={tab.title}>
                {tab.title}
              </span>
              {canClose && (
                <button
                  type="button"
                  className="tab-close"
                  aria-label={`关闭标签：${tab.title}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    closeTab(tab.id);
                  }}
                >
                  <Icon name="x" size={13} strokeWidth={2} />
                </button>
              )}
            </div>
          );
        })}

        {headerQuickToggle && (
          <button
            type="button"
            className={`tab-wallpaper-quick${wallpaperMode === "native" ? " is-active" : ""}`}
            title={wallpaperMode === "native" ? "切回柔和玻璃模式" : "切换原生壁纸模式"}
            aria-label="切换原生壁纸模式"
            onClick={() => void toggleNativeWallpaperQuick()}
          >
            {wallpaperMode === "native" ? "原生壁纸" : "玻璃模式"}
          </button>
        )}
      </header>

      <div className="window-hint" id="window-controls" aria-label="窗口控制">
        <button type="button" data-window-action="minimize" aria-label="最小化" title="最小化">
          <Icon name="minus" size={13} strokeWidth={2} />
        </button>
        <button type="button" data-window-action="maximize" aria-label="最大化" title="最大化">
          <Icon name="square" size={11} strokeWidth={1.9} />
        </button>
        <button type="button" data-window-action="close" aria-label="关闭" title="关闭">
          <Icon name="x" size={13} strokeWidth={2} />
        </button>
      </div>
    </>
  );
}
