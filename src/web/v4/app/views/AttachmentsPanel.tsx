import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  formatBytes,
  purgeUnreferencedAttachments,
} from "../../data";
import { getAttachment, listAttachmentKeys } from "../../db";
import { Icon } from "../components/Icon";
import {
  buildAttachmentOverviewRows,
  sortAttachmentOverviewRows,
  type AttachmentOverviewRow,
  type AttachmentSortMode,
} from "../store/slices/polish-helpers";
import { formatShortDate, useAppStore } from "../store/useAppStore";

export interface AttachmentsPanelProps {
  onCleaned?: () => void | Promise<void>;
}

interface AttachmentMetaEntry {
  key: string;
  name: string;
  size: number;
  mime: string;
  createdAt: number;
}

type FilterMode = "all" | "orphan" | "active";

export function AttachmentsPanel({ onCleaned }: AttachmentsPanelProps): React.ReactElement {
  const conversations = useAppStore((s) => s.conversations);
  const deletedConversations = useAppStore((s) => s.deletedConversations);
  const openConversation = useAppStore((s) => s.openConversation);
  const openModal = useAppStore((s) => s.openModal);
  const showToast = useAppStore((s) => s.showToast);

  const [metaItems, setMetaItems] = useState<AttachmentMetaEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortBy, setSortBy] = useState<AttachmentSortMode>("size-desc");
  const [filterBy, setFilterBy] = useState<FilterMode>("all");

  const loadMetadata = useCallback(async () => {
    setLoading(true);
    try {
      const keys = await listAttachmentKeys();
      const entries: AttachmentMetaEntry[] = [];
      for (const key of keys) {
        const stored = await getAttachment(key).catch(() => undefined);
        if (!stored) continue;
        // 仅提取元数据，避免把 Blob 引用留在 React state 中。
        entries.push({
          key: stored.key,
          name: stored.name || stored.key,
          size: Number.isFinite(stored.size) ? Math.max(0, stored.size) : 0,
          mime: stored.mime ?? "",
          createdAt: Number.isFinite(stored.createdAt) ? stored.createdAt : 0,
        });
      }
      setMetaItems(entries);
    } catch {
      setMetaItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMetadata();
  }, [loadMetadata]);

  const allConversations = useMemo(
    () => [...conversations, ...deletedConversations],
    [conversations, deletedConversations],
  );

  const rows: AttachmentOverviewRow[] = useMemo(
    () => buildAttachmentOverviewRows(metaItems, allConversations),
    [metaItems, allConversations],
  );

  const orphanRows = useMemo(() => rows.filter((r) => r.isOrphan), [rows]);
  const totalBytes = useMemo(() => rows.reduce((sum, r) => sum + r.size, 0), [rows]);
  const orphanBytes = useMemo(() => orphanRows.reduce((sum, r) => sum + r.size, 0), [orphanRows]);

  const visibleRows = useMemo(() => {
    const filtered =
      filterBy === "orphan"
        ? rows.filter((r) => r.isOrphan)
        : filterBy === "active"
          ? rows.filter((r) => !r.isOrphan && !r.isTrashOnly)
          : rows;
    return sortAttachmentOverviewRows(filtered, sortBy);
  }, [rows, filterBy, sortBy]);

  const handleBulkCleanOrphans = () => {
    if (orphanRows.length === 0) {
      showToast("当前没有未引用的孤儿附件", "info");
      return;
    }
    openModal({
      kind: "confirm",
      title: "批量清理未引用附件",
      message: `将永久清理 ${orphanRows.length} 个孤儿附件（共 ${formatBytes(orphanBytes)}），不影响任何活跃或回收站对话。确认继续吗？`,
      confirmLabel: "批量清理",
      danger: true,
      onConfirm: async () => {
        const count = await purgeUnreferencedAttachments();
        await loadMetadata();
        await onCleaned?.();
        showToast(`已清理 ${count} 个未引用附件`, "success");
      },
    });
  };

  return (
    <div className="attachments-panel" aria-label="本地附件浏览器">
      <div className="attachments-toolbar">
        <div className="attachments-toolbar-group">
          <select
            className="field-input"
            aria-label="筛选附件状态"
            style={{ width: 120, height: 32, fontSize: 12 }}
            value={filterBy}
            onChange={(e) => setFilterBy(e.target.value as FilterMode)}
          >
            <option value="all">全部 ({rows.length})</option>
            <option value="orphan">未引用 ({orphanRows.length})</option>
            <option value="active">
              已引用 ({rows.filter((r) => !r.isOrphan && !r.isTrashOnly).length})
            </option>
          </select>
          <select
            className="field-input"
            aria-label="附件排序方式"
            style={{ width: 126, height: 32, fontSize: 12 }}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as AttachmentSortMode)}
          >
            <option value="size-desc">按大小：大到小</option>
            <option value="size-asc">按大小：小到大</option>
            <option value="date-desc">按日期：最新</option>
            <option value="date-asc">按日期：最早</option>
          </select>
          <button
            type="button"
            className="button ghost"
            disabled={loading}
            onClick={() => void loadMetadata()}
          >
            <Icon name="refresh-cw" size={14} />
            刷新
          </button>
        </div>

        <div className="attachments-toolbar-group">
          <span className="attachments-summary">
            共 {rows.length} 个 · {formatBytes(totalBytes)}
            {orphanRows.length > 0 ? `（孤儿 ${orphanRows.length} 个）` : ""}
          </span>
          <button
            type="button"
            className="button danger-ghost"
            disabled={orphanRows.length === 0 || loading}
            onClick={handleBulkCleanOrphans}
          >
            <Icon name="trash" size={14} />
            清理孤儿 ({orphanRows.length})
          </button>
        </div>
      </div>

      {loading ? (
        <div className="attachments-empty">正在读取本地附件索引…</div>
      ) : visibleRows.length === 0 ? (
        <div className="attachments-empty">
          {rows.length === 0
            ? "附件库目前为空，发送图片或导入带图历史后会显示在这里。"
            : "当前筛选条件下没有附件。"}
        </div>
      ) : (
        <div className="attachments-list" role="list">
          {visibleRows.map((item) => (
            <div
              key={item.key}
              role="listitem"
              className={`attachment-row${item.isOrphan ? " is-orphan" : ""}`}
            >
              <div className="attachment-row-main">
                <span className="attachment-kind-icon" aria-hidden="true">
                  <Icon name={item.kind === "image" ? "image" : "file-text"} size={16} />
                </span>
                <div className="attachment-row-info">
                  <div className="attachment-row-title">
                    <span className="attachment-row-name" title={item.name}>
                      {item.name}
                    </span>
                    {item.isOrphan ? (
                      <span className="attachment-badge is-orphan">未引用</span>
                    ) : item.isTrashOnly ? (
                      <span className="attachment-badge is-trash">仅回收站</span>
                    ) : null}
                  </div>
                  <div className="attachment-row-meta">
                    <span>{formatBytes(item.size)}</span>
                    <span>·</span>
                    <span>{item.mime || (item.kind === "image" ? "图片" : "文档")}</span>
                    {item.createdAt > 0 ? (
                      <>
                        <span>·</span>
                        <span>{formatShortDate(item.createdAt)}</span>
                      </>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="attachment-row-owners">
                {item.owners.length === 0 ? (
                  <span className="field-hint">无关联对话</span>
                ) : (
                  item.owners.slice(0, 2).map((owner) => (
                    <button
                      key={owner.id}
                      type="button"
                      className="attachment-owner-link"
                      disabled={owner.isDeleted}
                      title={
                        owner.isDeleted
                          ? `${owner.title}（在回收站中）`
                          : `跳转到对话：${owner.title}`
                      }
                      onClick={() => openConversation(owner.id)}
                    >
                      <Icon name="message-circle" size={12} />
                      <span>{owner.title}</span>
                    </button>
                  ))
                )}
                {item.owners.length > 2 ? (
                  <span className="field-hint">+{item.owners.length - 2}</span>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
