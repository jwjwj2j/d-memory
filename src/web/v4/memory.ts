import type { MemoryReference, UniversalConversation } from "./types";

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "you", "are", "was", "were",
  "的", "了", "是", "在", "我", "你", "他", "她", "它", "我们", "你们", "他们",
  "一个", "这个", "那个", "什么", "怎么", "如何", "可以", "需要", "以及", "还是",
  "就是", "因为", "所以", "但是", "如果", "已经", "进行", "通过", "关于", "对于",
]);

function tokenize(text: string): string[] {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/https?:\/\/\S+/gi, " ")
    .toLowerCase();
  const tokens: string[] = [];
  for (const word of cleaned.match(/[a-z][a-z0-9_-]{1,}/g) ?? []) {
    if (!STOP_WORDS.has(word) && word.length >= 2) tokens.push(word);
  }
  for (const run of cleaned.match(/[\u4e00-\u9fff]{2,}/g) ?? []) {
    for (let size = 2; size <= 3; size += 1) {
      for (let index = 0; index + size <= run.length; index += 1) {
        const token = run.slice(index, index + size);
        if (!STOP_WORDS.has(token)) tokens.push(token);
      }
    }
  }
  return tokens;
}

function documentText(conversation: UniversalConversation): string {
  // 2026-10-30：原先截断 24k 字符会把长对话的后半段整段丢掉（「检索不到」的主因之一）。
  return `${conversation.title}\n${conversation.messages
    .map((message) => message.content)
    .join("\n")}`.slice(0, 200_000);
}

type DocumentIndex = {
  /** id:updatedAt，用于判断缓存是否过期 */
  key: string;
  counts: Map<string, number>;
  length: number;
  titleTokens: Set<string>;
  /** 片段定位用的按条分词缓存，只有进入 top-N 的文档才会被填充 */
  messageTokens: Map<number, Set<string>>;
};

/** 分词结果按对话缓存：检索不再每次都把整库重新切 2/3-gram。 */
const INDEX_CACHE = new Map<string, DocumentIndex>();
/** 缓存总量上限（按 token 数估算）：超过就整体清空，避免大库把内存吃满。 */
const MAX_CACHED_TOKENS = 2_000_000;
let cachedTokenCount = 0;

function indexKeyOf(conversation: UniversalConversation): string {
  return `${conversation.id}:${conversation.updatedAt}`;
}

function indexOf(conversation: UniversalConversation): DocumentIndex {
  const key = indexKeyOf(conversation);
  const cached = INDEX_CACHE.get(conversation.id);
  if (cached && cached.key === key) return cached;
  const tokens = tokenize(documentText(conversation));
  // 先算再决定是否缓存：超大库宁可退回「每次现算」，也不要吃掉几百 MB 内存。
  if (cachedTokenCount + tokens.length > MAX_CACHED_TOKENS) {
    INDEX_CACHE.clear();
    cachedTokenCount = 0;
  }
  const counts = new Map<string, number>();
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
  const index: DocumentIndex = {
    key,
    counts,
    length: Math.max(1, tokens.length),
    titleTokens: new Set(tokenize(conversation.title)),
    messageTokens: new Map(),
  };
  INDEX_CACHE.set(conversation.id, index);
  cachedTokenCount += tokens.length;
  return index;
}

function messageTokensOf(index: DocumentIndex, content: string, position: number): Set<string> {
  const cached = index.messageTokens.get(position);
  if (cached) return cached;
  const tokens = new Set(tokenize(content.slice(0, 6000)));
  index.messageTokens.set(position, tokens);
  return tokens;
}

/** 导入 / 删除 / 外部改动后手动清空，避免缓存与数据不一致。 */
export function resetMemoryIndexCache(): void {
  INDEX_CACHE.clear();
  cachedTokenCount = 0;
}

/** 卡片片段的默认长度（按 Unicode 码点计）。 */
export const CARD_SNIPPET_CODE_POINTS = 240;

/**
 * 生成「命中居中」的紧凑片段：空白折叠、按码点截断、只有真的截断才加省略号。
 * 用于搜索卡片与记忆来源卡；注入模型的材料仍用 excerptFor 的长片段。
 */
export function compactSnippet(
  text: string,
  queryTokens: Iterable<string>,
  maxCodePoints = CARD_SNIPPET_CODE_POINTS,
): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized || maxCodePoints <= 0) return "";
  const chars = Array.from(normalized);
  if (chars.length <= maxCodePoints) return normalized;

  const lower = normalized.toLowerCase();
  let marker = -1;
  for (const token of queryTokens) {
    const needle = token.toLowerCase();
    if (!needle) continue;
    const at = lower.indexOf(needle);
    if (at < 0) continue;
    const codepointIndex = Array.from(normalized.slice(0, at)).length;
    if (marker < 0 || codepointIndex < marker) marker = codepointIndex;
  }

  // 先按近似位置开窗，再按「省略号也占位」收紧；上限极小时放弃省略号，避免超长。
  const headWindow = Math.floor(maxCodePoints / 3);
  let start = marker > 0 ? Math.max(0, Math.min(marker - headWindow, chars.length - 1)) : 0;
  let end = Math.min(chars.length, start + maxCodePoints);
  const head = start > 0 ? "…" : "";
  const tail = end < chars.length ? "…" : "";
  const bodyBudget = maxCodePoints - head.length - tail.length;
  if (bodyBudget < 1) return chars.slice(0, maxCodePoints).join("");
  end = Math.min(chars.length, start + bodyBudget);
  const body = chars.slice(start, end).join("");
  return `${start > 0 ? "…" : ""}${body}${end < chars.length ? "…" : ""}`;
}

function excerptFor(
  conversation: UniversalConversation,
  queryTokens: Set<string>,
  index: DocumentIndex,
  maxChars = 3000,
): { snippet: string; cardSnippet: string; messageIndex: number } {
  const messages = conversation.messages;
  let bestIndex = 0;
  let bestScore = -1;
  messages.forEach((message, position) => {
    const tokens = messageTokensOf(index, message.content, position);
    let score = 0;
    for (const token of queryTokens) if (tokens.has(token)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = position;
    }
  });
  const parts: string[] = [];
  let total = 0;
  // 命中消息必须进片段；前后各带 2 条上下文，每条裁剪到合理长度，
  // 避免最长的那条（可能是几万字的 filler）把整个预算吃光。
  const order: number[] = [bestIndex];
  for (let offset = 1; offset <= 2; offset += 1) {
    if (bestIndex - offset >= 0) order.unshift(bestIndex - offset);
    if (bestIndex + offset < messages.length) order.push(bestIndex + offset);
  }
  for (const position of order) {
    const remaining = maxChars - total;
    if (remaining <= 60) break;
    const prefix = messages[position].role === "user" ? "用户" : "助手";
    const budget = Math.min(remaining, position === bestIndex ? 1200 : 500);
    const body = messages[position].content.slice(0, budget);
    const piece = `${prefix}：${body}`;
    parts.push(piece);
    total += piece.length + 2;
  }
  return {
    snippet: parts.join("\n").slice(0, maxChars),
    cardSnippet: compactSnippet(messages[bestIndex]?.content ?? "", queryTokens),
    messageIndex: bestIndex,
  };
}

/** 提问里的“功能词”，出现在每句话里却对检索没有区分度。 */
const QUERY_STOPWORDS = new Set([
  "搜索",
  "查找",
  "查询",
  "关于",
  "全部",
  "所有",
  "对话",
  "记录",
  "记忆",
  "内容",
  "一下",
  "帮我",
  "告诉",
  "请问",
  "什么",
  "哪些",
  "怎么",
  "如何",
  "我的",
  "我们",
]);

/**
 * 相关度闸门（防止「只要字面重叠就凑数」）：
 * - 只用 3 字词做准入判断，2 字词太容易偶然命中（如「问题」「搜索」）；
 * - 命中不足的对话直接丢弃，既不渲染卡片也不发给 API；
 * - 排序后再砍掉明显低于最佳结果的尾巴。
 */
const MIN_SPECIFIC_HITS = 2;
const RELATIVE_SCORE_FLOOR = 0.3;
/**
 * 绝对阈值用「长度归一之前的加权命中量」，不能用归一后的 score：
 * score 会被 sqrt(长度) 除一次，同样相关的 10 万字长对话分数只有短对话的几十分之一，
 * 卡在 score 上会把正常召回也一起丢掉（长对话回归测试即为此）。
 * 2 = 至少两次带权命中，挡掉「单个 2 字词偶然重叠」这种凑数来源。
 */
const MIN_ABSOLUTE_WEIGHT = 2;
/** 宁可只引用 1 篇，也不拿第 5、6 篇凑数。 */
const MAX_REFERENCES = 4;

/**
 * 本地轻量 TF-IDF 检索：不依赖网络，按查询词对历史对话排序，
 * 返回最相关的若干篇对话片段。用于“挂载历史记忆”。
 */
export function retrieveMemory(
  query: string,
  conversations: UniversalConversation[],
  excludeConversationId: string | undefined,
  limit = 6,
): MemoryReference[] {
  const wantsEverything = /全部|所有|每一条|所有的/.test(query);
  const rawTokens = tokenize(query).filter((token) => !QUERY_STOPWORDS.has(token));
  const queryTokens = new Set(rawTokens.length > 0 ? rawTokens : tokenize(query));
  if (queryTokens.size === 0) return [];
  const specificTokens = [...queryTokens].filter((token) => token.length >= 3);
  const requiredSpecific = Math.min(MIN_SPECIFIC_HITS, specificTokens.length);
  const effectiveLimit = wantsEverything ? Math.max(limit, 10) : Math.min(limit, MAX_REFERENCES);
  const docs = conversations
    .filter((conversation) => conversation.id !== excludeConversationId && conversation.messages.length > 0)
    .map((conversation) => ({ conversation, index: indexOf(conversation) }));
  if (docs.length === 0) return [];

  // 已删除对话的缓存要跟着走，否则导入/删除循环会把内存越堆越大。
  const liveIds = new Set(conversations.map((conversation) => conversation.id));
  for (const cachedId of [...INDEX_CACHE.keys()]) {
    if (!liveIds.has(cachedId)) {
      const cached = INDEX_CACHE.get(cachedId);
      if (cached) cachedTokenCount = Math.max(0, cachedTokenCount - cached.length);
      INDEX_CACHE.delete(cachedId);
    }
  }

  const documentFrequency = new Map<string, number>();
  for (const doc of docs) {
    for (const token of queryTokens) {
      if (doc.index.counts.has(token)) documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    }
  }
  const idf = (token: string) => Math.log((docs.length + 1) / ((documentFrequency.get(token) ?? 0) + 1)) + 1;

  const ranked = docs
    .map((doc) => {
      let weight = 0;
      for (const token of queryTokens) {
        const count = doc.index.counts.get(token) ?? 0;
        if (count > 0) weight += count * idf(token);
      }
      // 用 sqrt(length) 归一化：长对话不再因为“词多”被压低分数。
      let score = (weight / Math.sqrt(doc.index.length)) * 100;
      for (const token of queryTokens) {
        if (doc.index.titleTokens.has(token)) {
          score *= 1.35;
          break;
        }
      }
      const specificHits = specificTokens.reduce((total, token) => total + (doc.index.counts.has(token) ? 1 : 0), 0);
      return { ...doc, weight, score, specificHits };
    })
    .filter((doc) => doc.score > 0)
    // 准入闸门：加权命中量不足（偶然重叠）直接丢弃，绝不凑数。
    .filter((doc) => doc.weight >= MIN_ABSOLUTE_WEIGHT)
    // 准入闸门：3 字词命中不够就整篇丢弃，绝不凑数。
    .filter((doc) => specificTokens.length === 0 || doc.specificHits >= requiredSpecific)
    .sort((a, b) => b.score - a.score || a.conversation.id.localeCompare(b.conversation.id));
  if (ranked.length === 0) return [];
  const bestScore = ranked[0].score;
  return ranked
    // 相对阈值砍尾巴：低于最佳结果 30% 的一律不引用。
    .filter((doc) => doc.score >= bestScore * RELATIVE_SCORE_FLOOR)
    .slice(0, effectiveLimit)
    .map((doc) => {
      const excerpt = excerptFor(doc.conversation, queryTokens, doc.index);
      return {
        conversationId: doc.conversation.id,
        title: doc.conversation.title,
        snippet: excerpt.snippet,
        cardSnippet: excerpt.cardSnippet,
        messageIndex: excerpt.messageIndex,
        score: Number(doc.score.toFixed(3)),
      };
    })
    .filter((ref) => ref.snippet.trim().length > 0);
}

export function buildMemorySystemPrompt(refs: MemoryReference[]): string {
  if (refs.length === 0) return "";
  const material = refs
    .map((ref, index) => `[记忆 ${index + 1}]《${ref.title}》\n${ref.snippet}`)
    .join("\n\n");
  return (
    "你拥有用户的本地历史记忆。下面是从用户过去记录中检索出的参考材料，" +
    "它们可能相关，也可能不完整。请优先利用这些材料保持连续性；如果材料与问题无关，不要强行引用或编造。\n\n" +
    `参考以下我过去的记录：\n${material}\n\n` +
    "回答要求：\n" +
    "1. 需要用到某条材料时，把它当作已知背景自然地写进回答，不要输出 [1]、[2] 这类编号或角标；\n" +
    "2. 没用到的材料不要标注，也不要复述；\n" +
    "3. 不要编造材料之外的事实。"
  );
}
