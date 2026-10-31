import type { ChatPlatform } from "../../types";
import { importDatasetFile } from "../dataset";
import type { UniversalConversation, UniversalMessage, UniversalRole } from "./types";

function normalizeRole(role: string): UniversalRole {
  if (role === "user" || role === "system") return role;
  return "assistant";
}

function hashId(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export interface ImportResult {
  conversations: UniversalConversation[];
  skipped: number;
  sourceName: string;
}

/** 把任意受支持的历史 JSON/ZIP 统一归一化为 UniversalConversation。 */
export async function importHistoryFile(
  file: File,
  onProgress?: (text: string) => void,
): Promise<ImportResult> {
  const source = await importDatasetFile(file, onProgress);
  const platform = (source.platform ?? "deepseek") as ChatPlatform;
  const conversations: UniversalConversation[] = [];
  const usedIds = new Set<string>();

  for (const item of source.conversations) {
    const itemPlatform = ((item as { platform?: ChatPlatform }).platform ?? platform) as ChatPlatform;
    const messages: UniversalMessage[] = item.messages
      .filter((message) => message.content.trim().length > 0)
      .map((message, index) => ({
        id:
          message.id ??
          `${hashId(item.sessionId)}-${index}-${hashId(message.content.slice(0, 80))}`,
        role: normalizeRole(message.role),
        content: message.content,
        createdAt: message.createdAt ?? item.createdAt ?? Date.now(),
        ...(message.thinking ? { thinking: message.thinking } : {}),
        source: "import" as const,
      }));
    if (messages.length === 0) continue;
    const createdAt = item.createdAt ?? messages[0]?.createdAt ?? Date.now();
    const updatedAt = item.updatedAt ?? messages[messages.length - 1]?.createdAt ?? createdAt;
    // 用平台内稳定的 sessionId 做 id，重复导入同一份导出不会重复入库。
    // 但部分适配器在没有 sessionId 时会兜底成 "session-unknown" 之类的常量，
    // 同一批里多条对话会撞成同一个 id，入库时后者覆盖前者（静默丢对话），
    // 所以常量兜底改用 createdAt + 标题哈希，并在批内追加序号。
    const sessionKey = String(item.sessionId ?? "").trim();
    const stableSession =
      sessionKey.length > 0 && !/^session-(unknown|none|null|undefined)$/i.test(sessionKey);
    const baseId = stableSession
      ? `import:${itemPlatform}:${sessionKey}`
      : `import:${itemPlatform}:${createdAt}:${hashId(item.title.trim() || "untitled")}`;
    let conversationId = baseId;
    for (let suffix = 2; usedIds.has(conversationId); suffix += 1) {
      conversationId = `${baseId}#${suffix}`;
    }
    usedIds.add(conversationId);
    conversations.push({
      id: conversationId,
      title: item.title.trim() || "未命名对话",
      platform: itemPlatform,
      source: "import",
      messages,
      createdAt,
      updatedAt,
      ...(item.category ? { category: item.category } : {}),
      ...(item.starred ? { starred: true } : {}),
      importedFrom: source.fileName,
    });
  }

  return {
    conversations,
    skipped: source.skipped ?? 0,
    sourceName: source.fileName,
  };
}
