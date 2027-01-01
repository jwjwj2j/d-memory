import type { BookmarkedMessage } from "./bookmarks";
import { truncateByCodePoints } from "./text-boundary";
import type { MemoryEntry, ProviderConfig, UniversalConversation } from "./types";

export type PaletteItemGroup = "action" | "conversation" | "bookmark" | "memory" | "provider";

export interface CommandPaletteItem {
  id: string;
  group: PaletteItemGroup;
  badge: string;
  title: string;
  subtitle?: string;
  keywords?: string;
  payload?: string;
}

export const PALETTE_GROUP_LABELS: Record<PaletteItemGroup, string> = {
  action: "快捷操作",
  conversation: "历史对话",
  bookmark: "精选摘录",
  memory: "长期记忆条目",
  provider: "切换模型",
};

export interface PaletteDataSource {
  conversations: readonly UniversalConversation[];
  bookmarks: readonly BookmarkedMessage[];
  memoryEntries: readonly MemoryEntry[];
  providers: readonly ProviderConfig[];
  activeProviderId: string | null;
}

/** 构造全局命令面板候选项；纯函数，便于单测。 */
export function buildPaletteItems(source: PaletteDataSource): CommandPaletteItem[] {
  const items: CommandPaletteItem[] = [
    { id: "action:new-chat", group: "action", badge: "操作", title: "新建对话", subtitle: "打开空白对话页签", keywords: "new chat xinduihua" },
    { id: "action:dashboard", group: "action", badge: "视图", title: "打开全局洞察", subtitle: "统计、热力图、关键词与精选摘录", keywords: "insight stats dashboard tongji" },
    { id: "action:search", group: "action", badge: "视图", title: "打开意图搜索", subtitle: "检索本地记忆与联网来源", keywords: "search find sousuo" },
    { id: "action:settings", group: "action", badge: "视图", title: "打开设置", subtitle: "主题、模型、存储与备份", keywords: "settings config shezhi" },
    { id: "action:theme-light", group: "action", badge: "外观", title: "切换为亮色液态玻璃", subtitle: "浅色通透主题", keywords: "theme light liangse" },
    { id: "action:theme-dark", group: "action", badge: "外观", title: "切换为暗色液态玻璃", subtitle: "深色通透主题", keywords: "theme dark anse" },
    { id: "action:theme-system", group: "action", badge: "外观", title: "主题跟随系统", subtitle: "自动匹配系统深浅外观", keywords: "theme system auto gensui" },
    { id: "action:import", group: "action", badge: "数据", title: "导入历史 JSON / ZIP", subtitle: "支持 DeepSeek / ChatGPT / Claude 等 9 平台", keywords: "import json zip daoru" },
    { id: "action:export-md", group: "action", badge: "导出", title: "导出当前对话为 Markdown", subtitle: "保存当前活动对话", keywords: "export markdown md daochu" },
    { id: "action:export-bookmarks", group: "action", badge: "摘录", title: "导出全部精选摘录（Markdown）", subtitle: `共 ${source.bookmarks.length} 条星标消息`, keywords: "bookmark star export zhai" },
    { id: "action:lan-sync", group: "action", badge: "同步", title: "启动局域网手机同步", subtitle: "生成局域网二维码，支持增量合并", keywords: "sync phone qr lan tongbu" },
    { id: "action:toggle-sidebar", group: "action", badge: "布局", title: "折叠 / 展开侧边栏", subtitle: "快捷切换工作区宽度", keywords: "sidebar collapse fold" },
  ];

  for (const provider of source.providers) {
    if (!provider.enabled) continue;
    const isCurrent = provider.id === source.activeProviderId;
    items.push({
      id: `provider:${provider.id}`,
      group: "provider",
      badge: isCurrent ? "当前" : "模型",
      title: `${provider.alias || provider.preset} · ${provider.model}`,
      subtitle: provider.baseUrl,
      keywords: `${provider.preset} ${provider.alias} ${provider.model}`,
      payload: provider.id,
    });
  }

  for (const bookmark of source.bookmarks.slice(0, 30)) {
    items.push({
      id: `bookmark:${bookmark.conversationId}:${bookmark.messageIndex}`,
      group: "bookmark",
      badge: "星标",
      title: bookmark.conversationTitle,
      subtitle: bookmark.snippet,
      keywords: `${bookmark.conversationTitle} ${bookmark.snippet}`,
      payload: `${bookmark.conversationId}::${bookmark.messageIndex}`,
    });
  }

  for (const entry of source.memoryEntries) {
    items.push({
      id: `memory:${entry.id}`,
      group: "memory",
      badge: entry.constant ? "常驻" : "记忆",
      title: entry.title || "未命名记忆条目",
      subtitle: truncateByCodePoints(entry.content.replace(/\s+/g, " "), 90),
      keywords: `${entry.title} ${entry.keys.join(" ")} ${entry.content}`,
      payload: entry.id,
    });
  }

  const activeConversations = source.conversations
    .filter((item) => !item.isDeleted)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 80);
  for (const conversation of activeConversations) {
    const title = conversation.title.trim() || "未命名对话";
    const lastContent = conversation.messages[conversation.messages.length - 1]?.content ?? "";
    items.push({
      id: `conversation:${conversation.id}`,
      group: "conversation",
      badge: conversation.source === "api" ? "API" : "导入",
      title,
      subtitle: `${conversation.messages.length} 条消息${lastContent ? ` · ${truncateByCodePoints(lastContent.replace(/\s+/g, " "), 64)}` : ""}`,
      keywords: `${title} ${conversation.category ?? ""} ${conversation.model ?? ""}`,
      payload: conversation.id,
    });
  }

  return items;
}

function scoreItem(item: CommandPaletteItem, tokens: string[]): number {
  const title = item.title.toLowerCase();
  const sub = (item.subtitle ?? "").toLowerCase();
  const kw = (item.keywords ?? "").toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (title.startsWith(token)) score += 10;
    else if (title.includes(token)) score += 6;
    else if (kw.includes(token)) score += 4;
    else if (sub.includes(token)) score += 2;
    else return 0;
  }
  if (item.group === "action") score += 2;
  else if (item.group === "conversation") score += 1;
  return score;
}

/** 按多词匹配打分过滤，空查询时返回默认高优先级项。 */
export function filterPaletteItems(
  items: readonly CommandPaletteItem[],
  query: string,
  limit = 28,
): CommandPaletteItem[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    const actions = items.filter((item) => item.group === "action").slice(0, 8);
    const recent = items.filter((item) => item.group === "conversation").slice(0, 8);
    const bookmarks = items.filter((item) => item.group === "bookmark").slice(0, 4);
    const providers = items.filter((item) => item.group === "provider").slice(0, 4);
    return [...actions, ...recent, ...bookmarks, ...providers].slice(0, limit);
  }
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  return items
    .map((item) => ({ item, score: scoreItem(item, tokens) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.item);
}
