import React from "react";
import { Icon } from "../components/Icon";
import { useAppStore } from "../store/useAppStore";

export function MobileNav(): React.ReactElement | null {
  const shell = useAppStore((s) => s.shell);
  const mobileSubView = useAppStore((s) => s.mobileSubView);
  const openView = useAppStore((s) => s.openView);
  const setMobileSubView = useAppStore((s) => s.setMobileSubView);

  if (shell !== "mobile") return null;

  const isChat = mobileSubView === "chats" || mobileSubView === "conversation";
  const isInsights = mobileSubView === "dashboard";
  const isSettings = mobileSubView === "settings";

  return (
    <nav className="mobile-tabbar" id="mobile-tabbar" aria-label="移动端主导航">
      <button
        type="button"
        className={`mobile-tab${isChat ? " is-active" : ""}`}
        aria-current={isChat ? "page" : undefined}
        onClick={() => {
          setMobileSubView("chats");
          openView("conversation");
        }}
      >
        <Icon name="message-circle" size={20} strokeWidth={1.75} />
        <span>对话</span>
      </button>

      <button
        type="button"
        className={`mobile-tab${isInsights ? " is-active" : ""}`}
        aria-current={isInsights ? "page" : undefined}
        onClick={() => openView("dashboard")}
      >
        <Icon name="bar-chart" size={20} strokeWidth={1.75} />
        <span>洞察</span>
      </button>

      <button
        type="button"
        className={`mobile-tab${isSettings ? " is-active" : ""}`}
        aria-current={isSettings ? "page" : undefined}
        onClick={() => openView("settings")}
      >
        <Icon name="settings" size={20} strokeWidth={1.75} />
        <span>设置</span>
      </button>
    </nav>
  );
}
