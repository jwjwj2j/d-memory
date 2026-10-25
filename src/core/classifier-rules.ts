import type { DeepSeekConversation, ClassifiedConversation } from "../types";

/**
 * 纯离线规则分类引擎——零外部依赖、零网络请求。
 * 基于正则 + 关键词匹配，对对话标题和前几条消息内容做分类。
 */

interface CategoryRule {
  category: string;
  /** 任意一条 pattern 命中即归入此类 */
  patterns: RegExp[];
  /** 可选：权重，命中越多优先级越高（同类内排序用） */
  weight?: number;
}

const RULES: CategoryRule[] = [
  {
    category: "编程开发",
    patterns: [
      /代码|bug|函数|API|Python|Java|Go\b|Rust|C\+\+|JavaScript|TypeScript|React|Vue|Node\.js/i,
      /报错|异常|编译|调试|debug|stack trace|段错误/i,
      /git|github|docker|k8s|kubernetes|linux|shell|bash/i,
      /算法|数据结构|二叉树|动态规划|leetcode/i,
      /前端|后端|全栈|接口|路由|组件|hooks/i,
    ],
    weight: 1,
  },
  {
    category: "学术研究",
    patterns: [
      /论文|文献|引用|参考文献|研究|实验|实验设计/i,
      /SCI|EI|CSSCI|影响因子|期刊|会议|投稿/i,
      /假设|假说|理论|模型推导|证明|定理/i,
      /知网|万方|谷歌学术|google scholar|arxiv/i,
      /开题|综述|文献综述|答辩|导师/i,
    ],
    weight: 1,
  },
  {
    category: "产品设计",
    patterns: [
      /PRD|需求文档|产品需求|用户故事|user story/i,
      /原型|交互|UI|UX|线框图|wireframe/i,
      /产品经理|产品设计|功能设计|信息架构/i,
      /用户体验|可用性|用户旅程|persona/i,
    ],
    weight: 1,
  },
  {
    category: "数据分析",
    patterns: [
      /SQL|MySQL|PostgreSQL|MongoDB/i,
      /数据|统计|可视化|报表|dashboard/i,
      /pandas|numpy|matplotlib|excel|表格/i,
      /AB测试|A\/B|漏斗|留存|转化|指标/i,
      /机器学习|深度学习|神经网络|回归|聚类/i,
    ],
    weight: 1,
  },
  {
    category: "写作创作",
    patterns: [
      /写作|文案|小说|故事|诗歌|散文/i,
      /润色|修改|改写|扩写|缩写|文风/i,
      /公众号|小红书|知乎|标题|爆款/i,
      /剧本|分镜|台词|对白/i,
    ],
    weight: 1,
  },
  {
    category: "学习教育",
    patterns: [
      /学习|教程|课程|考试|考研|高考|自考/i,
      /英语|单词|语法|翻译|雅思|托福/i,
      /数学|物理|化学|生物|历史|政治/i,
      /知识点|例题|解题|思路|讲解/i,
    ],
    weight: 1,
  },
  {
    category: "生活日常",
    patterns: [
      /菜谱|做法|做饭|美食|餐厅/i,
      /旅行|旅游|攻略|景点|酒店|机票/i,
      /购物|推荐|测评|比价|哪个好/i,
      /健康|运动|健身|减肥|睡眠/i,
      /电影|电视剧|综艺|音乐|书籍推荐/i,
    ],
    weight: 1,
  },
];

/**
 * 对单条对话进行分类。
 * 取标题 + 前 5 条用户/助手消息的文本作为匹配语料。
 */
export function classifyConversation(conv: DeepSeekConversation): ClassifiedConversation {
  const preview = conv.messages
    .slice(0, 5)
    .map((m) => m.content || "")
    .join(" ");
  const text = `${conv.title} ${preview}`;

  let bestCategory = "未分类";
  let bestScore = 0;

  for (const rule of RULES) {
    let score = 0;
    for (const pattern of rule.patterns) {
      if (pattern.test(text)) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      bestCategory = rule.category;
    }
  }

  return { conversation: conv, category: bestCategory };
}

/** 批量分类 */
export function classifyAll(conversations: DeepSeekConversation[]): ClassifiedConversation[] {
  return conversations.map((c) => classifyConversation(c));
}

/** 按分类分组：{ category: [conversations...] } */
export function groupByCategory(classified: ClassifiedConversation[]): Map<string, DeepSeekConversation[]> {
  const map = new Map<string, DeepSeekConversation[]>();
  for (const item of classified) {
    const list = map.get(item.category) || [];
    list.push(item.conversation);
    map.set(item.category, list);
  }
  return map;
}

/** 导出所有支持的分类（供 UI 展示） */
export function listCategories(): string[] {
  return RULES.map((r) => r.category).concat("未分类");
}
