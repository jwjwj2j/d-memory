/**
 * 设置索引：一处登记，搜索、跳转、分组名都从这里读。
 *
 * 规则（借鉴 dsh-Go 的设置 IA）：
 * - 一项设置只有一个「家」，入口可以多，名字必须一致；
 * - 首页能看到的项要给出当前值（这里只负责定位，值由界面自己渲染）；
 * - 危险操作不在首页，搜索能直达。
 */
export type SettingsGroup = "account" | "model" | "data" | "appearance";

export interface SettingsIndexEntry {
  id: string;
  group: SettingsGroup;
  title: string;
  /** 同义词与旧叫法；搜索按这些词命中。 */
  keywords: string[];
  /** 目标区块的 id，必须真实存在于 src/web/index.html。 */
  anchorId: string;
  /** 一行说明，用于结果副标题与更弱的匹配。 */
  hint: string;
}

export const SETTINGS_GROUPS: Record<SettingsGroup, string> = {
  account: "账户",
  model: "模型",
  data: "数据",
  appearance: "外观",
};

export const SETTINGS_INDEX: readonly SettingsIndexEntry[] = [
  {
    id: "license",
    group: "account",
    title: "授权与激活",
    keywords: ["授权", "激活", "机器码", "license", "激活码"],
    anchorId: "settings-license",
    hint: "一机一码，查看状态、复制机器码、输入激活码",
  },
  {
    id: "storage",
    group: "data",
    title: "本机存储目录",
    keywords: ["存储", "目录", "路径", "换目录", "storage"],
    anchorId: "settings-storage-section",
    hint: "查看数据目录、打开目录、更换目录",
  },
  {
    id: "backup",
    group: "data",
    title: "备份与恢复",
    keywords: ["备份", "恢复", "backup", "还原"],
    anchorId: "settings-backup",
    hint: "一键备份、导出备份、从文件恢复",
  },
  {
    id: "import",
    group: "data",
    title: "导入历史对话",
    keywords: ["导入", "历史", "zip", "json", "迁移"],
    anchorId: "settings-import-block",
    hint: "导入 DeepSeek、ChatGPT、Claude 官方导出",
  },
  {
    id: "transfer",
    group: "data",
    title: "导出与导入设置",
    keywords: ["设置迁移", "换机", "导出设置", "导入设置"],
    anchorId: "settings-transfer",
    hint: "设置文件含模型参数与外观，不含 API Key",
  },
  {
    id: "lan-sync",
    group: "data",
    title: "手机扫码同步",
    keywords: ["手机", "同步", "扫码", "二维码", "局域网"],
    anchorId: "settings-lan-sync-block",
    hint: "电脑生成二维码，手机扫码临时传输",
  },
  {
    id: "trash",
    group: "data",
    title: "回收站",
    keywords: ["回收", "删除", "恢复对话", "trash"],
    anchorId: "settings-cleanup",
    hint: "已删除对话保留 3 天",
  },
  {
    id: "cleanup",
    group: "data",
    title: "附件盘点与清理",
    keywords: ["清理", "附件", "图片", "文档", "孤儿", "垃圾", "字节", "清单"],
    anchorId: "settings-cleanup",
    hint: "按图片/文档分类统计条数与占用，可复制清单后再删",
  },
  {
    id: "memory-entries",
    group: "data",
    title: "长期记忆条目",
    keywords: ["记忆", "条目", "常驻", "关键词", "设定", "世界书", "memory"],
    anchorId: "settings-memory-entries",
    hint: "手工维护的长期背景，按关键词或常驻注入",
  },
  {
    id: "providers",
    group: "model",
    title: "模型提供商",
    keywords: ["key", "密钥", "api", "模型", "接入", "kimi", "deepseek"],
    anchorId: "settings-providers",
    hint: "多平台 API 直连，Key 只存本机",
  },
  {
    id: "usage",
    group: "model",
    title: "Token 用量与缓存",
    keywords: ["token", "用量", "缓存", "命中", "成本", "省下"],
    anchorId: "settings-usage-block",
    hint: "累计请求、输入输出 tokens、缓存命中率",
  },
  {
    id: "capabilities",
    group: "model",
    title: "能力开关",
    keywords: ["联网", "搜索", "ocr", "识别", "语音输入", "能力", "摘要", "summary"],
    anchorId: "settings-capabilities",
    hint: "按次计费的能力默认关闭，只对官方地址生效",
  },
  {
    id: "voice",
    group: "model",
    title: "朗读与音色",
    keywords: ["朗读", "音色", "tts", "自动朗读", "语音"],
    anchorId: "settings-voice",
    hint: "朗读使用当前模型的 API Key",
  },
  {
    id: "theme",
    group: "appearance",
    title: "主题模式",
    keywords: ["主题", "暗色", "亮色", "深色", "跟随系统", "theme"],
    anchorId: "settings-theme",
    hint: "界面与图表随主题切换",
  },
  {
    id: "accent",
    group: "appearance",
    title: "主题配色",
    keywords: ["配色", "强调色", "颜色", "accent"],
    anchorId: "settings-accent",
    hint: "只改强调色与交互色，不改明暗与壁纸",
  },
  {
    id: "wallpaper",
    group: "appearance",
    title: "壁纸",
    keywords: ["壁纸", "背景", "模糊", "亮度", "wallpaper"],
    anchorId: "settings-wallpaper",
    hint: "内置 10 张，自定义图只存本机",
  },
];

const GROUP_VALUES: SettingsGroup[] = ["account", "model", "data", "appearance"];

function normalizeQuery(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * 搜索设置：多个词取交集；标题命中权重高于关键词，关键词高于说明。
 * 空查询返回空数组（不展示默认列表）。
 */
export function searchSettings(query: string, limit = 8): SettingsIndexEntry[] {
  const terms = normalizeQuery(query);
  if (terms.length === 0 || limit <= 0) return [];
  const scored: Array<{ entry: SettingsIndexEntry; score: number }> = [];
  for (const entry of SETTINGS_INDEX) {
    const title = entry.title.toLowerCase();
    const keywords = entry.keywords.map((word) => word.toLowerCase());
    const hint = entry.hint.toLowerCase();
    let score = 0;
    let matchedAll = true;
    for (const term of terms) {
      if (title.includes(term)) score += 6;
      else if (keywords.some((word) => word.includes(term))) score += 3;
      else if (hint.includes(term)) score += 1;
      else {
        matchedAll = false;
        break;
      }
    }
    if (!matchedAll) continue;
    if (terms.some((term) => title.startsWith(term))) score += 2;
    scored.push({ entry, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title, "zh-Hans-CN"))
    .slice(0, limit)
    .map((item) => item.entry);
}

export function settingsGroupLabel(group: SettingsGroup): string {
  return SETTINGS_GROUPS[group] ?? "设置";
}

export function isSettingsGroup(value: string): value is SettingsGroup {
  return (GROUP_VALUES as string[]).includes(value);
}
