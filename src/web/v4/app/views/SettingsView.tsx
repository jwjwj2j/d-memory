import React, { useEffect, useMemo, useRef, useState } from "react";
import { isTauriRuntime, tauriInvoke } from "../../../tauri";
import {
  auditListText,
  auditSummaryText,
  type AttachmentAudit,
} from "../../attachment-audit";
import { BUILTIN_WALLPAPERS } from "../../builtin-wallpapers";
import {
  inspectAttachmentHealth,
  inspectUnreferencedAttachments,
  inventoryListText,
  inventorySummaryText,
  purgeUnreferencedAttachments,
  type AttachmentInventory,
} from "../../data";
import { getMachineId } from "../../license";
import {
  searchSettings,
  settingsGroupLabel,
  type SettingsGroup,
  type SettingsIndexEntry,
} from "../../settings-index";
import {
  DEFAULT_WALLPAPER_SETTINGS,
  type CapabilitySettings,
} from "../../types";
import { cacheHitRate, equivalentSavedTokens } from "../../usage";
import { addQueueItem, removeQueueItem } from "../../wallpaper-queue";
import { Icon } from "../components/Icon";
import { useAppStore } from "../store/useAppStore";
import { AttachmentsPanel } from "./AttachmentsPanel";
import {
  ACCENT_OPTIONS,
  AUTO_BACKUP_OPTIONS,
  THEME_OPTIONS,
  copyToClipboard,
  formatBackupTimestamp,
  formatModelParamsSummary,
  formatTokenCount,
  providerDisplayLabel,
} from "./view-helpers";

interface StorageInfoPayload {
  path: string;
  defaultPath: string;
  dataFile: string;
  isDefault: boolean;
}

const CAPABILITY_ITEMS: readonly {
  key: keyof Pick<
    CapabilitySettings,
    "webSearch" | "ocr" | "asr" | "autoSummary" | "summaryFrozen"
  >;
  label: string;
  hint: string;
  mobileOnly?: boolean;
}[] = [
  {
    key: "webSearch",
    label: "官方网页检索",
    hint: "AI 搜索与联网开关可调用 DeepSeek 官方搜索",
  },
  {
    key: "ocr",
    label: "文档 OCR",
    hint: "将扫描版 PDF 或图片识别为可追问的文本",
  },
  {
    key: "asr",
    label: "语音输入",
    hint: "按住麦克风说话，转成可编辑文字",
    mobileOnly: true,
  },
  {
    key: "autoSummary",
    label: "自动滚动摘要",
    hint: "较早对话自动压成摘要，最近 6 条保留原文",
  },
  {
    key: "summaryFrozen",
    label: "冻结自动摘要",
    hint: "暂停自动摘要；手动「立即摘要」与 /compact 仍可用",
  },
];

export function SettingsView() {
  const settings = useAppStore((s) => s.settings);
  const settingsGroup = useAppStore((s) => s.settingsGroup);
  const shell = useAppStore((s) => s.shell);
  const licensed = useAppStore((s) => s.licensed);
  const usageStats = useAppStore((s) => s.usageStats);
  const deletedConversations = useAppStore((s) => s.deletedConversations);
  const wallpaperThumbs = useAppStore((s) => s.wallpaperThumbs);
  const tabs = useAppStore((s) => s.tabs);

  const setSettingsGroup = useAppStore((s) => s.setSettingsGroup);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setTheme = useAppStore((s) => s.setTheme);
  const setAccent = useAppStore((s) => s.setAccent);
  const updateWallpaper = useAppStore((s) => s.updateWallpaper);
  const uploadWallpapers = useAppStore((s) => s.uploadWallpapers);
  const deleteCustomWallpaper = useAppStore((s) => s.deleteCustomWallpaper);
  const resetAppearance = useAppStore((s) => s.resetAppearance);
  const setActiveProvider = useAppStore((s) => s.setActiveProvider);
  const toggleProviderEnabled = useAppStore((s) => s.toggleProviderEnabled);
  const deleteProvider = useAppStore((s) => s.deleteProvider);
  const toggleMemoryEntry = useAppStore((s) => s.toggleMemoryEntry);
  const deleteMemoryEntry = useAppStore((s) => s.deleteMemoryEntry);
  const summarizeConversationNow = useAppStore((s) => s.summarizeConversationNow);
  const submitLicenseCode = useAppStore((s) => s.submitLicenseCode);
  const importHistoryFiles = useAppStore((s) => s.importHistoryFiles);
  const exportPortableSettingsFile = useAppStore((s) => s.exportPortableSettingsFile);
  const importPortableSettingsFile = useAppStore((s) => s.importPortableSettingsFile);
  const runMobileScanSync = useAppStore((s) => s.runMobileScanSync);
  const reloadConversations = useAppStore((s) => s.reloadConversations);
  const openModal = useAppStore((s) => s.openModal);
  const showToast = useAppStore((s) => s.showToast);

  const [searchQuery, setSearchQuery] = useState("");
  const [machineId, setMachineId] = useState(isTauriRuntime() ? "读取中…" : "浏览器环境");
  const [licenseInput, setLicenseInput] = useState("");
  const [licenseError, setLicenseError] = useState("");
  const [licenseBusy, setLicenseBusy] = useState(false);

  const [storageInfo, setStorageInfo] = useState<StorageInfoPayload | null>(null);
  const [lastBackupAt, setLastBackupAt] = useState<number | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  const [inventory, setInventory] = useState<AttachmentInventory | null>(null);
  const [audit, setAudit] = useState<AttachmentAudit | null>(null);
  const [attachmentsVersion, setAttachmentsVersion] = useState(0);
  const [wpTab, setWpTab] = useState<"builtin" | "upload">(
    settings.appearance.wallpaper.source === "upload" ? "upload" : "builtin",
  );
  const [wpUploading, setWpUploading] = useState(false);

  const settingsFileRef = useRef<HTMLInputElement>(null);
  const historyFileRef = useRef<HTMLInputElement>(null);
  const wpFileRef = useRef<HTMLInputElement>(null);

  const isTauri = isTauriRuntime();
  const isMobile = shell === "mobile";

  const searchHits = useMemo(() => searchSettings(searchQuery, 8), [searchQuery]);

  // Load desktop Tauri metadata & attachment stats
  useEffect(() => {
    let active = true;
    if (isTauri) {
      void getMachineId()
        .then((id) => {
          if (active) setMachineId(id);
        })
        .catch(() => {
          if (active) setMachineId("获取失败");
        });
      void tauriInvoke<StorageInfoPayload>("get_storage_info")
        .then((info) => {
          if (active) setStorageInfo(info);
        })
        .catch(() => undefined);
      void tauriInvoke<number | null>("get_last_backup_time")
        .then((ts) => {
          if (active) setLastBackupAt(ts);
        })
        .catch(() => undefined);
    }
    void inspectUnreferencedAttachments()
      .then((inv) => {
        if (active) setInventory(inv);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isTauri]);

  const jumpToSetting = (entry: SettingsIndexEntry) => {
    setSettingsGroup(entry.group);
    setSearchQuery("");
    window.requestAnimationFrame(() => {
      const target = document.getElementById(entry.anchorId);
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const handleActivateLicense = async () => {
    const code = licenseInput.trim();
    if (!code) {
      setLicenseError("请输入激活码");
      return;
    }
    setLicenseBusy(true);
    setLicenseError("");
    const ok = await submitLicenseCode(code);
    setLicenseBusy(false);
    if (ok) {
      setLicenseInput("");
      showToast("激活成功", "success");
    } else {
      setLicenseError("激活失败，请检查激活码或网络连接");
    }
  };

  const handleChangeStoragePath = async () => {
    if (!isTauri) return;
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const picked = await open({ directory: true, multiple: false, title: "选择新的数据存储目录" });
      if (!picked || typeof picked !== "string") return;
      const updated = await tauriInvoke<StorageInfoPayload>("set_storage_path", {
        path: picked,
        migrate: true,
      });
      setStorageInfo(updated);
      await reloadConversations();
      showToast("数据目录已更新并迁移完成", "success");
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error");
    }
  };

  const handleOpenStorageDir = async () => {
    if (!isTauri || !storageInfo?.path) return;
    try {
      await tauriInvoke("open_path", { path: storageInfo.path });
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error");
    }
  };

  const handleBackupNow = async () => {
    if (!isTauri || backupBusy) return;
    setBackupBusy(true);
    try {
      const path = await tauriInvoke<string>("create_backup");
      const ts = await tauriInvoke<number | null>("get_last_backup_time").catch(() => null);
      setLastBackupAt(ts ?? Math.floor(Date.now() / 1000));
      showToast(`备份完成：${path}`, "success");
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setBackupBusy(false);
    }
  };

  const handleExportBackup = async () => {
    if (!isTauri || backupBusy) return;
    setBackupBusy(true);
    try {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const target = await save({
        title: "导出完整备份",
        defaultPath: `AIMemory_Backup_${new Date().toISOString().slice(0, 10)}.zip`,
        filters: [{ name: "ZIP 备份包", extensions: ["zip"] }],
      });
      if (!target) return;
      await tauriInvoke<string>("export_backup", { target });
      showToast("备份包已导出", "success");
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreBackup = async () => {
    if (!isTauri || backupBusy) return;
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const picked = await open({
        title: "选择备份 ZIP 文件",
        multiple: false,
        filters: [{ name: "ZIP 备份包", extensions: ["zip"] }],
      });
      if (!picked || typeof picked !== "string") return;
      openModal({
        kind: "confirm",
        title: "从备份恢复",
        message: "恢复操作会使用备份中的数据库覆盖当前数据（失败自动回滚）。确认继续吗？",
        confirmLabel: "开始恢复",
        danger: true,
        onConfirm: async () => {
          setBackupBusy(true);
          try {
            await tauriInvoke("restore_backup", { filePath: picked });
            await reloadConversations();
            showToast("已从备份恢复数据", "success");
          } catch (error) {
            showToast(error instanceof Error ? error.message : String(error), "error");
          } finally {
            setBackupBusy(false);
          }
        },
      });
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error");
    }
  };

  const handleCleanupAttachments = () => {
    if (!inventory || inventory.count === 0) {
      showToast("当前没有未引用的附件", "info");
      return;
    }
    openModal({
      kind: "confirm",
      title: "清理未引用附件",
      message: `将永久清理 ${inventorySummaryText(inventory)}，仅清理没有任何对话引用的附件，不影响回收站与现有对话。确认继续吗？`,
      confirmLabel: "立即清理",
      danger: true,
      onConfirm: async () => {
        const count = await purgeUnreferencedAttachments();
        const refreshed = await inspectUnreferencedAttachments();
        setInventory(refreshed);
        setAttachmentsVersion((v) => v + 1);
        showToast(`已清理 ${count} 个未引用附件`, "success");
      },
    });
  };

  const handleScanAttachmentHealth = async () => {
    try {
      const result = await inspectAttachmentHealth();
      setAudit(result);
      showToast(auditSummaryText(result), "info");
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), "error");
    }
  };

  const toggleCapability = (
    key: keyof Pick<
      CapabilitySettings,
      "webSearch" | "ocr" | "asr" | "autoSummary" | "summaryFrozen"
    >,
  ) => {
    void updateSettings((prev) => ({
      ...prev,
      capabilities: {
        ...prev.capabilities,
        [key]: !prev.capabilities[key],
      },
    }));
  };

  const wp = settings.appearance.wallpaper;
  const wpEnabled = wp.mode !== "off";
  const wpNative = wp.mode === "native";
  const wpById = useMemo(
    () => new Map(wallpaperThumbs.map((t) => [t.id, t])),
    [wallpaperThumbs],
  );

  const hitRate = cacheHitRate(usageStats);
  const savedTokens = equivalentSavedTokens(usageStats);
  const topModels = useMemo(
    () =>
      Object.entries(usageStats.models ?? {})
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6),
    [usageStats.models],
  );

  const activeConversationTab = tabs.find(
    (t) => t.kind === "conversation" && Boolean(t.conversationId),
  );

  const groups: SettingsGroup[] = ["account", "model", "data", "appearance"];

  return (
    <>
      <div className="modal-card" style={{ maxWidth: 960, margin: "0 auto", width: "100%" }}>
        <header className="modal-head settings-head">
          <div>
            <p className="eyebrow">CONFIGURATION</p>
            <h2>设置</h2>
            <p>账户、模型接入、本地数据存储与 Apple Liquid Glass 外观偏好。</p>
          </div>
          <div className="settings-search">
            <input
              className="field-input"
              type="search"
              placeholder="搜索设置：缓存、回收、密钥…"
              autoComplete="off"
              aria-label="搜索设置"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery.trim() ? (
              <div className="settings-search-results" role="listbox" aria-label="设置搜索结果">
                {searchHits.length === 0 ? (
                  <p className="settings-search-empty">没有找到匹配的设置项</p>
                ) : (
                  searchHits.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      className="settings-search-item"
                      role="option"
                      onClick={() => jumpToSetting(entry)}
                    >
                      <span className="settings-search-item-main">
                        <span className="settings-search-item-title">{entry.title}</span>
                        <span className="settings-search-item-hint">{entry.hint}</span>
                      </span>
                      <span className="settings-search-item-group">
                        {settingsGroupLabel(entry.group)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            ) : null}
          </div>
        </header>

        <div className="settings-layout">
          <nav className="settings-menu" aria-label="设置分组">
            {groups.map((g) => (
              <button
                key={g}
                type="button"
                className={`settings-menu-item${settingsGroup === g ? " is-active" : ""}`}
                onClick={() => setSettingsGroup(g)}
              >
                {settingsGroupLabel(g)}
              </button>
            ))}
          </nav>

          <div className="settings-content">
            {/* ==================== ACCOUNT ==================== */}
            <section
              className="settings-section"
              data-settings-section="account"
              hidden={settingsGroup !== "account"}
            >
              <article className="settings-card-block" id="settings-license">
                <h3>授权状态</h3>
                <p className="settings-card-desc">一机一码，激活后永久有效。</p>
                <div className="settings-kv">
                  <span>当前状态</span>
                  <strong>
                    {isTauri ? (licensed ? "已激活" : "未激活") : "浏览器预览 · 无需激活"}
                  </strong>
                </div>
                <div className="settings-kv">
                  <span>机器码</span>
                  <div className="settings-row">
                    <code>{machineId}</code>
                    <button
                      className="button ghost"
                      type="button"
                      onClick={async () => {
                        const ok = await copyToClipboard(machineId);
                        showToast(ok ? "已复制机器码" : "复制失败", ok ? "success" : "error");
                      }}
                    >
                      复制
                    </button>
                  </div>
                </div>
                {isTauri ? (
                  <div className="settings-inline-form">
                    <input
                      className="field-input"
                      type="text"
                      placeholder="输入激活码（DS-XXXX-XXXX）"
                      autoComplete="off"
                      value={licenseInput}
                      onChange={(e) => setLicenseInput(e.target.value)}
                    />
                    <button
                      className="button primary"
                      type="button"
                      disabled={licenseBusy}
                      onClick={() => void handleActivateLicense()}
                    >
                      {licenseBusy ? "激活中…" : "激活"}
                    </button>
                  </div>
                ) : null}
                {licenseError ? (
                  <p className="settings-error" role="alert">
                    {licenseError}
                  </p>
                ) : null}
              </article>
            </section>

            {/* ==================== MODEL ==================== */}
            <section
              className="settings-section"
              data-settings-section="model"
              hidden={settingsGroup !== "model"}
            >
              <article className="settings-card-block" id="settings-providers">
                <h3>模型提供商</h3>
                <p className="settings-card-desc">
                  多平台 API 直连：DeepSeek、Kimi，以及任意 OpenAI 兼容服务（通义、豆包、自建网关等）。
                </p>

                <div className="provider-list">
                  {settings.providers.length === 0 ? (
                    <div className="provider-empty">
                      <strong>尚未配置模型提供商</strong>
                      <span>点击下方按钮添加 DeepSeek、Kimi 或任意 OpenAI 兼容接口。</span>
                    </div>
                  ) : (
                    settings.providers.map((provider) => {
                      const isActive = settings.activeProviderId === provider.id;
                      return (
                        <div
                          key={provider.id}
                          className={`provider-card${isActive ? " is-active" : ""}`}
                        >
                          <span
                            className={`provider-status-dot${
                              provider.status === "ok"
                                ? " is-ok"
                                : provider.status === "error"
                                  ? " is-error"
                                  : ""
                            }`}
                            aria-hidden="true"
                          />
                          <div className="provider-copy">
                            <div className="provider-title">
                              <strong>{providerDisplayLabel(provider)}</strong>
                              {isActive ? (
                                <span className="provider-active-badge">当前默认</span>
                              ) : null}
                              {!provider.enabled ? (
                                <span className="field-hint">已停用</span>
                              ) : null}
                            </div>
                            <span className="provider-meta">{provider.model}</span>
                            <span className="provider-url">{provider.baseUrl}</span>
                            <span className="provider-params">
                              {formatModelParamsSummary(provider)}
                            </span>
                          </div>
                          <div className="provider-actions">
                            {!isActive && provider.enabled ? (
                              <button
                                type="button"
                                className="button ghost"
                                onClick={() => void setActiveProvider(provider.id)}
                              >
                                设为默认
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="button ghost"
                              onClick={() => void toggleProviderEnabled(provider.id)}
                            >
                              {provider.enabled ? "停用" : "启用"}
                            </button>
                            <button
                              type="button"
                              className="button ghost"
                              onClick={() =>
                                openModal({ kind: "provider", providerId: provider.id })
                              }
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              className="button danger-ghost"
                              onClick={() =>
                                openModal({
                                  kind: "confirm",
                                  title: "删除模型配置",
                                  message: `确定删除“${providerDisplayLabel(provider)}”吗？`,
                                  confirmLabel: "删除",
                                  danger: true,
                                  onConfirm: () => deleteProvider(provider.id),
                                })
                              }
                            >
                              删除
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <button
                  className="provider-add has-icon"
                  type="button"
                  style={{ marginTop: 12 }}
                  onClick={() => openModal({ kind: "provider" })}
                >
                  <Icon name="plus" size={14} />
                  添加模型提供商
                </button>
              </article>

              <details className="settings-card-block settings-disclosure" id="settings-usage-block">
                <summary className="settings-disclosure-head">
                  <span className="settings-disclosure-title">Token 用量</span>
                  <span className="settings-disclosure-meta">仅本机统计，不上报</span>
                </summary>
                <div className="settings-disclosure-body">
                  <div className="settings-kv">
                    <span>累计请求</span>
                    <strong>{formatTokenCount(usageStats.requests)} 次</strong>
                  </div>
                  <div className="settings-kv">
                    <span>输入 / 输出 Tokens</span>
                    <strong>
                      {formatTokenCount(usageStats.promptTokens)} /{" "}
                      {formatTokenCount(usageStats.completionTokens)}
                    </strong>
                  </div>
                  <div className="settings-kv">
                    <span>前缀缓存命中率</span>
                    <strong>
                      {hitRate === null
                        ? "—"
                        : `${Math.round(hitRate * 100)}%（等价省下 ${formatTokenCount(savedTokens)} tokens）`}
                    </strong>
                  </div>
                  {topModels.length > 0 ? (
                    <div style={{ marginTop: 10 }}>
                      <span className="field-hint">按模型请求分布：</span>
                      <div className="settings-row" style={{ marginTop: 6 }}>
                        {topModels.map(([model, count]) => (
                          <span key={model} className="context-badge">
                            {model} · {count}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              </details>

              <article className="settings-card-block" id="settings-capabilities">
                <h3>能力开关</h3>
                <p className="settings-card-desc">
                  按次计费的能力默认关闭；只对 DeepSeek 官方地址生效。图片输入由模型决定，deepseek-flash 直接可用。
                </p>
                {CAPABILITY_ITEMS.filter((item) => !item.mobileOnly || isMobile).map((item) => {
                  const on = settings.capabilities[item.key] === true;
                  return (
                    <div key={item.key} className="settings-kv">
                      <div>
                        <span>{item.label}</span>
                        <div className="field-hint">{item.hint}</div>
                      </div>
                      <button
                        className={`memory-toggle${on ? " is-on" : ""}`}
                        type="button"
                        role="switch"
                        aria-checked={on}
                        onClick={() => toggleCapability(item.key)}
                      >
                        <span className="memory-switch" aria-hidden="true">
                          <span className="memory-thumb" />
                        </span>
                        <span>{on ? "开启" : "关闭"}</span>
                      </button>
                    </div>
                  );
                })}
                <div className="settings-row" style={{ marginTop: 10 }}>
                  <button
                    className="button secondary"
                    type="button"
                    disabled={!activeConversationTab?.conversationId}
                    onClick={() => {
                      if (activeConversationTab?.conversationId) {
                        void summarizeConversationNow(activeConversationTab.conversationId);
                      }
                    }}
                  >
                    立即摘要当前对话
                  </button>
                  <span className="field-hint">最近 6 条始终保留原文；摘要只影响较早对话。</span>
                </div>
              </article>

              <article className="settings-card-block" id="settings-voice">
                <h3>语音</h3>
                <p className="settings-card-desc">
                  朗读使用当前启用模型的 API Key；自动朗读只作用于当前会话的助手回复。
                </p>
                <div className="settings-kv">
                  <span>自动朗读</span>
                  <button
                    className={`memory-toggle${settings.capabilities.autoRead ? " is-on" : ""}`}
                    type="button"
                    role="switch"
                    aria-checked={settings.capabilities.autoRead}
                    onClick={() =>
                      void updateSettings((prev) => ({
                        ...prev,
                        capabilities: {
                          ...prev.capabilities,
                          autoRead: !prev.capabilities.autoRead,
                        },
                      }))
                    }
                  >
                    <span className="memory-switch" aria-hidden="true">
                      <span className="memory-thumb" />
                    </span>
                    <span>{settings.capabilities.autoRead ? "开启" : "关闭"}</span>
                  </button>
                </div>
                <div className="settings-kv">
                  <span>音色</span>
                  <select
                    className="field-input"
                    aria-label="朗读音色"
                    style={{ width: 150 }}
                    value={settings.capabilities.voiceId}
                    onChange={(e) =>
                      void updateSettings((prev) => ({
                        ...prev,
                        capabilities: {
                          ...prev.capabilities,
                          voiceId: e.target.value === "tide" ? "tide" : "stella",
                        },
                      }))
                    }
                  >
                    <option value="stella">Stella</option>
                    <option value="tide">Tide</option>
                  </select>
                </div>
              </article>
            </section>

            {/* ==================== DATA ==================== */}
            <section
              className="settings-section"
              data-settings-section="data"
              hidden={settingsGroup !== "data"}
            >
              <details
                className="settings-card-block settings-disclosure"
                id="settings-storage-section"
                open
              >
                <summary className="settings-disclosure-head">
                  <span className="settings-disclosure-title">本机存储</span>
                  <span className="settings-disclosure-meta">目录、备份与恢复</span>
                </summary>
                <div className="settings-disclosure-body">
                  <p className="settings-card-desc">
                    {isTauri
                      ? "所有对话以 SQLite WAL + FTS5 保存在本机目录，不上传云端。"
                      : "Web 版使用 Dexie IndexedDB 本地持久存储（突破 localStorage 5MB 限制），不上传云端。"}
                  </p>
                  {isTauri ? (
                    <>
                      <div className="storage-path-row">
                        <code className="storage-path">
                          {storageInfo?.path ?? "读取中…"}
                        </code>
                        <button
                          className="button secondary"
                          type="button"
                          onClick={() => void handleChangeStoragePath()}
                        >
                          更换目录
                        </button>
                      </div>
                      <div className="settings-row" style={{ marginTop: 8 }}>
                        <button
                          className="button secondary"
                          type="button"
                          disabled={!storageInfo?.path}
                          onClick={() => void handleOpenStorageDir()}
                        >
                          打开目录
                        </button>
                      </div>
                      <p className="backup-meta">
                        上次备份：<span>{formatBackupTimestamp(lastBackupAt)}</span>
                      </p>
                      <div className="settings-row" id="settings-backup">
                        <button
                          className="button primary"
                          type="button"
                          disabled={backupBusy}
                          onClick={() => void handleBackupNow()}
                        >
                          {backupBusy ? "处理中…" : "一键备份"}
                        </button>
                        <button
                          className="button secondary"
                          type="button"
                          disabled={backupBusy}
                          onClick={() => void handleExportBackup()}
                        >
                          导出备份
                        </button>
                        <button
                          className="button secondary"
                          type="button"
                          disabled={backupBusy}
                          onClick={() => void handleRestoreBackup()}
                        >
                          从文件恢复
                        </button>
                      </div>
                      <div className="settings-kv" style={{ marginTop: 10 }}>
                        <span>定时自动备份（仅本机目录）</span>
                        <select
                          className="field-input"
                          aria-label="定时自动备份间隔"
                          style={{ width: 160 }}
                          value={settings.autoBackupIntervalMin ?? 0}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            void updateSettings((prev) => ({
                              ...prev,
                              autoBackupIntervalMin: Number.isFinite(val) ? val : 0,
                            }));
                          }}
                        >
                          {AUTO_BACKUP_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </>
                  ) : (
                    <div id="settings-backup">
                      <p className="field-hint">
                        桌面端（Tauri）支持目录切换、SQLite 快照备份与定时自动备份；浏览器端可通过下方导入导出完成迁移。
                      </p>
                    </div>
                  )}
                </div>
              </details>

              <details
                className="settings-card-block settings-disclosure"
                id="settings-import-block"
                open
              >
                <summary className="settings-disclosure-head">
                  <span className="settings-disclosure-title">迁移与同步</span>
                  <span className="settings-disclosure-meta">导入历史、设置迁移、局域网同步</span>
                </summary>
                <div className="settings-disclosure-body">
                  <p className="settings-card-desc">
                    导入 DeepSeek、ChatGPT、Claude 官方导出的 JSON / ZIP；重复导入会增量更新已有对话。
                  </p>
                  <div className="settings-row">
                    <button
                      className="button secondary"
                      type="button"
                      onClick={() => historyFileRef.current?.click()}
                    >
                      导入历史 JSON / ZIP
                    </button>
                    <input
                      ref={historyFileRef}
                      type="file"
                      accept=".json,.zip,application/json,application/zip"
                      multiple
                      hidden
                      onChange={(e) => {
                        if (e.target.files?.length) void importHistoryFiles(e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </div>

                  <p className="settings-card-desc" style={{ marginTop: 12 }}>
                    设置文件包含模型参数与外观，不含 API Key；换机后需重新填写 Key。
                  </p>
                  <div className="settings-row" id="settings-transfer">
                    <button
                      className="button secondary"
                      type="button"
                      onClick={() => void exportPortableSettingsFile()}
                    >
                      导出设置
                    </button>
                    <button
                      className="button secondary"
                      type="button"
                      onClick={() => settingsFileRef.current?.click()}
                    >
                      导入设置
                    </button>
                    <input
                      ref={settingsFileRef}
                      type="file"
                      accept="application/json,.json"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void importPortableSettingsFile(file);
                        e.target.value = "";
                      }}
                    />
                  </div>

                  <p className="settings-card-desc" style={{ marginTop: 12 }}>
                    局域网双向增量同步：电脑端生成二维码，手机扫码后安全传输增量变更；结束后服务立即关闭。
                  </p>
                  <div className="settings-row" id="settings-lan-sync-block">
                    {isMobile ? (
                      <button
                        className="button secondary"
                        type="button"
                        onClick={() => void runMobileScanSync()}
                      >
                        扫码同步电脑端
                      </button>
                    ) : (
                      <button
                        className="button secondary"
                        type="button"
                        onClick={() => openModal({ kind: "lan-sync" })}
                      >
                        生成同步二维码
                      </button>
                    )}
                  </div>
                </div>
              </details>

              <details className="settings-card-block settings-disclosure" id="settings-cleanup">
                <summary className="settings-disclosure-head">
                  <span className="settings-disclosure-title">清理与回收</span>
                  <span className="settings-disclosure-meta">回收站、未引用附件盘点</span>
                </summary>
                <div className="settings-disclosure-body">
                  <p className="settings-card-desc">已删除对话保留 3 天，到期自动永久清理。</p>
                  <div className="settings-row">
                    <button
                      className="button secondary"
                      type="button"
                      onClick={() => openModal({ kind: "trash" })}
                    >
                      打开回收站
                    </button>
                    <span className="field-hint">
                      回收站当前 {deletedConversations.length} 条对话
                    </span>
                  </div>

                  <p className="settings-card-desc" style={{ marginTop: 12 }}>
                    重复导入或删除对话后，附件库可能残留已没有对话引用的旧文件。
                  </p>
                  <div className="settings-row">
                    <button
                      className="button secondary"
                      type="button"
                      onClick={handleCleanupAttachments}
                    >
                      清理未引用附件
                    </button>
                    <button
                      className="button ghost"
                      type="button"
                      disabled={!inventory || inventory.count === 0}
                      onClick={async () => {
                        if (!inventory) return;
                        const ok = await copyToClipboard(inventoryListText(inventory));
                        showToast(ok ? "已复制附件清单" : "复制失败", ok ? "success" : "error");
                      }}
                    >
                      复制清单
                    </button>
                    <span className="field-hint">
                      {inventory ? inventorySummaryText(inventory) : "统计中…"}
                    </span>
                  </div>

                  <p className="settings-card-desc" style={{ marginTop: 12 }}>
                    只读扫描不会删除：分别列出未被引用、只被回收站引用、记录缺失的附件。
                  </p>
                  <div className="settings-row">
                    <button
                      className="button secondary"
                      type="button"
                      onClick={() => void handleScanAttachmentHealth()}
                    >
                      扫描引用
                    </button>
                    <button
                      className="button ghost"
                      type="button"
                      disabled={!audit}
                      onClick={async () => {
                        if (!audit) return;
                        const ok = await copyToClipboard(auditListText(audit));
                        showToast(ok ? "已复制扫描清单" : "复制失败", ok ? "success" : "error");
                      }}
                    >
                      复制扫描清单
                    </button>
                    {audit ? <span className="field-hint">{auditSummaryText(audit)}</span> : null}
                  </div>

                  <p className="settings-card-desc" style={{ marginTop: 16 }}>
                    附件总览：查看本地附件库中全部图片与文档，按大小或日期排序，点击对话标签可直达所属会话。
                  </p>
                  <AttachmentsPanel
                    key={attachmentsVersion}
                    onCleaned={async () => {
                      const refreshed = await inspectUnreferencedAttachments().catch(() => null);
                      if (refreshed) setInventory(refreshed);
                    }}
                  />
                </div>
              </details>

              <details
                className="settings-card-block settings-disclosure"
                id="settings-memory-entries"
              >
                <summary className="settings-disclosure-head">
                  <span className="settings-disclosure-title">长期记忆条目</span>
                  <span className="settings-disclosure-meta">
                    常驻设定、关键词触发（共 {settings.memoryEntries.length} 条）
                  </span>
                </summary>
                <div className="settings-disclosure-body">
                  <p className="settings-card-desc">
                    手工维护的长期背景，每轮按关键词或常驻注入；与自动检索的历史片段并存。
                  </p>
                  <div className="memory-entry-list">
                    {settings.memoryEntries.length === 0 ? (
                      <p className="memory-entry-empty">
                        还没有长期记忆条目。可添加常用角色背景、项目约定或写作风格。
                      </p>
                    ) : (
                      settings.memoryEntries.map((entry) => (
                        <div
                          key={entry.id}
                          className={`memory-entry-item${entry.enabled ? "" : " is-disabled"}`}
                        >
                          <div className="memory-entry-main">
                            <div className="memory-entry-head">
                              <strong>{entry.title}</strong>
                              <span>{entry.constant ? "常驻" : `关键词：${entry.keys.join("、") || "无"}`}</span>
                              <span>{entry.position === "after" ? "提问后" : "提问前"}</span>
                            </div>
                            <p className="memory-entry-preview">
                              {entry.content.slice(0, 120)}
                              {entry.content.length > 120 ? "…" : ""}
                            </p>
                          </div>
                          <div className="memory-entry-actions">
                            <button
                              type="button"
                              className="button ghost"
                              onClick={() => void toggleMemoryEntry(entry.id)}
                            >
                              {entry.enabled ? "停用" : "启用"}
                            </button>
                            <button
                              type="button"
                              className="button ghost"
                              onClick={() =>
                                openModal({ kind: "memory-entry", entryId: entry.id })
                              }
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              className="button ghost danger-text"
                              onClick={() =>
                                openModal({
                                  kind: "confirm",
                                  title: "删除记忆条目",
                                  message: `确定删除长期记忆条目“${entry.title}”吗？`,
                                  confirmLabel: "删除",
                                  danger: true,
                                  onConfirm: () => deleteMemoryEntry(entry.id),
                                })
                              }
                            >
                              删除
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="settings-row">
                    <button
                      className="button secondary"
                      type="button"
                      onClick={() => openModal({ kind: "memory-entry" })}
                    >
                      新增条目
                    </button>
                    <span className="field-hint">单轮总预算 2000 字；常驻条目优先。</span>
                  </div>
                </div>
              </details>
            </section>

            {/* ==================== APPEARANCE ==================== */}
            <section
              className="settings-section"
              data-settings-section="appearance"
              hidden={settingsGroup !== "appearance"}
            >
              <article className="settings-card-block" id="settings-theme">
                <h3>主题模式</h3>
                <p className="settings-card-desc">界面与图表随主题切换，也可以跟随系统。</p>
                <div className="theme-switch" role="radiogroup" aria-label="主题模式">
                  {THEME_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={settings.theme === opt.value ? "is-active" : ""}
                      onClick={() => void setTheme(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </article>

              <article className="settings-card-block" id="settings-accent">
                <h3>主题配色</h3>
                <p className="settings-card-desc">
                  只改变强调色与交互色，不改主题明暗和壁纸。
                </p>
                <div className="theme-accent-grid" role="radiogroup" aria-label="主题配色">
                  {ACCENT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      className={`theme-accent-option${
                        settings.appearance.accent === opt.value ? " is-active" : ""
                      }`}
                      type="button"
                      onClick={() => void setAccent(opt.value)}
                    >
                      <span
                        className={`theme-accent-swatch is-${opt.value}`}
                        aria-hidden="true"
                      />
                      {opt.label}
                    </button>
                  ))}
                </div>
              </article>

              <article className="settings-card-block appearance-card" id="settings-wallpaper">
                <h3>壁纸</h3>
                <p className="settings-card-desc">
                  内置 10 张高质静图，也支持多张自定义上传与轮播队列（图片仅存本机）。
                </p>

                <div className="wallpaper-panel-root">
                  <div className="wallpaper-master-row">
                    <div>
                      <strong>启用壁纸</strong>
                      <span>
                        {wp.mode === "off"
                          ? "已关闭，不显示壁纸"
                          : wp.mode === "native"
                            ? "当前：原生 · 按区域自动加轻底"
                            : `当前：轻透 · 浅色雾层 ${wp.veilLight}% · 深色遮罩 ${wp.veilDark}%`}
                      </span>
                    </div>
                    <button
                      className={`wallpaper-switch${wpEnabled ? " is-on" : ""}`}
                      type="button"
                      role="switch"
                      aria-checked={wpEnabled}
                      onClick={() =>
                        void updateWallpaper({ mode: wpEnabled ? "off" : "soft" })
                      }
                    >
                      <span aria-hidden="true" />
                    </button>
                  </div>

                  <div className="wallpaper-tabs" role="tablist" aria-label="壁纸来源">
                    <button
                      className={`wallpaper-tab${wpTab === "builtin" ? " is-active" : ""}`}
                      type="button"
                      role="tab"
                      aria-selected={wpTab === "builtin"}
                      onClick={() => setWpTab("builtin")}
                    >
                      内置壁纸
                    </button>
                    <button
                      className={`wallpaper-tab${wpTab === "upload" ? " is-active" : ""}`}
                      type="button"
                      role="tab"
                      aria-selected={wpTab === "upload"}
                      onClick={() => setWpTab("upload")}
                    >
                      自定义上传
                    </button>
                  </div>

                  {wpTab === "builtin" ? (
                    <div className="wallpaper-panel" role="tabpanel">
                      <div className="wallpaper-grid">
                        {BUILTIN_WALLPAPERS.map((item) => {
                          const active =
                            wp.source === "builtin" &&
                            (wp.builtinId ?? "builtin-1") === item.id;
                          return (
                            <button
                              key={item.id}
                              className={`wallpaper-tile${active ? " is-active" : ""}`}
                              type="button"
                              aria-pressed={active}
                              onClick={() =>
                                void updateWallpaper({
                                  mode: wp.mode === "off" ? "soft" : wp.mode,
                                  source: "builtin",
                                  builtinId: item.id,
                                })
                              }
                            >
                              <img src={item.thumb} alt="" loading="lazy" decoding="async" />
                              <span>{item.title}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="wallpaper-panel" role="tabpanel">
                      <div className="wallpaper-upload-row">
                        <button
                          className="button secondary wallpaper-upload-button"
                          type="button"
                          disabled={wpUploading}
                          onClick={() => wpFileRef.current?.click()}
                        >
                          {wpUploading ? "正在处理…" : "上传自定义壁纸"}
                        </button>
                        <span>图片存入本机 IndexedDB，刷新后保留；支持多选静态图片。</span>
                        <input
                          ref={wpFileRef}
                          type="file"
                          accept="image/*"
                          multiple
                          hidden
                          onChange={async (e) => {
                            const files = e.target.files;
                            if (files?.length) {
                              setWpUploading(true);
                              await uploadWallpapers(files);
                              setWpUploading(false);
                            }
                            e.target.value = "";
                          }}
                        />
                      </div>

                      <section className="wallpaper-queue" aria-label="播放队列">
                        <header className="wallpaper-queue-head">
                          <strong>播放队列</strong>
                          <label className="wallpaper-queue-loop">
                            <input
                              type="checkbox"
                              checked={wp.queueEnabled && wp.queue.length > 0}
                              disabled={wp.queue.length === 0}
                              onChange={(e) =>
                                void updateWallpaper({ queueEnabled: e.target.checked })
                              }
                            />
                            循环播放
                          </label>
                          <button
                            className="button ghost wallpaper-queue-clear"
                            type="button"
                            disabled={wp.queue.length === 0}
                            onClick={() =>
                              void updateWallpaper({ queue: [], queueEnabled: false, queueIndex: 0 })
                            }
                          >
                            清空
                          </button>
                        </header>
                        <div className="wallpaper-queue-list">
                          {wp.queue.length === 0 ? (
                            <p className="wallpaper-queue-empty">上传图片后，它们会出现在这里。</p>
                          ) : (
                            wp.queue.map((id, index) => {
                              const thumb = wpById.get(id);
                              if (!thumb) return null;
                              const active = wp.source === "upload" && wp.imageId === id;
                              return (
                                <div
                                  key={id}
                                  className={`wallpaper-queue-item${active ? " is-active" : ""}`}
                                  role="button"
                                  tabIndex={0}
                                  onClick={() =>
                                    void updateWallpaper({
                                      mode: wp.mode === "off" ? "soft" : wp.mode,
                                      source: "upload",
                                      imageId: id,
                                      queueIndex: index,
                                    })
                                  }
                                >
                                  <img src={thumb.url} alt="" loading="lazy" decoding="async" />
                                  <span className="wallpaper-queue-index">{index + 1}</span>
                                  <button
                                    className="wallpaper-queue-remove"
                                    type="button"
                                    aria-label="从队列移除"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const next = removeQueueItem(wp.queue, index, wp.queueIndex);
                                      void updateWallpaper({
                                        queue: next.queue,
                                        queueIndex: next.index,
                                      });
                                    }}
                                  >
                                    <Icon name="x" size={12} />
                                  </button>
                                </div>
                              );
                            })
                          )}
                        </div>
                        <label className="wallpaper-range-row">
                          <span>
                            每张时长 <em>{wp.queueDurationMin} 分钟</em>
                          </span>
                          <input
                            type="range"
                            min={1}
                            max={10}
                            step={1}
                            value={wp.queueDurationMin}
                            onChange={(e) =>
                              void updateWallpaper({ queueDurationMin: Number(e.target.value) })
                            }
                          />
                        </label>
                      </section>

                      {wallpaperThumbs.length === 0 ? (
                        <p className="wallpaper-gallery-empty">
                          还没有自定义壁纸。上传第一张后，这里会显示缩略图。
                        </p>
                      ) : (
                        <div className="wallpaper-gallery" role="list">
                          {wallpaperThumbs.map((item) => {
                            const active = wp.source === "upload" && wp.imageId === item.id;
                            const queued = wp.queue.includes(item.id);
                            return (
                              <div
                                key={item.id}
                                className={`wallpaper-gallery-item${active ? " is-active" : ""}`}
                                role="listitem"
                                tabIndex={0}
                                onClick={() =>
                                  void updateWallpaper({
                                    mode: wp.mode === "off" ? "soft" : wp.mode,
                                    source: "upload",
                                    imageId: item.id,
                                  })
                                }
                              >
                                <img src={item.url} alt="" loading="lazy" decoding="async" />
                                <span className="wallpaper-gallery-name">{item.name}</span>
                                <button
                                  className="wallpaper-gallery-add"
                                  type="button"
                                  disabled={queued}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void updateWallpaper({
                                      queue: addQueueItem(wp.queue, item.id),
                                    });
                                  }}
                                >
                                  {queued ? (
                                    "已入队"
                                  ) : (
                                    <>
                                      <Icon name="plus" size={11} />
                                      队列
                                    </>
                                  )}
                                </button>
                                <button
                                  className="wallpaper-gallery-remove"
                                  type="button"
                                  aria-label={`删除 ${item.name}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void deleteCustomWallpaper(item.id);
                                  }}
                                >
                                  <Icon name="x" size={12} />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="wallpaper-outlook">
                    <h4>外观调节</h4>
                    <div className="wallpaper-switch-row">
                      <div>
                        <strong>原生背景</strong>
                        <span>页面保持透明，按区域亮度自动叠加轻底。</span>
                      </div>
                      <button
                        className={`wallpaper-switch${wpNative ? " is-on" : ""}`}
                        type="button"
                        role="switch"
                        aria-checked={wpNative}
                        disabled={!wpEnabled}
                        onClick={() =>
                          void updateWallpaper({ mode: wpNative ? "soft" : "native" })
                        }
                      >
                        <span aria-hidden="true" />
                      </button>
                    </div>

                    <div className="wallpaper-switch-row">
                      <div>
                        <strong>在标题区显示快捷开关</strong>
                        <span>在顶部标签栏右侧常驻“原生背景”胶囊。</span>
                      </div>
                      <button
                        className={`wallpaper-switch${wp.headerQuickToggle ? " is-on" : ""}`}
                        type="button"
                        role="switch"
                        aria-checked={wp.headerQuickToggle}
                        onClick={() =>
                          void updateWallpaper({ headerQuickToggle: !wp.headerQuickToggle })
                        }
                      >
                        <span aria-hidden="true" />
                      </button>
                    </div>

                    <div className="wallpaper-effects">
                      <label className={`wallpaper-range-row${!wpEnabled || wpNative ? " is-disabled" : ""}`}>
                        <span>
                          浅色雾层 <em>{wp.veilLight}%</em>
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={1}
                          disabled={!wpEnabled || wpNative}
                          value={wp.veilLight}
                          onChange={(e) =>
                            void updateWallpaper({ veilLight: Number(e.target.value) })
                          }
                        />
                      </label>
                      <label className={`wallpaper-range-row${!wpEnabled || wpNative ? " is-disabled" : ""}`}>
                        <span>
                          深色遮罩 <em>{wp.veilDark}%</em>
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={1}
                          disabled={!wpEnabled || wpNative}
                          value={wp.veilDark}
                          onChange={(e) =>
                            void updateWallpaper({ veilDark: Number(e.target.value) })
                          }
                        />
                      </label>
                      <label className={`wallpaper-range-row${!wpEnabled ? " is-disabled" : ""}`}>
                        <span>
                          背景模糊度 <em>{wp.blur}px</em>
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={20}
                          step={1}
                          disabled={!wpEnabled}
                          value={wp.blur}
                          onChange={(e) =>
                            void updateWallpaper({ blur: Number(e.target.value) })
                          }
                        />
                      </label>
                      <label className={`wallpaper-range-row${!wpEnabled ? " is-disabled" : ""}`}>
                        <span>
                          背景亮度 <em>{wp.brightness}%</em>
                        </span>
                        <input
                          type="range"
                          min={50}
                          max={150}
                          step={1}
                          disabled={!wpEnabled}
                          value={wp.brightness}
                          onChange={(e) =>
                            void updateWallpaper({ brightness: Number(e.target.value) })
                          }
                        />
                      </label>
                      <label className={`wallpaper-range-row${!wpEnabled ? " is-disabled" : ""}`}>
                        <span>
                          安全放大 <em>{wp.scale - 100}%</em>
                        </span>
                        <input
                          type="range"
                          min={100}
                          max={110}
                          step={1}
                          disabled={!wpEnabled}
                          value={wp.scale}
                          onChange={(e) =>
                            void updateWallpaper({ scale: Number(e.target.value) })
                          }
                        />
                      </label>
                    </div>

                    <div className="wallpaper-actions settings-row">
                      <button
                        className="button ghost"
                        type="button"
                        onClick={() =>
                          void updateWallpaper({
                            veilLight: DEFAULT_WALLPAPER_SETTINGS.veilLight,
                            veilDark: DEFAULT_WALLPAPER_SETTINGS.veilDark,
                            blur: DEFAULT_WALLPAPER_SETTINGS.blur,
                            brightness: DEFAULT_WALLPAPER_SETTINGS.brightness,
                            scale: DEFAULT_WALLPAPER_SETTINGS.scale,
                          })
                        }
                      >
                        恢复壁纸默认效果
                      </button>
                      <button
                        className="button ghost"
                        type="button"
                        onClick={() => void resetAppearance()}
                      >
                        恢复全部默认外观
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            </section>
          </div>
        </div>
      </div>
    </>
  );
}
