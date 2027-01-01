import React, { useEffect, useRef, useState } from "react";
import "../styles/data-polish.css";
import { listenTauriEvent } from "../../tauri";
import { watchShell } from "../platform";
import { refreshWallpaperTone } from "../wallpaper";
import { CommandPalette } from "./chrome/CommandPalette";
import { LicenseGate } from "./chrome/LicenseGate";
import { MobileNav } from "./chrome/MobileNav";
import { Sidebar } from "./chrome/Sidebar";
import { Toast } from "./chrome/Toast";
import { TopTabs } from "./chrome/TopTabs";
import { WallpaperLayer } from "./chrome/WallpaperLayer";
import { Icon } from "./components/Icon";
import { useAppStore } from "./store/useAppStore";
import { ChatView } from "./views/ChatView";
import { InsightsView } from "./views/InsightsView";
import { Modals } from "./views/Modals";
import { SearchView } from "./views/SearchView";
import { SettingsView } from "./views/SettingsView";

interface ErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error("[AppErrorBoundary]", error, info.componentStack);
  }

  render(): React.ReactNode {
    if (this.state.error) {
      return (
        <div className="app-error-boundary" role="alert">
          <div className="app-error-card">
            <h2>界面渲染遇到异常</h2>
            <p>{this.state.error.message || "未知渲染错误"}</p>
            <button
              type="button"
              className="button primary"
              onClick={() => this.setState({ error: null })}
            >
              重试恢复
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

declare global {
  interface Window {
    __handleAndroidBack?: () => boolean;
  }
}

function AppShell(): React.ReactElement {
  const booted = useAppStore((s) => s.booted);
  const licensed = useAppStore((s) => s.licensed);
  const shell = useAppStore((s) => s.shell);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const drawerOpen = useAppStore((s) => s.drawerOpen);
  const mobileSubView = useAppStore((s) => s.mobileSubView);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const activeTab = useAppStore((s) => s.getActiveTab());
  const boot = useAppStore((s) => s.boot);
  const setShell = useAppStore((s) => s.setShell);
  const syncTheme = useAppStore((s) => s.syncTheme);
  const importHistoryFiles = useAppStore((s) => s.importHistoryFiles);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const [globalDropActive, setGlobalDropActive] = useState(false);

  // Boot lifecycle
  useEffect(() => {
    void boot();
  }, [boot]);

  // Dismiss static boot skeleton once booted
  useEffect(() => {
    if (!booted) return;
    document.getElementById("boot-skeleton")?.classList.add("hidden");
  }, [booted]);

  // Watch shell breakpoint + system color scheme + window resize for wallpaper tone
  useEffect(() => {
    const unwatchShell = watchShell((next) => setShell(next));
    const media =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: light)")
        : null;
    const onThemeChange = () => syncTheme();
    media?.addEventListener("change", onThemeChange);

    let resizeTimer = 0;
    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => refreshWallpaperTone(), 160);
    };
    window.addEventListener("resize", onResize, { passive: true });

    // Listen for Tauri LAN sync push events ("lan-sync-incoming") so desktop merges & persists incrementally
    let unlistenSync: (() => void) | null = null;
    void listenTauriEvent<{ client?: string; payload?: unknown }>(
      "lan-sync-incoming",
      (payload) => {
        void useAppStore.getState().mergeIncomingLanSync(payload);
      },
    ).then((fn) => {
      unlistenSync = fn;
    });

    return () => {
      unwatchShell();
      media?.removeEventListener("change", onThemeChange);
      window.removeEventListener("resize", onResize);
      window.clearTimeout(resizeTimer);
      unlistenSync?.();
    };
  }, [setShell, syncTheme]);

  // Global keyboard shortcuts (Cmd/Ctrl+K, Cmd/Ctrl+N, Cmd/Ctrl+,, Cmd/Ctrl+\, Esc)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();

      if (mod && key === "k") {
        event.preventDefault();
        useAppStore.getState().toggleCommandPalette();
        return;
      }
      if (mod && key === "n") {
        event.preventDefault();
        useAppStore.getState().createDraftTab();
        return;
      }
      if (mod && event.key === ",") {
        event.preventDefault();
        useAppStore.getState().openView("settings");
        return;
      }
      if (mod && event.key === "\\") {
        event.preventDefault();
        useAppStore.getState().toggleSidebarCollapsed();
        return;
      }
      if (event.key === "Escape") {
        const state = useAppStore.getState();
        if (state.commandPaletteOpen) {
          event.preventDefault();
          state.setCommandPaletteOpen(false);
        } else if (state.activeModal) {
          event.preventDefault();
          state.closeModal();
        } else if (state.drawerOpen) {
          event.preventDefault();
          state.setDrawerOpen(false);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Full-window Drag & Drop History Import (.json / .zip), without hijacking Composer drops
  useEffect(() => {
    const isFileDrag = (event: DragEvent): boolean =>
      Boolean(event.dataTransfer && Array.from(event.dataTransfer.types).includes("Files"));

    const isInsideComposer = (target: EventTarget | null): boolean =>
      target instanceof Element &&
      Boolean(target.closest(".composer, .composer-wrap, .chat-composer, [data-local-dropzone]"));

    const onDragEnter = (event: DragEvent) => {
      if (!isFileDrag(event) || event.defaultPrevented || isInsideComposer(event.target)) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setGlobalDropActive(true);
    };

    const onDragOver = (event: DragEvent) => {
      if (!isFileDrag(event) || event.defaultPrevented || isInsideComposer(event.target)) {
        if (dragDepthRef.current > 0 && isInsideComposer(event.target)) {
          dragDepthRef.current = 0;
          setGlobalDropActive(false);
        }
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      setGlobalDropActive(true);
    };

    const onDragLeave = (event: DragEvent) => {
      if (!isFileDrag(event)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setGlobalDropActive(false);
      }
    };

    const onDrop = (event: DragEvent) => {
      dragDepthRef.current = 0;
      setGlobalDropActive(false);
      if (!isFileDrag(event) || event.defaultPrevented || isInsideComposer(event.target)) return;
      const files = Array.from(event.dataTransfer?.files ?? []);
      const historyFiles = files.filter((file) => /\.(json|zip)$/i.test(file.name));
      if (historyFiles.length === 0) return;
      event.preventDefault();
      void useAppStore.getState().importHistoryFiles(historyFiles);
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  // Android physical back gesture handler
  useEffect(() => {
    let lastBackAt = 0;
    window.__handleAndroidBack = () => {
      const state = useAppStore.getState();
      if (state.commandPaletteOpen) {
        state.setCommandPaletteOpen(false);
        return true;
      }
      if (state.activeModal) {
        state.closeModal();
        return true;
      }
      if (state.drawerOpen) {
        state.setDrawerOpen(false);
        return true;
      }
      if (state.shell === "mobile" && state.mobileSubView !== "chats") {
        state.setMobileSubView("chats");
        return true;
      }
      const now = Date.now();
      if (now - lastBackAt < 2000) return false;
      lastBackAt = now;
      state.showToast("再按一次返回键退出应用", "info");
      return true;
    };
    return () => {
      delete window.__handleAndroidBack;
    };
  }, []);

  const appClasses = [
    sidebarCollapsed && shell === "desktop" ? "is-sidebar-collapsed" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <WallpaperLayer />
      <LicenseGate />

      {licensed && (
        <div
          id="app"
          className={appClasses || undefined}
          data-shell={shell}
          data-view-kind={activeTab.kind}
          data-mobile-view={shell === "mobile" ? mobileSubView : undefined}
          data-drawer={drawerOpen ? "open" : undefined}
        >
          <Sidebar />

          <main className="workspace">
            <TopTabs />
            <div className="panels" id="panels">
              {tabs.map((tab) => {
                const isActive = tab.id === activeTabId;
                if (!isActive) return null;
                return (
                  <section
                    key={tab.id}
                    className={`tab-panel is-active ${tab.kind}-panel`}
                    data-panel-kind={tab.kind}
                    data-tab-id={tab.id}
                  >
                    {tab.kind === "dashboard" && <InsightsView />}
                    {tab.kind === "conversation" && <ChatView tab={tab} />}
                    {tab.kind === "search" && <SearchView tab={tab} />}
                    {tab.kind === "settings" && <SettingsView />}
                  </section>
                );
              })}
            </div>
          </main>

          <MobileNav />
        </div>
      )}

      <input
        ref={importInputRef}
        id="global-import-file-input"
        type="file"
        accept=".json,.zip,application/json,application/zip"
        multiple
        hidden
        onChange={(event) => {
          if (event.target.files?.length) {
            void importHistoryFiles(event.target.files);
          }
          event.target.value = "";
        }}
      />

      {globalDropActive && (
        <div className="global-drop-overlay" role="status" aria-live="polite">
          <div className="global-drop-card">
            <span className="global-drop-icon" aria-hidden="true">
              <Icon name="download" size={26} />
            </span>
            <strong>松开导入历史对话 JSON / ZIP</strong>
            <span>支持 DeepSeek、ChatGPT、Claude 官方导出包</span>
          </div>
        </div>
      )}

      <CommandPalette />
      <Modals />
      <Toast />
    </>
  );
}

export function App(): React.ReactElement {
  return (
    <AppErrorBoundary>
      <AppShell />
    </AppErrorBoundary>
  );
}

export default App;
