import { describe, expect, it } from "vitest";
import { cleanKeywordText, extractKeywords } from "../src/web/keywords";
import type { DeepSeekConversation } from "../src/types";

function conversation(
  id: string,
  title: string,
  userText: string,
  assistantText: string,
): DeepSeekConversation {
  return {
    sessionId: id,
    title,
    createdAt: 1,
    updatedAt: 1,
    messages: [
      { role: "user", content: userText },
      { role: "assistant", content: assistantText },
    ],
  };
}

describe("cleanKeywordText", () => {
  it("剔除代码块、行内代码、URL 和 Markdown 链接", () => {
    const cleaned = cleanKeywordText(
      "请分析这段代码：\n```js\nconst foo = 1;\n```\n参考 https://example.com/a?b=1 ，行内 `bar()` 也要去掉。",
    );
    expect(cleaned).not.toContain("const foo");
    expect(cleaned).not.toContain("bar()");
    expect(cleaned).not.toContain("https://");
    expect(cleaned).toContain("分析");
  });
});

describe("extractKeywords", () => {
  it("过滤停用词并优先提取用户消息中的中文词组", () => {
    const conversations = [
      conversation(
        "a",
        "学习计划",
        "请帮我制定一个量子计算的学习计划，代码部分可以稍后再说。",
        "好的，可以从线性代数开始，再看量子计算基础。",
      ),
    ];
    const words = extractKeywords(conversations, { maxKeywords: 20 });
    const list = words.map((entry) => entry.word);
    expect(list).toContain("量子");
    expect(list).not.toContain("代码");
    expect(list).not.toContain("好的");
    const quantum = words.find((entry) => entry.word === "量子");
    expect(quantum?.userCount).toBeGreaterThan(0);
  });

  it("用户消息权重高于助手消息", () => {
    const userWord = conversation("a", "甲", "向量数据库", "无关内容");
    const assistantWord = conversation("b", "乙", "无关内容", "向量数据库");
    const words = extractKeywords([userWord, assistantWord], { maxKeywords: 10 });
    const target = words.find((entry) => entry.word === "向量");
    expect(target?.userCount).toBeGreaterThan(0);
    expect(target?.score).toBeGreaterThan(0);
  });

  it("按词性过滤：保留名词/专名，丢弃动词和副词", () => {
    const words = extractKeywords(
      [
        conversation(
          "a",
          "学习路线",
          "请快速运行这个部署方案，量子计算和向量数据库很重要。",
          "好的。",
        ),
      ],
      { maxKeywords: 20 },
    );
    const list = words.map((entry) => entry.word);
    expect(list).toContain("量子");
    expect(list).toContain("方案");
    expect(list).toContain("向量");
    expect(list).toContain("数据库");
    expect(list).not.toContain("运行");
    expect(list).not.toContain("部署");
    expect(list).not.toContain("快速");
  });

  it("保护词可以绕过词性过滤，即使它是动词", () => {
    const words = extractKeywords(
      [conversation("a", "杂谈", "今天先运行看看。", "好的。")],
      { maxKeywords: 10, protectedWords: ["运行"] },
    );
    expect(words[0]).toMatchObject({ word: "运行", pinned: true });
  });

  it("按对话 TF-IDF 排序，专有名词能压过跨对话的普通高频词", () => {
    const words = extractKeywords(
      [
        conversation("a", "甲", "量子 量子 量子 独特项目", "无关"),
        conversation("b", "乙", "数据库 索引 性能 优化 架构 缓存 网络 存储", "无关"),
        conversation("c", "丙", "数据库 事务 分片 复制 备份 恢复 监控 告警", "无关"),
      ],
      { maxKeywords: 10 },
    );
    const unique = words.find((entry) => entry.word === "量子");
    const common = words.find((entry) => entry.word === "数据库");
    expect(unique).toBeDefined();
    expect(common).toBeDefined();
    expect(unique!.docCount).toBe(1);
    expect(common!.docCount).toBe(2);
    expect(unique!.score).toBeGreaterThan(common!.score);
  });

  it("单篇内同一个词最多计 3 次，TF 按本篇总词数归一化", () => {
    const words = extractKeywords(
      [
        conversation(
          "a",
          "长对话",
          "量子 量子 量子 量子 量子 量子 量子 量子 其他",
          "无关",
        ),
      ],
      { maxKeywords: 10 },
    );
    const quantum = words.find((entry) => entry.word === "量子");
    expect(quantum).toBeDefined();
    // 原始出现 8 次，但有效计数封顶 3 次。
    expect(quantum!.count).toBeGreaterThan(3);
    expect(quantum!.tf).toBeLessThan(0.4);
  });

  it("IDF 使用 +1 平滑，分数放大到可区分量级", () => {
    const words = extractKeywords(
      [
        conversation("a", "甲", "量子 独特项目", "无关"),
        conversation("b", "乙", "数据库 索引 性能 优化 架构 缓存 网络 存储", "无关"),
        conversation("c", "丙", "数据库 事务 分片 复制 备份 恢复 监控 告警", "无关"),
      ],
      { maxKeywords: 10 },
    );
    const unique = words.find((entry) => entry.word === "量子");
    const common = words.find((entry) => entry.word === "数据库");
    expect(unique).toBeDefined();
    expect(common).toBeDefined();
    expect(unique!.idf).toBeCloseTo(Math.log(4 / 2) + 1, 4);
    expect(common!.idf).toBeCloseTo(Math.log(4 / 3) + 1, 4);
    expect(unique!.score).toBeGreaterThan(1);
    expect(unique!.score).toBeGreaterThan(common!.score);
  });

  it("代码块里的标识符不计入关键词", () => {
    const code = conversation(
      "a",
      "代码示例",
      "```python\ndef unique_identifier_name():\n    pass\n```",
      "可以运行。",
    );
    const words = extractKeywords([code], { maxKeywords: 20 });
    expect(words.some((entry) => entry.word.includes("unique"))).toBe(false);
  });

  it("正文里的英文技术名词不再按长度或驼峰过滤", () => {
    const words = extractKeywords(
      [
        conversation(
          "a",
          "工具安装",
          "openclaw 和 docker、vue 分别怎么安装？顺便看看 x 与 12345。",
          "openclaw 是内部工具，docker 通过镜像安装。",
        ),
      ],
      { maxKeywords: 30 },
    );
    const list = words.map((entry) => entry.word);
    expect(list).toContain("openclaw");
    expect(list).toContain("docker");
    expect(list).toContain("vue");
    expect(list).not.toContain("12345");
  });

  it("行内代码内容也被完全剥离", () => {
    const words = extractKeywords(
      [conversation("a", "命令", "请执行 `secret_inline_token` 再继续。", "完成。")],
      { maxKeywords: 20 },
    );
    expect(words.some((entry) => entry.word.includes("secret"))).toBe(false);
  });

  it("保护词即使未出现也置顶，并保持用户输入顺序", () => {
    const words = extractKeywords(
      [conversation("a", "杂谈", "今天聊聊向量检索和缓存。", "好的。")],
      { maxKeywords: 5, protectedWords: ["openclaw", "zzz-not-seen"] },
    );
    expect(words[0]).toMatchObject({ word: "openclaw", pinned: true, count: 0 });
    expect(words[1]).toMatchObject({ word: "zzz-not-seen", pinned: true, count: 0 });
    expect(words.length).toBeGreaterThanOrEqual(4);
  });

  it("默认只提取用户提问，includeAssistant 时才统计助手内容", () => {
    const conversations = [
      conversation("a", "聊天", "用户只提到 redis。", "助手提到 kubernetes 和 postgres。"),
    ];
    const userOnly = extractKeywords(conversations, { maxKeywords: 30 }).map((entry) => entry.word);
    expect(userOnly).toContain("redis");
    expect(userOnly).not.toContain("kubernetes");
    const withAssistant = extractKeywords(conversations, {
      maxKeywords: 30,
      includeAssistant: true,
    }).map((entry) => entry.word);
    expect(withAssistant).toContain("kubernetes");
  });

  it("强制屏蔽词优先级最高，连保护词也会被剔除", () => {
    const words = extractKeywords(
      [conversation("a", "运维", "openclaw users main root 都在 root@users 这条命令里。", "好的。")],
      { maxKeywords: 20, protectedWords: ["users", "openclaw"], blockedWords: ["users"] },
    );
    const list = words.map((entry) => entry.word);
    expect(list).not.toContain("users");
    expect(list).toContain("openclaw");
    expect(words.find((entry) => entry.word === "openclaw")?.pinned).toBe(true);
  });

  it("清洗终端提示符、shebang、Windows 路径和 @ 账号串", () => {
    const cleaned = cleanKeywordText(
      "#!/bin/bash\nroot@users:~$ ps aux\nC:\\Users\\Administrator\\main.py\n联系 admin@example.com 即可",
    );
    expect(cleaned).not.toContain("root");
    expect(cleaned).not.toContain("users");
    expect(cleaned).not.toContain("bin");
    expect(cleaned).not.toContain("Administrator");
    expect(cleaned).not.toContain("admin@");
    expect(cleaned).toContain("联系");
    expect(cleaned).toContain("即可");
  });

  it("清洗代码变量串与超长英文串，但保留普通英文技术名词", () => {
    const cleaned = cleanKeywordText(
      "调用 foo_bar、node.js、featureName()、x=1 和 abcdefghijklmnopqrstuvwxyz，保留 openclaw 与 docker。",
    );
    expect(cleaned).not.toContain("foo_bar");
    expect(cleaned).not.toContain("node.js");
    expect(cleaned).not.toContain("featureName");
    expect(cleaned).not.toContain("x=1");
    expect(cleaned).not.toContain("abcdefghijklmnopqrstuvwxyz");
    expect(cleaned).toContain("openclaw");
    expect(cleaned).toContain("docker");
  });

  it("不会把 Markdown 标题当成终端提示符清洗掉", () => {
    const cleaned = cleanKeywordText("# 部署方案\n## docker 配置\n正文保留");
    expect(cleaned).toContain("部署方案");
    expect(cleaned).toContain("docker");
    expect(cleaned).toContain("正文保留");
  });
});

describe("平台隔离", () => {
  it("只统计目标平台的对话，其他平台默认排除", () => {
    const deepseek = {
      ...conversation("d1", "DeepSeek 测试", "openclaw 和 docker 的部署", ""),
      platform: "deepseek",
    };
    const other = {
      ...conversation("o1", "其他平台", "otherplatform 关键词", ""),
      platform: "other",
    };
    const words = extractKeywords([deepseek, other], { maxKeywords: 20, platform: "deepseek" });
    const list = words.map((entry) => entry.word);
    expect(list).toContain("openclaw");
    expect(list).not.toContain("otherplatform");
  });
});
