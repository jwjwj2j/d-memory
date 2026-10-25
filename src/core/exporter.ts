import JSZip from "jszip";
import browser from "webextension-polyfill";
import type { DeepSeekConversation, ClassifiedConversation } from "../types";
import { classifyAll, groupByCategory } from "./classifier-rules";

/**
 * 导出模块：将分类后的对话生成 Markdown 文件，打包为 ZIP 下载。
 * 完全在浏览器内运行，不依赖外部服务。
 */

/** 将单条对话格式化为 Markdown 文本 */
export function formatAsMarkdown(conv: DeepSeekConversation): string {
  const lines: string[] = [];
  lines.push(`# ${conv.title || "未命名对话"}`);
  lines.push("");

  // 元信息
  const meta: string[] = [];
  meta.push(`- 会话 ID: ${conv.sessionId}`);
  if (conv.createdAt) {
    meta.push(`- 创建时间: ${formatTime(conv.createdAt)}`);
  }
  if (conv.updatedAt) {
    meta.push(`- 更新时间: ${formatTime(conv.updatedAt)}`);
  }
  meta.push(`- 消息数: ${conv.messages.length}`);
  lines.push(meta.join("\n"));
  lines.push("");
  lines.push("---");
  lines.push("");

  // 逐条消息
  for (const msg of conv.messages) {
    const roleLabel = msg.role === "user" ? "🧑 用户" : msg.role === "assistant" ? "🤖 DeepSeek" : "⚙️ 系统";
    lines.push(`### ${roleLabel}`);
    lines.push("");
    lines.push(msg.content || "");
    lines.push("");
  }

  return lines.join("\n");
}

function formatTime(ts: number): string {
  // 兼容秒级和毫秒级时间戳
  const ms = ts < 1e12 ? ts * 1000 : ts;
  try {
    return new Date(ms).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return String(ts);
  }
}

/** 清洗文件名，去掉文件系统不允许的字符 */
function sanitizeFilename(name: string): string {
  return name
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "未命名";
}

/**
 * 完整导出流程：
 * 1. 对原始对话批量分类
 * 2. 按分类分组
 * 3. 每组生成 Markdown 文件
 * 4. 打包为 ZIP
 * 5. 触发浏览器下载
 *
 * @param conversations 原始对话列表
 * @param onProgress 进度回调 (0~1)
 */
export async function exportConversationsAsZip(
  conversations: DeepSeekConversation[],
  onProgress?: (ratio: number, message: string) => void
): Promise<{ zipFilename: string; totalConversations: number; categories: number }> {
  onProgress?.(0.05, "正在分类对话…");

  const classified: ClassifiedConversation[] = classifyAll(conversations);
  const grouped = groupByCategory(classified);

  onProgress?.(0.2, `分类完成，共 ${grouped.size} 个分类`);

  const zip = new JSZip();
  let processed = 0;
  const total = conversations.length;

  for (const [category, convs] of grouped.entries()) {
    const folder = zip.folder(category) || zip;
    for (const conv of convs) {
      const md = formatAsMarkdown(conv);
      const titlePart = sanitizeFilename(conv.title || "未命名");
      const idPart = conv.sessionId.slice(0, 8);
      const filename = `${titlePart}_${idPart}.md`;
      folder.file(filename, md);
      processed++;
      onProgress?.(0.2 + (processed / total) * 0.6, `正在生成 ${category}/${filename}`);
    }
  }

  // 写入一个 README 索引
  const readmeLines = [
    "# DeepSeek 对话导出",
    "",
    `导出时间: ${new Date().toLocaleString("zh-CN", { hour12: false })}`,
    `对话总数: ${conversations.length}`,
    `分类数: ${grouped.size}`,
    "",
    "## 分类目录",
    "",
  ];
  for (const [cat, convs] of grouped.entries()) {
    readmeLines.push(`- **${cat}** — ${convs.length} 条对话`);
  }
  zip.file("README.md", readmeLines.join("\n"));

  onProgress?.(0.85, "正在打包 ZIP…");
  const blob = await zip.generateAsync(
    { type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } },
    (meta) => {
      onProgress?.(0.85 + meta.percent / 100 * 0.1, `压缩中 ${meta.percent.toFixed(0)}%`);
    }
  );

  onProgress?.(0.95, "正在触发下载…");

  // 生成 blob URL 并通过 downloads API 下载
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0, 10);
  const zipFilename = `deepseek-export-${stamp}.zip`;

  try {
    await browser.downloads.download({
      url,
      filename: zipFilename,
      saveAs: true,
    });
  } finally {
    // 延迟回收，给下载一点时间
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  onProgress?.(1, "导出完成");
  return { zipFilename, totalConversations: total, categories: grouped.size };
}
