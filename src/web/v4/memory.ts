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
  return `${conversation.title}\n${conversation.messages
    .map((message) => message.content)
    .join("\n")}`.slice(0, 24_000);
}

function excerptFor(conversation: UniversalConversation, queryTokens: Set<string>, maxChars = 2000): string {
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
  for (let index = Math.max(0, bestIndex - 1); index < messages.length && total < maxChars; index += 1) {
    const prefix = messages[index].role === "user" ? "用户" : "助手";
    const piece = `${prefix}：${messages[index].content}`;
    if (total + piece.length > maxChars && parts.length > 0) break;
    parts.push(piece);
    total += piece.length + 2;
  }
  return parts.join("\n").slice(0, maxChars);
}

/**
 * 本地轻量 TF-IDF 检索：不依赖网络，按查询词对历史对话排序，
 * 返回最相关的 1–2 篇对话片段。用于“挂载历史记忆”。
 */
export function retrieveMemory(
  query: string,
  conversations: UniversalConversation[],
  excludeConversationId: string | undefined,
  limit = 2,
): MemoryReference[] {
  const queryTokens = new Set(tokenize(query));
  if (queryTokens.size === 0) return [];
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

  return docs
    .map((doc) => {
      let score = 0;
      for (const token of queryTokens) {
        const count = doc.counts.get(token) ?? 0;
        if (count > 0) score += (count / doc.length) * idf(token) * 1000;
      }
      if (tokenize(doc.conversation.title).some((token) => queryTokens.has(token))) score *= 1.35;
      return { ...doc, score };
    })
    .filter((doc) => doc.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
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
    "回答时自然衔接，不必逐条复述参考材料。"
  );
}
