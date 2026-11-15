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

function excerptFor(conversation: UniversalConversation, queryTokens: Set<string>, maxChars = 3000): string {
  const messages = conversation.messages;
  let bestIndex = 0;
  let bestScore = -1;
  messages.forEach((message, index) => {
    const tokens = new Set(tokenize(message.content.slice(0, 6000)));
    let score = 0;
    for (const token of queryTokens) if (tokens.has(token)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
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
  for (const index of order) {
    const remaining = maxChars - total;
    if (remaining <= 60) break;
    const prefix = messages[index].role === "user" ? "用户" : "助手";
    const budget = Math.min(remaining, index === bestIndex ? 1200 : 500);
    const body = messages[index].content.slice(0, budget);
    const piece = `${prefix}：${body}`;
    parts.push(piece);
    total += piece.length + 2;
  }
  return parts.join("\n").slice(0, maxChars);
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
  const effectiveLimit = wantsEverything ? Math.max(limit, 10) : limit;
  const docs = conversations
    .filter((conversation) => conversation.id !== excludeConversationId && conversation.messages.length > 0)
    .map((conversation) => {
      const tokens = tokenize(documentText(conversation));
      const counts = new Map<string, number>();
      for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
      return { conversation, counts, length: Math.max(1, tokens.length) };
    });
  if (docs.length === 0) return [];

  const documentFrequency = new Map<string, number>();
  for (const doc of docs) {
    for (const token of queryTokens) {
      if (doc.counts.has(token)) documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    }
  }
  const idf = (token: string) => Math.log((docs.length + 1) / ((documentFrequency.get(token) ?? 0) + 1)) + 1;

  const ranked = docs
    .map((doc) => {
      let score = 0;
      for (const token of queryTokens) {
        const count = doc.counts.get(token) ?? 0;
        if (count > 0) score += count * idf(token);
      }
      // 用 sqrt(length) 归一化：长对话不再因为“词多”被压低分数。
      score = (score / Math.sqrt(doc.length)) * 100;
      if (tokenize(doc.conversation.title).some((token) => queryTokens.has(token))) score *= 1.35;
      const specificHits = specificTokens.reduce((total, token) => total + (doc.counts.has(token) ? 1 : 0), 0);
      return { ...doc, score, specificHits };
    })
    .filter((doc) => doc.score > 0)
    // 准入闸门：3 字词命中不够就整篇丢弃，绝不凑数。
    .filter((doc) => specificTokens.length === 0 || doc.specificHits >= requiredSpecific)
    .sort((a, b) => b.score - a.score);
  if (ranked.length === 0) return [];
  const bestScore = ranked[0].score;
  return ranked
    .filter((doc) => doc.score >= bestScore * RELATIVE_SCORE_FLOOR)
    .slice(0, effectiveLimit)
    .map((doc) => ({
      conversationId: doc.conversation.id,
      title: doc.conversation.title,
      snippet: excerptFor(doc.conversation, queryTokens),
      score: Number(doc.score.toFixed(3)),
    }))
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
    "1. 只要用到了某条材料，就在对应句子末尾用 [1]、[2] 这样的编号标注出处，编号必须与上面的条目一一对应；\n" +
    "2. 没用到的材料不要标注，也不要复述；\n" +
    "3. 编号只能来自上面给出的条目，不要编造不存在的编号。"
  );
}
