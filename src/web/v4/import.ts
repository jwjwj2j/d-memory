import type { ChatPlatform } from "../../types";
import { importDatasetFile } from "../dataset";
import { hasAndroidBackupBridge } from "./android-bridge";
import { decodeDataUrl, inlineAttachmentKey } from "./attachment-inline";
import { putAttachment } from "./db";
import type { UniversalConversation, UniversalMessage, UniversalRole } from "./types";

/** 移动端内存有限：超过 150MB 的导出包直接引导到电脑端导入。 */
const MOBILE_IMPORT_LIMIT = 150 * 1024 * 1024;

/** 移动端尝试导入超大包：调用方据此弹出「电脑端导入后扫码同步」的引导。 */
export class MobileImportTooLargeError extends Error {
  constructor() {
    super("文件超过 150MB，手机内存扛不住。请在电脑端导入后扫码同步。");
    this.name = "MobileImportTooLargeError";
  }
}

/**
 * 平台更新导出格式后的统一兜底文案。
 * 嗅探失败、结构未知、JSON 损坏都走这一条，避免用户看到英文/底层异常。
 */
export const IMPORT_FORMAT_ERROR_TEXT =
  "导入失败：无法识别该文件格式。如果您刚刚从 AI 平台官方导出了数据，可能是平台更新了导出格式。请前往官网查看最新动态，或联系开发者等待适配更新。";

function conversationFingerprint(item: UniversalConversation): string {
  return `${item.title}\u0000${item.createdAt}\u0000${item.messages.length}\u0000${item.messages[0]?.content.slice(0, 40) ?? ""}`;
}

/**
 * 重复导入时不能简单跳过：旧记录可能缺少新版本才有的附件 key（图片）。
 * 命中已有对话时保留用户的标题/分类/星标，只把消息集合更新为新导入的数据。
 */
export function mergeImportedConversations(
  existing: UniversalConversation[],
  incoming: UniversalConversation[],
): { toWrite: UniversalConversation[]; added: number; updated: number } {
  const byId = new Map(existing.map((item) => [item.id, item]));
  const byFingerprint = new Map(existing.map((item) => [conversationFingerprint(item), item]));
  const toWrite: UniversalConversation[] = [];
  const writtenIds = new Set<string>();
  let added = 0;
  let updated = 0;

  for (const item of incoming) {
    const match = byId.get(item.id) ?? byFingerprint.get(conversationFingerprint(item));
    if (!match) {
      if (writtenIds.has(item.id)) continue;
      writtenIds.add(item.id);
      toWrite.push(item);
      added += 1;
      continue;
    }
    if (writtenIds.has(match.id)) continue;
    writtenIds.add(match.id);
    updated += 1;
    toWrite.push({
      ...match,
      messages: item.messages,
      updatedAt: item.updatedAt ?? match.updatedAt,
      importedFrom: item.importedFrom ?? match.importedFrom,
    });
  }

  return { toWrite, added, updated };
}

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

/**
 * 把导出 JSON 里内嵌的原图（`attachment.dataUrl`）写回附件库并换成 key。
 * 写不进去（内存不足/超大图）只是这张图看不了，不影响对话本身入库。
 */
export async function storeInlineAttachments(
  conversations: UniversalConversation[],
  persist: (attachment: Parameters<typeof putAttachment>[0]) => Promise<void> = putAttachment,
): Promise<void> {
  for (const conversation of conversations) {
    for (const message of conversation.messages) {
      for (const attachment of message.attachments ?? []) {
        const dataUrl = attachment.dataUrl;
        if (!dataUrl) continue;
        // base64 不留在对话记录里，否则每次列表加载都要把这几十 MB 读出来。
        delete attachment.dataUrl;
        const decoded = decodeDataUrl(dataUrl);
        if (!decoded) continue;
        const mime = attachment.mime && attachment.mime !== "application/octet-stream" ? attachment.mime : decoded.mime;
        const key = attachment.key ?? inlineAttachmentKey(dataUrl);
        try {
          await persist({
            key,
            name: attachment.name,
            size: attachment.size ?? decoded.bytes.byteLength,
            mime,
            createdAt: Date.now(),
            blob: new Blob([decoded.bytes as unknown as BlobPart], { type: mime }),
          });
          attachment.key = key;
          attachment.mime = mime;
          attachment.size ??= decoded.bytes.byteLength;
          if (!attachment.kind && mime.startsWith("image/")) attachment.kind = "image";
        } catch {
          // 单张失败不影响整批导入。
        }
      }
    }
  }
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
  if (file.size > MOBILE_IMPORT_LIMIT && hasAndroidBackupBridge()) {
    throw new MobileImportTooLargeError();
  }
  try {
    const source = await importDatasetFile(file, onProgress, {
      // 图片原图写入附件库；其他文件仍只保留元数据。
      onAttachment: async (attachment) => {
        await putAttachment({
          key: attachment.key,
          name: attachment.name,
          size: attachment.size,
          mime: attachment.mime,
          createdAt: Date.now(),
          blob: new Blob([attachment.bytes as unknown as BlobPart], {
            type: attachment.mime,
          }),
        });
      },
    });
    const platform = (source.platform ?? "deepseek") as ChatPlatform;
    const conversations: UniversalConversation[] = [];
    const usedIds = new Set<string>();

    for (const item of source.conversations) {
      const itemPlatform = ((item as { platform?: ChatPlatform }).platform ?? platform) as ChatPlatform;
      const messages: UniversalMessage[] = item.messages
        // 只带附件的消息也要保留：图片/文件元数据是有效数据。
        .filter(
          (message) =>
            message.content.trim().length > 0 || (message.attachments?.length ?? 0) > 0,
        )
        .map((message, index) => {
          const attachments = message.attachments
            ?.filter((attachment) => attachment.name)
            .map((attachment) => ({
              name: attachment.name,
              ...(attachment.size !== undefined ? { size: attachment.size } : {}),
              ...(attachment.key ? { key: attachment.key } : {}),
              ...(attachment.mime ? { mime: attachment.mime } : {}),
              ...(attachment.kind ? { kind: attachment.kind } : {}),
              ...(attachment.pages !== undefined ? { pages: attachment.pages } : {}),
              // 导出 JSON 内嵌的原图先带进来，入库后换成 key，不把 base64 留在对话记录里。
              ...(attachment.dataUrl ? { dataUrl: attachment.dataUrl } : {}),
            }));
          return {
            id:
              message.id ??
              `${hashId(item.sessionId)}-${index}-${hashId(message.content.slice(0, 80))}`,
            role: normalizeRole(message.role),
            content: message.content,
            createdAt: message.createdAt ?? item.createdAt ?? Date.now(),
            ...(message.thinking ? { thinking: message.thinking } : {}),
            // 来源此前在导入这一步被整段丢掉：导入后联网搜索的卡片全部消失，
            // 只剩一句正文。官方导出里这条信息本来就在，保持原样带进来。
            ...(message.sources && message.sources.length > 0
              ? { sources: message.sources.filter((source) => source && source.url) }
              : {}),
            ...(attachments && attachments.length > 0 ? { attachments } : {}),
            source: "import" as const,
          };
        });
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

    await storeInlineAttachments(conversations);
    return {
      conversations,
      skipped: source.skipped ?? 0,
      sourceName: source.fileName,
    };
  } catch (error) {
    // 保留原始堆栈，方便判断是哪个平台又变了格式。
    console.error("[import] 导入解析失败，原始错误与堆栈：", error);
    throw new Error(IMPORT_FORMAT_ERROR_TEXT);
  }
}
