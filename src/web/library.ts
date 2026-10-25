import type { DeepSeekConversation } from "../types";

/**
 * 用户对对话的整理信息：手动分类、星标、标签。
 * 这些信息不属于 DeepSeek 原始数据，单独保存在 localStorage，
 * 以 sessionId 为键，多个来源里的同一对话共享一份。
 */
export interface LibraryMeta {
  category?: string;
  categories?: string[];
  starred?: boolean;
  tags?: string[];
}

export interface LibrarySettings {
  /** 用户自定义关键词保护词，统计面板词云强制置顶。 */
  protectedWords: string[];
  /** 默认 true：词云只扫描用户提问，绝不扫描 DeepSeek 回答。 */
  onlyUserMessages: boolean;
  /** 强制屏蔽词：命中后无论出现多少次都从词云剔除。 */
  blockedWords: string[];
}

export interface LibraryState {
  version: 2;
  meta: Record<string, LibraryMeta>;
  customCategories: string[];
  settings: LibrarySettings;
  /** sessionId → 指定的优先来源 id，用于重复对话的版本选择。 */
  preferredSources: Record<string, string>;
  /**
   * 老版本默认屏蔽词（mcp/gateway/wails/token/claude）的一次性清理标记。
   * 只迁移一次；之后用户手动重新屏蔽这些词时会保留。
   */
  retiredDefaultsCleaned?: boolean;
}

const LIBRARY_KEY = "deepseek-organizer-library-v2";
const LEGACY_CATEGORY_KEY = "deepseek-organizer-category-overrides";

/**
 * 这些词是真实有检索价值的技术名词，不再作为默认屏蔽词。
 * 老版本可能已经把它们写进 localStorage；加载时自动清理一次。
 */
const RETIRED_DEFAULT_BLOCKED_WORDS = new Set([
  "mcp",
  "gateway",
  "wails",
  "token",
  "claude",
]);

export const DEFAULT_SETTINGS: LibrarySettings = {
  protectedWords: [],
  onlyUserMessages: true,
  blockedWords: [],
};

export function createEmptyLibrary(): LibraryState {
  return {
    version: 2,
    meta: {},
    customCategories: [],
    settings: { ...DEFAULT_SETTINGS, protectedWords: [], blockedWords: [] },
    preferredSources: {},
    retiredDefaultsCleaned: true,
  };
}

function normalizeMeta(value: unknown): LibraryMeta | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const meta: LibraryMeta = {};
  if (typeof raw.category === "string" && raw.category.trim()) meta.category = raw.category.trim();
  if (Array.isArray(raw.categories)) {
    const categories = raw.categories
      .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
      .map((item) => item.trim());
    if (categories.length) meta.categories = Array.from(new Set(categories));
  }
  if (raw.starred === true) meta.starred = true;
  if (Array.isArray(raw.tags)) {
    const tags = raw.tags.filter((tag): tag is string => typeof tag === "string" && Boolean(tag.trim())).map((tag) => tag.trim());
    if (tags.length) meta.tags = Array.from(new Set(tags));
  }
  return Object.keys(meta).length ? meta : null;
}

function readLegacyCategories(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LEGACY_CATEGORY_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim()) result[key] = value.trim();
    }
    return result;
  } catch {
    return {};
  }
}

export function loadLibrary(): LibraryState {
  const library = createEmptyLibrary();
  let blockedWordsCleaned = false;
  let retiredDefaultsCleanupNeeded = false;
  try {
    const raw = localStorage.getItem(LIBRARY_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        const value = parsed as Partial<LibraryState>;
        if (value.retiredDefaultsCleaned !== true) retiredDefaultsCleanupNeeded = true;
        if (value.meta && typeof value.meta === "object") {
          for (const [sessionId, entry] of Object.entries(value.meta)) {
            const meta = normalizeMeta(entry);
            if (meta) library.meta[sessionId] = meta;
          }
        }
        if (Array.isArray(value.customCategories)) {
          library.customCategories = Array.from(
            new Set(
              value.customCategories
                .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
                .map((item) => item.trim()),
            ),
          );
        }
        if (value.settings && typeof value.settings === "object") {
          const settings = value.settings as Partial<LibrarySettings>;
              library.settings.onlyUserMessages = settings.onlyUserMessages !== false;
          if (Array.isArray(settings.protectedWords)) {
            library.settings.protectedWords = Array.from(
              new Set(
                settings.protectedWords
                  .filter((word): word is string => typeof word === "string")
                  .map((word) => word.trim())
                  .filter(Boolean),
              ),
            );
          }
          if (Array.isArray(settings.blockedWords)) {
            const parsedBlocked = Array.from(
              new Set(
                settings.blockedWords
                  .filter((word): word is string => typeof word === "string")
                  .map((word) => word.trim().toLowerCase())
                  .filter(Boolean),
              ),
            );
            // 只在第一次迁移时剔除旧默认词；之后用户手动重新屏蔽会保留。
            const cleaned = retiredDefaultsCleanupNeeded
              ? parsedBlocked.filter((word) => !RETIRED_DEFAULT_BLOCKED_WORDS.has(word))
              : parsedBlocked;
            library.settings.blockedWords = cleaned;
            if (cleaned.length !== parsedBlocked.length) blockedWordsCleaned = true;
          }
        }
        if (value.preferredSources && typeof value.preferredSources === "object") {
          for (const [sessionId, sourceId] of Object.entries(value.preferredSources)) {
            if (typeof sourceId === "string" && sourceId) library.preferredSources[sessionId] = sourceId;
          }
        }
      }
    }
  } catch {
    // 损坏的本地数据不应阻止应用启动。
  }

  // 迁移旧版单独的分类覆盖。
  const legacy = readLegacyCategories();
  let migrated = false;
  for (const [sessionId, category] of Object.entries(legacy)) {
    if (!library.meta[sessionId]?.category) {
      library.meta[sessionId] = { ...library.meta[sessionId], category };
      migrated = true;
    }
  }
  if (retiredDefaultsCleanupNeeded) {
    library.retiredDefaultsCleaned = true;
  }
  if (migrated || blockedWordsCleaned || retiredDefaultsCleanupNeeded) saveLibrary(library);
  return library;
}

export function saveLibrary(library: LibraryState): void {
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(library));
    localStorage.removeItem(LEGACY_CATEGORY_KEY);
  } catch (error) {
    console.warn("保存整理信息失败：", error);
  }
}

/** 把整理信息写回对话对象，供列表、搜索和导出直接使用。 */
export function applyLibrary(conversations: DeepSeekConversation[], library: LibraryState): void {
  for (const conversation of conversations) {
    const meta = library.meta[conversation.sessionId];
    if (!meta) continue;
    if (meta.category) conversation.category = meta.category;
    if (meta.categories?.length) conversation.categories = [...meta.categories];
    else delete conversation.categories;
    if (meta.starred) conversation.starred = true;
    else delete conversation.starred;
    if (meta.tags?.length) conversation.tags = [...meta.tags];
    else delete conversation.tags;
  }
}

export function setLibraryMeta(
  library: LibraryState,
  sessionId: string,
  patch: Partial<LibraryMeta>,
): LibraryState {
  const current = library.meta[sessionId] ?? {};
  const next: LibraryMeta = { ...current, ...patch };
  if (next.category === "") delete next.category;
  if (next.categories) {
    const categories = Array.from(new Set(next.categories.map((item) => item.trim()).filter(Boolean)));
    if (categories.length) next.categories = categories;
    else delete next.categories;
  }
  if (next.starred === false) delete next.starred;
  if (next.tags) {
    const tags = Array.from(new Set(next.tags.map((tag) => tag.trim()).filter(Boolean)));
    if (tags.length) next.tags = tags;
    else delete next.tags;
  }
  if (Object.keys(next).length) library.meta[sessionId] = next;
  else delete library.meta[sessionId];
  return library;
}

export function addCustomCategory(library: LibraryState, name: string): string {
  const category = name.trim();
  if (!category) return "";
  if (!library.customCategories.includes(category)) library.customCategories.push(category);
  return category;
}

export function clearLibrary(): LibraryState {
  const library = createEmptyLibrary();
  try {
    localStorage.removeItem(LIBRARY_KEY);
    localStorage.removeItem(LEGACY_CATEGORY_KEY);
  } catch {
    // 忽略。
  }
  return library;
}

/** 所有标签及出现次数。 */
export function collectTags(library: LibraryState): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const meta of Object.values(library.meta)) {
    for (const tag of meta.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
}
