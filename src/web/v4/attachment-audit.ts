import type { UniversalConversation } from "./types";

/** 附件在存储与引用之间的三种异常，正常使用中的附件不列出来。 */
export type AttachmentIssue = "orphan" | "trash-only" | "missing";

export interface AttachmentAuditEntry {
  key: string;
  issue: AttachmentIssue;
  /** 引用这条附件的对话标题；缺失 blob 时也保留引用方，便于定位。 */
  conversations: string[];
}

export interface AttachmentAudit {
  orphan: AttachmentAuditEntry[];
  trashOnly: AttachmentAuditEntry[];
  missing: AttachmentAuditEntry[];
}

function collectKeys(conversation: UniversalConversation): string[] {
  const keys = new Set<string>();
  for (const message of conversation.messages) {
    for (const attachment of message.attachments ?? []) {
      if (attachment.key) keys.add(attachment.key);
    }
  }
  return [...keys];
}

/**
 * 只读盘点：不删除、不改库。
 * - orphan：附件库里有，但没有任何对话（含回收站）引用。
 * - trash-only：只被回收站里的对话引用；默认保护，不跟着清。
 * - missing：对话引用了 key，但附件库里没有对应记录。
 */
export function auditAttachments(
  conversations: UniversalConversation[],
  storedKeys: string[],
): AttachmentAudit {
  const stored = new Set(storedKeys);
  const activeRefs = new Map<string, string[]>();
  const trashRefs = new Map<string, string[]>();

  for (const conversation of conversations) {
    const target = conversation.isDeleted ? trashRefs : activeRefs;
    for (const key of collectKeys(conversation)) {
      const titles = target.get(key) ?? [];
      if (!titles.includes(conversation.title)) titles.push(conversation.title);
      target.set(key, titles);
    }
  }

  const orphan: AttachmentAuditEntry[] = [];
  const trashOnly: AttachmentAuditEntry[] = [];
  const missing: AttachmentAuditEntry[] = [];

  for (const key of stored) {
    if (activeRefs.has(key)) continue;
    const titles = trashRefs.get(key);
    if (titles) trashOnly.push({ key, issue: "trash-only", conversations: titles });
    else orphan.push({ key, issue: "orphan", conversations: [] });
  }

  for (const [key, titles] of [...activeRefs, ...trashRefs]) {
    if (!stored.has(key)) missing.push({ key, issue: "missing", conversations: titles });
  }

  return { orphan, trashOnly, missing };
}

export function auditSummaryText(audit: AttachmentAudit): string {
  const parts = [
    `未引用 ${audit.orphan.length}`,
    `仅回收站引用 ${audit.trashOnly.length}`,
    `记录缺失 ${audit.missing.length}`,
  ];
  if (audit.orphan.length + audit.trashOnly.length + audit.missing.length === 0) {
    return "附件库与对话引用一致，没有发现问题";
  }
  return parts.join(" · ");
}

/** 复制用清单：类别、key、引用方；不含本地路径。 */
export function auditListText(audit: AttachmentAudit): string {
  const label: Record<AttachmentIssue, string> = {
    orphan: "未引用",
    "trash-only": "仅回收站引用",
    missing: "记录缺失",
  };
  return [...audit.orphan, ...audit.trashOnly, ...audit.missing]
    .map((entry) => `${label[entry.issue]}\t${entry.key}\t${entry.conversations.join("、") || "无"}`)
    .join("\n");
}
