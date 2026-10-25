/**
 * 关键词提取：segmentit 纯 JS 分词 + 词性过滤 + 对话级 TF-IDF。
 * segmentit 的词典内联在 JS 里，不依赖任何 .wasm 或远程资源，file:// 可直接运行。
 */
import { Segment, enPOSTag, useDefault } from "segmentit";

export interface KeywordStat {
  /** 关键词本身（中文词组/英文小写） */
  word: string;
  /**
   * TF-IDF 分数：
   * 每篇对话 TF = min(本文出现次数, 3) / 本文档总词数，
   * IDF = log((总对话数 + 1) / (包含该词的对话数 + 1)) + 1，
   * score = Σ TF × IDF × 100。
   */
  score: number;
  /** 原始出现次数 */
  count: number;
  /** 其中来自用户消息的次数 */
  userCount: number;
  /** 包含该词的对话数 */
  docCount?: number;
  /** 聚合后的归一化词频（Σ 每篇对话的 TF） */
  tf?: number;
  /** 该词的 IDF 值 */
  idf?: number;
  /** 用户自定义保护词：始终排在最前，即使没有出现 */
  pinned?: boolean;
}

export interface KeywordOptions {
  /** 返回的最大关键词数量 */
  maxKeywords?: number;
  /** 扫描字符预算，先用户消息后助手消息，默认 15 万 */
  maxCharacters?: number;
  /**
   * 兼容旧调用；默认不再按长度过滤英文词。
   * 只有显式传入大于 1 的值时才生效。
   */
  minWordLength?: number;
  /** 是否扫描助手消息，默认 false：只从标题和用户提问中提取。 */
  includeAssistant?: boolean;
  /** 用户自定义保护词，强制置顶。 */
  protectedWords?: string[];
  /** 强制屏蔽词，命中后无论次数多少都从结果中剔除（优先级高于保护词）。 */
  blockedWords?: string[];
  /**
   * 平台隔离：只统计该平台的对话；不传或传 "all" 时统计全部平台。
   * DeepSeek 官方导出没有平台字段，缺省视为 "deepseek"。
   */
  platform?: string;
}

/** segmentit 纯 JS 单例：词典内联，无 wasm、无远程请求，file:// 可用。 */
const SEGMENTER = useDefault(new Segment());

/**
 * segmentit 的 enPOSTag 把专名细分到 nr/ns/nt，把英文标成 nx。
 * 这里按用户要求保留名词（n）、动名词（vn）、专名（nz 及其 nr/ns/nt 子类）
 * 和英文（nx；部分词典会直接给 eng）。
 */
const ALLOWED_POS = new Set(["n", "vn", "nz", "nr", "ns", "nt", "nx", "eng"]);

/** 同一个词在单篇对话内的有效计数上限，防止超长对话刷分。 */
const TF_CAP_PER_DOCUMENT = 3;
/** 按产品公式放大分数：TF × IDF × 100。 */
const SCORE_SCALE = 100;

const ZH_STOPWORDS = new Set([
  "代码",
  "代码块",
  "报错",
  "运行",
  "问题",
  "好的",
  "可以",
  "谢谢",
  "请问",
  "帮我",
  "帮忙",
  "如何",
  "什么",
  "怎么",
  "为什么",
  "一个",
  "这个",
  "那个",
  "我们",
  "你们",
  "他们",
  "自己",
  "现在",
  "已经",
  "因为",
  "所以",
  "但是",
  "如果",
  "就是",
  "不是",
  "没有",
  "还是",
  "这样",
  "那样",
  "然后",
  "以及",
  "还有",
  "需要",
  "使用",
  "进行",
  "通过",
  "相关",
  "内容",
  "方法",
  "时候",
  "可能",
  "应该",
  "一些",
  "这些",
  "那些",
  "一下",
  "之后",
  "之前",
  "其中",
  "对于",
  "关于",
  "由于",
  "并且",
  "或者",
  "不过",
  "只是",
  "其实",
  "真的",
  "非常",
  "比较",
  "这么",
  "那么",
  "这里",
  "那里",
  "希望",
  "是否",
  "能否",
  "一般",
  "目前",
  "同时",
  "以及",
  "还有",
  "一下",
  "我的",
  "你的",
  "他的",
  "她的",
  "它的",
  "这个",
  "那个",
  "哪个",
  "哪些",
  "这种",
  "那种",
  "所有",
  "部分",
  "东西",
  "事情",
  "方式",
  "情况",
  "方面",
  "地方",
  "时间",
  "时候",
  "今天",
  "现在",
  "最近",
  "然后",
  "接着",
  "另外",
  "此外",
  "首先",
  "其次",
  "最后",
  "总之",
]);

const EN_STOPWORDS = new Set([
  // 代码/逻辑废话，用户明确要求过滤的词
  "is",
  "to",
  "in",
  "of",
  "on",
  "at",
  "by",
  "or",
  "as",
  "be",
  "do",
  "if",
  "else",
  "true",
  "false",
  "null",
  "undefined",
  "error",
  "file",
  "line",
  "var",
  "let",
  "const",
  "def",
  "return",
  "py",
  "node",
  "a",
  "an",
  "i",
  "it",
  "its",
  // 单字母不是技术名词；中文/英文正文里常混入排版残留
  "b",
  "c",
  "d",
  "e",
  "f",
  "g",
  "h",
  "j",
  "k",
  "l",
  "m",
  "n",
  "o",
  "p",
  "q",
  "r",
  "s",
  "t",
  "u",
  "v",
  "w",
  "x",
  "y",
  "z",
  "the",
  "and",
  "for",
  "with",
  "this",
  "that",
  "from",
  "have",
  "has",
  "had",
  "are",
  "was",
  "were",
  "you",
  "your",
  "not",
  "but",
  "can",
  "will",
  "would",
  "should",
  "could",
  "about",
  "into",
  "than",
  "then",
  "them",
  "they",
  "there",
  "here",
  "what",
  "when",
  "where",
  "which",
  "who",
  "how",
  "why",
  "all",
  "any",
  "our",
  "use",
  "using",
  "used",
  "code",
  "please",
  "thanks",
  "thank",
  "hello",
  "also",
  "just",
  "very",
  "more",
  "most",
  "some",
  "such",
  "only",
  "like",
  "make",
  "made",
  "get",
  "got",
  "one",
  "two",
  "new",
  "may",
  "might",
  "must",
  "shall",
  "does",
  "did",
  "done",
  "been",
  "being",
  "因为",
  "所以",
  // 常见日志/代码关键词：用户粘贴堆栈或源码时反复出现，但几乎没有「记忆点」价值
  "execute",
  "executed",
  "executing",
  "stdlib",
  "debug",
  "operation",
  "operations",
  "build",
  "building",
  "cache",
  "propname",
  "featurename",
  "jetified",
  "extras",
  "completed",
  "completing",
  "task",
  "tasks",
  "register",
  "syntax",
  "base",
  "updates",
  "source",
  "call",
  "calls",
  "jar",
  "manager",
  "root",
  "sudo",
  "yum",
  "px",
  "param",
  "params",
  "argument",
  "arguments",
  "method",
  "methods",
  "object",
  "objects",
  "instance",
  "instances",
  "class",
  "classes",
  "function",
  "functions",
  "variable",
  "variables",
  "import",
  "package",
  "public",
  "private",
  "protected",
  "static",
  "void",
  "string",
  "boolean",
  "boolean",
  "return",
  "throws",
  "catch",
  "finally",
  "console",
  "println",
  "system",
  "main",
  "cmd",
  "command",
  "commands",
  // 编程语言关键字/标准库噪声（保留 docker/kotlin/openclaw 这类技术产品名）
  "int",
  "integer",
  "char",
  "float",
  "double",
  "bool",
  "struct",
  "enum",
  "union",
  "template",
  "typename",
  "namespace",
  "using",
  "auto",
  "goto",
  "switch",
  "case",
  "default",
  "break",
  "continue",
  "else",
  "elif",
  "then",
  "fi",
  "done",
  "echo",
  "export",
  "alias",
  "end",
  "id",
  "data",
  "include",
  "define",
  "printf",
  "fprintf",
  "sprintf",
  "scanf",
  "scroll",
  "scanner",
  "uni",
  "os",
  "ms",
  "stdio",
  "iostream",
  "argv",
  "argc",
  "args",
  "nil",
  "none",
  "undefined",
  "null",
  "true",
  "false",
]);

/** 去掉代码块、行内代码、URL、HTML、Markdown 图片/链接语法、终端/代码变量串，保留自然语言。 */
export function cleanKeywordText(input: string): string {
  let text = input;
  // 围栏代码块（``` 与 ~~~），未闭合时一直剥到文本末尾
  text = text.replace(/```[\s\S]*?(?:```|$)/g, " ");
  text = text.replace(/~~~[\s\S]*?(?:~~~|$)/g, " ");
  // 行内代码
  text = text.replace(/`[^`\n]*`/g, " ");
  // URL 与裸域名
  text = text.replace(/https?:\/\/[^\s)）\]】>]+/gi, " ");
  text = text.replace(/www\.[^\s)）\]】>]+/gi, " ");
  // 终端 / shell 痕迹：shebang、root@users、user@host:~$、纯提示符行
  // 注意不要用 # 开头，否则会把 Markdown 标题整行去掉。
  text = text.replace(/^#!.*$/gm, " ");
  text = text.replace(/^\s*(?:[$>]\s+|\S+@\S+[:~][^\n]*).*$/gm, " ");
  // 紧凑的非自然语言串：email/账号形式、含 @ ~ \ 的路径或命令参数
  text = text.replace(/\b[A-Za-z0-9._-]+@[A-Za-z0-9._-]+\b/g, " ");
  text = text.replace(/\b[A-Za-z]:\\[^\s]+/g, " ");
  text = text.replace(/(?:^|\s)~?\/[\w.-]+(?:\/[\w.-]+)+/g, " ");
  text = text.replace(/\S*[~\\]\S*/g, " ");
  // 连续 3 个以上英文标点/终端装饰（如 !!!、###、&&&）
  text = text.replace(/[!#$%&*+<=>?@^_|~]{3,}/g, " ");
  // 代码变量特征：无空格的连续英文串里含 . _ ( ) = ;
  text = text.replace(
    /\b[A-Za-z][A-Za-z0-9]*(?:[._][A-Za-z0-9]+|\(\)|[=;])[A-Za-z0-9._()=;]*/g,
    " ",
  );
  // 超过 20 个字母的纯英文串
  text = text.replace(/\b[A-Za-z]{21,}\b/g, " ");
  // Markdown 图片/链接，保留替代文字
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1 ");
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1 ");
  // HTML 标签
  text = text.replace(/<[^>]{1,200}>/g, " ");
  // 引用编号 citation:12
  text = text.replace(/citation:\d+/gi, " ");
  // 其余标点、符号、制表符统一成空格，保留字母/数字/汉字
  text = text.replace(/[^\p{L}\p{N}\s]+/gu, " ");
  return text.replace(/\s+/g, " ").trim();
}

function isChineseToken(token: string): boolean {
  return /^[\u3400-\u9fff]+$/.test(token);
}

function normalizeWord(word: string): string {
  return word.trim().toLowerCase().replace(/\s+/g, " ");
}

interface MutableDocument {
  /** 每个词在本文档中的原始出现次数（用于显示 count）。 */
  raw: Map<string, number>;
  /** 每个词在本文档中来自用户消息的次数。 */
  user: Map<string, number>;
  /** 本文档参与统计的总词数（分母，用于归一化 TF）。 */
  totalTerms: number;
}

interface AggregateTerm {
  word: string;
  /** Σ 每篇对话的 min(出现次数, 3) / 该篇总词数。 */
  tf: number;
  count: number;
  userCount: number;
  docCount: number;
  pinned?: boolean;
}

function emptyDocument(): MutableDocument {
  return { raw: new Map(), user: new Map(), totalTerms: 0 };
}

/**
 * 单篇对话内累计一个 token。
 * - blockedWords 最高优先级，命中即丢弃；
 * - protectedWords 绕过词性/停用词/长度限制；
 * - 其他 token 必须通过 segmentit 词性过滤。
 */
function addToken(
  document: MutableDocument,
  token: { w: string; p?: number },
  user: boolean,
  protectedWords: Set<string>,
  blockedWords: Set<string>,
): void {
  const word = normalizeWord(token.w);
  if (!word) return;

  // 分母统计文档中的全部词，包括随后被词性/停用词过滤掉的词，
  // 这样 TF 才真正是“该词次数 / 本文档总词数”。
  document.totalTerms += 1;

  if (blockedWords.has(word)) return;

  const pinned = protectedWords.has(word);
  if (!pinned) {
    const pos = enPOSTag(token.p);
    if (!ALLOWED_POS.has(pos)) return;

    if (isChineseToken(word)) {
      // 单字名词（多为切词碎片）不作为关键词；保护词不受此限制。
      if (Array.from(word).length < 2) return;
      if (ZH_STOPWORDS.has(word)) return;
    } else {
      // 英文：只排除纯数字、代码变量特征和明确停用词；不按长度/驼峰过滤。
      if (!/[a-z]/.test(word)) return;
      if (word.length < 2 || word.length > 20) return;
      if (/[._()=;]/.test(word)) return;
      if (EN_STOPWORDS.has(word)) return;
    }
  }

  document.raw.set(word, (document.raw.get(word) ?? 0) + 1);
  if (user) document.user.set(word, (document.user.get(word) ?? 0) + 1);
}

/**
 * 关键词提取：segmentit 分词 + 词性过滤 + 对话级 TF-IDF。
 *
 * 每篇对话是一个文档：
 * - TF = min(该词在本文档出现次数, 3) / 本文档总词数；
 * - IDF = log((总对话数 + 1) / (包含该词的对话数 + 1)) + 1；
 * - score = Σ TF × IDF × 100。
 */
export function extractKeywords(
  conversations: Array<{
    title?: string;
    platform?: string;
    messages: Array<{ role: string; content: string; thinking?: string }>;
  }>,
  options: KeywordOptions = {},
): KeywordStat[] {
  // 平台隔离：显式传入具体平台时过滤；否则统计全部平台。
  const platform = options.platform;
  if (platform && platform !== "all") {
    conversations = conversations.filter((conversation) => (conversation.platform ?? "deepseek") === platform);
  }
  const maxKeywords = options.maxKeywords ?? 40;
  const maxCharacters = options.maxCharacters ?? 150_000;
  const includeAssistant = options.includeAssistant === true;
  const protectedWords = Array.from(
    new Set((options.protectedWords ?? []).map(normalizeWord).filter(Boolean)),
  );
  const blockedWords = new Set(
    (options.blockedWords ?? []).map(normalizeWord).filter(Boolean),
  );
  const protectedSet = new Set(protectedWords.filter((word) => !blockedWords.has(word)));
  const protectedOrder = new Map(protectedWords.map((word, index) => [word, index]));
  const documents = conversations.map(() => emptyDocument());
  // 按对话分配字符预算：优先保证每篇对话的标题和第一条用户消息都能进入统计，
  // 而不是把全部预算都花在最近几篇超长对话上。
  const perDocumentBudget = Math.max(
    80,
    Math.min(4_000, Math.floor(maxCharacters / Math.max(conversations.length, 1))),
  );

  const scan = (
    document: MutableDocument,
    raw: string,
    user: boolean,
    used: { characters: number },
  ): void => {
    if (!raw) return;
    const remaining = perDocumentBudget - used.characters;
    if (remaining <= 0) return;
    const cleaned = cleanKeywordText(raw);
    if (!cleaned) return;
    const text = cleaned.length > remaining ? cleaned.slice(0, remaining) : cleaned;
    used.characters += text.length;
    const tokens = SEGMENTER.doSegment(text, { stripPunctuation: true });
    for (const token of tokens) {
      addToken(document, token, user, protectedSet, blockedWords);
    }
  };

  // 第一遍：标题 + 用户消息。保证每篇对话的提问优先进入统计。
  conversations.forEach((conversation, index) => {
    const document = documents[index];
    const used = { characters: 0 };
    if (conversation.title) scan(document, conversation.title, false, used);
    for (const message of conversation.messages) {
      if (used.characters >= perDocumentBudget) break;
      if (message.role === "user") scan(document, message.content, true, used);
    }
  });
  // 第二遍：可选扫描助手正文/思考过程。
  if (includeAssistant) {
    conversations.forEach((conversation, index) => {
      const document = documents[index];
      const used = { characters: 0 };
      for (const message of conversation.messages) {
        if (used.characters >= perDocumentBudget) break;
        if (message.role === "user") continue;
        scan(document, message.content, false, used);
        if (message.thinking) scan(document, message.thinking, false, used);
      }
    });
  }

  const aggregate = new Map<string, AggregateTerm>();
  for (const document of documents) {
    if (document.raw.size === 0) continue;
    const denominator = Math.max(document.totalTerms, 1);
    for (const [word, count] of document.raw) {
      const entry = aggregate.get(word) ?? {
        word,
        tf: 0,
        count: 0,
        userCount: 0,
        docCount: 0,
      };
      // 单篇内封顶 3 次，再除以本篇总词数，长对话不会靠重复词霸榜。
      entry.tf += Math.min(count, TF_CAP_PER_DOCUMENT) / denominator;
      entry.count += count;
      entry.docCount += 1;
      entry.userCount += document.user.get(word) ?? 0;
      aggregate.set(word, entry);
    }
  }

  // 保护词始终出现；被屏蔽的保护词不显示。
  // 另外在全文里单独扫描一次：保护词不受字符预算/词性/清洗规则影响。
  const escapeRegExp = (value: string): string =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const word of protectedSet) {
    let rawCount = 0;
    let userCount = 0;
    let docCount = 0;
    let tf = 0;
    const pattern = new RegExp(escapeRegExp(word), "gi");
    conversations.forEach((conversation, index) => {
      let hits = 0;
      const scanRaw = (text: string, user: boolean): void => {
        const matches = text.match(pattern)?.length ?? 0;
        hits += matches;
        if (user) userCount += matches;
      };
      if (conversation.title) scanRaw(conversation.title, false);
      for (const message of conversation.messages) {
        if (message.role === "user") scanRaw(message.content, true);
        else if (includeAssistant) scanRaw(message.content, false);
      }
      if (hits > 0) {
        const effective = Math.min(hits, TF_CAP_PER_DOCUMENT);
        const denominator = Math.max(
          documents[index].totalTerms,
          effective,
          1,
        );
        tf += effective / denominator;
        rawCount += hits;
        docCount += 1;
      }
    });
    const entry = aggregate.get(word);
    if (entry) {
      entry.pinned = true;
      entry.tf = Math.max(entry.tf, tf);
      entry.count = Math.max(entry.count, rawCount);
      entry.userCount = Math.max(entry.userCount, userCount);
      entry.docCount = Math.max(entry.docCount, docCount);
    } else {
      aggregate.set(word, {
        word,
        tf,
        count: rawCount,
        userCount,
        docCount,
        pinned: true,
      });
    }
  }

  const totalDocuments = conversations.length;
  const entries = Array.from(aggregate.values()).map((entry) => {
    const idf =
      totalDocuments > 0
        ? Math.log((totalDocuments + 1) / (entry.docCount + 1)) + 1
        : 1;
    const tf = entry.tf;
    return {
      word: entry.word,
      score: Number((tf * idf * SCORE_SCALE).toFixed(2)),
      count: entry.count,
      userCount: entry.userCount,
      docCount: entry.docCount,
      tf: Number(tf.toFixed(4)),
      idf: Number(idf.toFixed(4)),
      ...(entry.pinned ? { pinned: true } : {}),
    } satisfies KeywordStat;
  });

  const pinnedEntries = entries
    .filter((entry) => entry.pinned)
    .sort(
      (left, right) =>
        (protectedOrder.get(left.word) ?? 0) - (protectedOrder.get(right.word) ?? 0),
    );
  const normalEntries = entries
    .filter((entry) => !entry.pinned)
    .sort(
      (left, right) =>
        right.score - left.score ||
        right.docCount - left.docCount ||
        right.count - left.count ||
        left.word.localeCompare(right.word, "zh-CN"),
    );
  const limit = Math.max(maxKeywords, pinnedEntries.length);
  return [...pinnedEntries, ...normalEntries].slice(0, limit);
}
