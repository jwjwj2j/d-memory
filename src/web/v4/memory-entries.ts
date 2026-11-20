/**
 * 长期记忆条目：用户手工维护的「常驻设定 / 关键词触发」材料。
 *
 * 借鉴世界书的激活与位置，不做向量检索、不做递归触发、不做概率。
 * 条目注入当轮 user 正文，不新增 system 消息，避免打碎历史前缀缓存。
 */
import type { MemoryEntry, MemoryEntryLogic, MemoryEntryPosition } from "./types";
import { codePointLength, sliceByCodePoints } from "./text-boundary";

/** 单轮所有条目正文的默认预算（按码点）。 */
export const MEMORY_ENTRY_BUDGET_CODE_POINTS = 2000;
const MAX_ENTRY_TITLE = 80;
const MAX_ENTRY_CONTENT = 4000;
const MAX_KEYS = 20;
const MAX_KEY_LENGTH = 40;

export interface SelectedMemoryEntries {
  before: MemoryEntry[];
  after: MemoryEntry[];
  /** 实际占用的正文码点数（含标题）。 */
  usedCodePoints: number;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function stringList(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,，、]/) : [];
  const keys: string[] = [];
  for (const item of raw) {
    const key = text(item);
    if (!key || codePointLength(key) > MAX_KEY_LENGTH) continue;
    if (!keys.includes(key)) keys.push(key);
    if (keys.length >= MAX_KEYS) break;
  }
  return keys;
}

function position(value: unknown): MemoryEntryPosition {
  return value === "after" ? "after" : "before";
}

function logic(value: unknown): MemoryEntryLogic {
  return value === "all" ? "all" : "any";
}

/** 只认已知字段；旧配置缺字段补默认，长度超限截断。 */
export function normalizeMemoryEntries(raw: unknown, now = Date.now()): MemoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const result: MemoryEntry[] = [];
  raw.forEach((item, index) => {
    if (!item || typeof item !== "object") return;
    const value = item as Partial<MemoryEntry>;
    const content = text(value.content);
    if (!content) return;
    const id = text(value.id) || `memory-${now.toString(36)}-${index}`;
    result.push({
      id,
      title: sliceByCodePoints(text(value.title) || "未命名记忆", MAX_ENTRY_TITLE),
      content: sliceByCodePoints(content, MAX_ENTRY_CONTENT),
      keys: stringList(value.keys),
      secondaryKeys: stringList(value.secondaryKeys),
      logic: logic(value.logic),
      constant: value.constant === true,
      position: position(value.position),
      enabled: value.enabled !== false,
      createdAt: Number.isFinite(value.createdAt) ? Number(value.createdAt) : now,
      updatedAt: Number.isFinite(value.updatedAt) ? Number(value.updatedAt) : now,
    });
  });
  return result;
}

function hitCount(textValue: string, keys: string[]): number {
  let count = 0;
  for (const key of keys) if (textValue.includes(key.toLowerCase())) count += 1;
  return count;
}

function matches(entry: MemoryEntry, query: string): { matched: boolean; score: number } {
  if (entry.constant) return { matched: true, score: 1000 };
  const primary = hitCount(query, entry.keys);
  if (entry.keys.length > 0 && primary === 0) return { matched: false, score: 0 };
  if (entry.keys.length === 0) return { matched: false, score: 0 };
  const secondary = entry.secondaryKeys ?? [];
  const secondaryHits = hitCount(query, secondary);
  if (secondary.length > 0) {
    if (entry.logic === "all" && secondaryHits < secondary.length) return { matched: false, score: 0 };
    if (entry.logic === "any" && secondaryHits === 0) return { matched: false, score: 0 };
  }
  return { matched: true, score: primary * 4 + secondaryHits };
}

/**
 * 选出本轮要注入的条目：常驻优先，其次关键词命中数，最后更新时间。
 * 总预算按「标题 + 正文」估算；单条放不下就按剩余预算截断，剩余太少直接丢弃。
 */
export function selectMemoryEntries(
  entries: MemoryEntry[],
  query: string,
  maxCodePoints = MEMORY_ENTRY_BUDGET_CODE_POINTS,
): SelectedMemoryEntries {
  const normalizedQuery = query.trim().toLowerCase();
  const candidates = entries
    .filter((entry) => entry.enabled && entry.content.trim())
    .map((entry) => ({ entry, ...matches(entry, normalizedQuery) }))
    .filter((item) => item.matched)
    .sort(
      (a, b) =>
        Number(b.entry.constant) - Number(a.entry.constant) ||
        b.score - a.score ||
        b.entry.updatedAt - a.entry.updatedAt,
    );

  const before: MemoryEntry[] = [];
  const after: MemoryEntry[] = [];
  let used = 0;
  for (const item of candidates) {
    const remaining = maxCodePoints - used;
    if (remaining < 40) break;
    const overhead = codePointLength(item.entry.title) + 10;
    const bodyBudget = Math.max(20, remaining - overhead);
    const body =
      codePointLength(item.entry.content) <= bodyBudget
        ? item.entry.content
        : `${sliceByCodePoints(item.entry.content, Math.max(1, bodyBudget - 1))}…`;
    const copy = { ...item.entry, content: body };
    used += overhead + codePointLength(body);
    if (copy.position === "after") after.push(copy);
    else before.push(copy);
  }
  return { before, after, usedCodePoints: used };
}

function formatEntries(entries: MemoryEntry[], label: string): string {
  if (entries.length === 0) return "";
  return `${label}\n${entries
    .map((entry, index) => `[长期记忆 ${index + 1}]《${entry.title}》\n${entry.content}`)
    .join("\n\n")}`;
}

/** 提问前的常驻/命中材料。 */
export function buildMemoryEntriesBefore(entries: MemoryEntry[]): string {
  return formatEntries(entries, "【长期记忆条目】");
}

/** 提问后的材料：用于用户希望「先看问题、再补背景」的条目。 */
export function buildMemoryEntriesAfter(entries: MemoryEntry[]): string {
  return formatEntries(entries, "【补充长期记忆】");
}
