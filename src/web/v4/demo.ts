import type { ChatPlatform } from "../../types";
import type { UniversalConversation, UniversalMessage } from "./types";

let counter = 0;
function message(role: UniversalMessage["role"], content: string, at: number): UniversalMessage {
  counter += 1;
  return {
    id: `demo-msg-${counter}`,
    role,
    content,
    createdAt: at,
    source: "import",
  };
}

function conversation(
  id: string,
  title: string,
  daysAgo: number,
  category: string,
  pairs: Array<[string, string]>,
): UniversalConversation {
  const now = Date.now();
  const created = now - daysAgo * 24 * 60 * 60 * 1000;
  const messages: UniversalMessage[] = [];
  pairs.forEach(([user, assistant], index) => {
    const at = created + index * 90_000;
    messages.push(message("user", user, at));
    messages.push(message("assistant", assistant, at + 30_000));
  });
  // 内置示例补齐 WP3 需要演示的状态：思考、引用、版本、Token 用量。
  const assistants = messages.filter((item) => item.role === "assistant");
  assistants.forEach((item) => {
    item.usage = { promptTokens: 280, completionTokens: 160, totalTokens: 440 };
  });
  if (id === "demo-memory") {
    if (assistants[0]) {
      assistants[0].thinking =
        "用户强调数据不出本机。先把三层边界写清楚：本地存储、可替换 API、上下文装配器；不要引入云同步。";
    }
    if (assistants[2]) {
      assistants[2].memoryRefs = [
        { conversationId: "demo-prompt", title: "提示词模板怎么沉淀", snippet: "把好回答抽象成可复用模板。", score: 0.82 },
        { conversationId: "demo-guard", title: "商业级防呆清单", snippet: "错误态与撤销要明确。", score: 0.64 },
        { conversationId: "demo-import", title: "离线资料怎么整理", snippet: "导入后重算统计与词云。", score: 0.51 },
        { conversationId: "demo-reading", title: "长文阅读的排版原则", snippet: "正文 16–17px、行高 1.8。", score: 0.33 },
      ];
    }
    if (assistants[3]) {
      assistants[3].alternatives = [
        {
          id: "demo-alt-1",
          content: "重点是「可解释的记忆」：不要把所有历史一次性塞给模型，而是让每次回答都能说明参考了哪两篇本地记录，并允许用户回看原文。",
          createdAt: created + 3 * 90_000 + 30_000,
          model: "deepseek-flash",
        },
        {
          id: "demo-alt-2",
          content: "重点有三条：本地优先、按需检索、引用可回溯。做到这三点，用户才会信任这个记忆库。",
          createdAt: created + 3 * 90_000 + 40_000,
          model: "deepseek-flash",
        },
      ];
      assistants[3].activeVariant = 0;
    }
  }
  const platformById: Record<string, ChatPlatform> = {
    "demo-memory": "deepseek",
    "demo-prompt": "claude",
    "demo-guard": "chatgpt",
    "demo-import": "kimi",
    "demo-prompt-eng": "gemini",
    "demo-reading": "doubao",
  };
  return {
    id,
    title,
    platform: platformById[id] ?? ("deepseek" as ChatPlatform),
    source: "import",
    model: "deepseek-flash",
    messages,
    createdAt: created,
    updatedAt: messages[messages.length - 1]?.createdAt ?? created,
    category,
    importedFrom: "内置示例记忆",
  };
}

export function createDemoConversations(): UniversalConversation[] {
  counter = 0;
  const base: UniversalConversation[] = [
    conversation("demo-memory", "记忆中枢 V4 的方向", 1, "产品设计", [
      [
        "我想做一个只属于我的 AI 记忆中枢，不要让数据离开电脑。",
        "可以把它设计成三层：本地 IndexedDB 存储、可替换的 OpenAI 兼容 API、以及一个可以检索历史记忆的上下文装配器。数据边界始终在本机。",
      ],
      [
        "我希望切到别的标签再回来，对话和草稿都还在。",
        "用 KeepAlive 标签页保存每个会话的滚动位置与输入草稿；切换时只隐藏面板，不销毁 DOM。这样阅读体验会像 IDE 一样连续。",
      ],
      [
        "历史对话怎么参与新问题？",
        "先做轻量 TF-IDF 检索，找出最相关的两篇旧记录，每篇截取两千字放进 System Prompt。回答下面再展示可展开的引用卡片，点击就能打开原记录。",
      ],
      [
        "这个方案的重点是什么？",
        "重点是“可解释的记忆”：不是把全部历史一股脑塞给模型，而是让每次回答都能说明参考了哪两篇本地记录。",
      ],
    ]),
    conversation("demo-prompt", "提示词模板怎么沉淀", 4, "写作创作", [
      [
        "我经常需要把一次好回答变成可复用模板。",
        "在 AI 回复上提供“提取为模板”，让模型把对话抽象成通用 System Prompt，并用 {{主题}}、{{语气}}、{{长度}} 这类变量保留可替换部分。",
      ],
      [
        "模板存在哪里比较合适？",
        "和对话一样存本地 IndexedDB，单独建 prompt_templates 表。标题、内容、来源对话、创建时间都保留，方便以后搜索和删除。",
      ],
      [
        "调用时要填变量吗？",
        "第一版可以直接把模板插入输入框，让用户手动替换 {{变量}}；后续再做表单化变量。重要的是模板不离开本机。",
      ],
      [
        "如何避免模型把模板写得太空泛？",
        "提取提示词里明确要求保留任务目标、输入约束、步骤、输出格式和失败处理，不要只写“你是一个专业助手”。",
      ],
    ]),
    conversation("demo-guard", "商业级防呆清单", 8, "产品设计", [
      [
        "如果 API Key 错了或者余额不足，用户会看到什么？",
        "401 显示“API Key 错误”，引导打开设置；429 显示“余额不足或请求频繁”，附官方充值链接。不要让用户只看到一坨原始 HTTP 错误。",
      ],
      [
        "删除对话要不要二次确认？",
        "要。原生 confirm 明确说明将删除本地记录，删除后给 10 秒撤销。这样既防误触，又不会因为一次手滑永久丢数据。",
      ],
      [
        "第一次打开空库时呢？",
        "洞察页放一张高级引导卡：导入 JSON 和加载内置示例记忆两个大按钮。内置示例记忆能让用户三十秒内看到完整产品价值，而不是面对空白图表。",
      ],
      [
        "草稿保护有必要吗？",
        "非常有必要。切换标签、打开设置、查看旧对话都可能打断输入；按标签缓存 inputDraft，切回来自动恢复。",
      ],
    ]),
    conversation("demo-import", "离线资料怎么整理", 16, "数据分析", [
      [
        "我手上有几十 MB 的 DeepSeek 导出 JSON，想整理成可搜索的记忆。",
        "先把不同平台的导出统一成 UniversalConversation，再按会话标题与消息内容建本地索引；搜索只在本机执行，不需要上传。",
      ],
      [
        "重复导入同一份文件会怎样？",
        "用稳定的 sessionId 做去重键；同一会话只保留消息更完整的一份。导入后立即重算统计、热力图和词云。",
      ],
      [
        "图片附件怎么办？",
        "官方导出通常只保留文件名和大小，不含图片本体。UI 应明确说明“图片未导出”，避免用户以为丢数据。",
      ],
      [
        "导入失败时怎么提示？",
        "区分“不是支持的格式”“压缩包损坏”“字段缺失但可部分导入”。给出可操作建议，而不是只有“导入失败”。",
      ],
    ]),
    conversation("demo-prompt-eng", "提示词工程笔记", 27, "学习教育", [
      [
        "怎样让模型稳定输出结构化结果？",
        "把约束写进 System Prompt：角色、目标、输入、步骤、输出 JSON schema、未知字段处理。并用一个最小示例锁定格式。",
      ],
      [
        "温度参数怎么选？",
        "抽取、分类、改写用 0.2 左右；头脑风暴可以用 0.7。对需要一致性的记忆摘要，低温度更可靠。",
      ],
      [
        "如何评估提示词变好了？",
        "准备 10 条固定输入作为回归集，记录每次输出的结构正确率、事实一致性、人工偏好。不要只看一次样例。",
      ],
    ]),
    conversation("demo-reading", "长文阅读的排版原则", 45, "写作创作", [
      [
        "手机上看长对话很累，字号和行距怎么定？",
        "正文 16–17px、行高 1.8，左右留白至少 18px；用户提问用浅色块和左侧竖线区分，AI 正文不要气泡，像小说一样连续。",
      ],
      [
        "代码块怎么处理？",
        "代码块横向滚动，不换行；顶部保留语言标签与复制按钮。正文和代码之间留出明显间距。",
      ],
      [
        "长文需要目录吗？",
        "需要。移动端底部抽屉式目录，列出用户每个提问，点击跳到对应位置；顶部再显示阅读百分比。",
      ],
    ]),
  ];

  // 扩充示例密度：让热力图出现多级色阶、最近记忆有 3 条。
  const platforms: ChatPlatform[] = ["deepseek", "chatgpt", "claude", "gemini", "kimi", "doubao", "yuanbao", "qwen", "glm"];
  const extraTitles = [
    "团队周会纪要归档", "竞品分析草稿", "数据库迁移复盘", "前端设计系统梳理", "Rust 异步 IO 笔记",
    "客户访谈逐字稿", "运营活动复盘", "接口契约评审", "数据看板需求", "移动端适配记录",
    "提示词评测集", "授权与合规备忘", "发布流程清单", "故障演练记录",
  ];
  const extras = extraTitles.map((title, index) => {
    const pairCount = 2 + (index % 4);
    const daysAgo = 1 + (index % 12);
    const conv = conversation(
      `demo-extra-${index}`,
      title,
      daysAgo,
      "归档",
      Array.from({ length: pairCount }, (_, pairIndex) => [
        `关于「${title}」的第 ${pairIndex + 1} 个问题是什么？`,
        `这是「${title}」的第 ${pairIndex + 1} 条回答。要点：先明确边界，再给出可执行的下一步，并保留本地记录以便回看。`,
      ] as [string, string]),
    );
    conv.platform = platforms[index % platforms.length];
    const assistants = conv.messages.filter((item) => item.role === "assistant");
    assistants.forEach((item) => {
      item.usage = { promptTokens: 210, completionTokens: 120, totalTokens: 330 };
    });
    if (index < 3 && assistants[0]) {
      assistants[0].memoryRefs = [
        { conversationId: "demo-memory", title: "记忆中枢 V4 的方向", snippet: "本地优先、按需检索。", score: 0.7 },
        { conversationId: "demo-guard", title: "商业级防呆清单", snippet: "错误态与撤销要明确。", score: 0.5 },
      ];
    }
    return conv;
  });

  return [...base, ...extras];
}
