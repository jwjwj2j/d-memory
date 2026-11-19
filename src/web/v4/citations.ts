/**
 * 正文角标清洗。
 *
 * v4.4 口径：普通对话与 AI 搜索摘要都不再出现 `[1]`、`[2]` 这类数字角标；
 * 搜索页的编号只由结果卡标题承载。模型偶尔仍会自己写角标，这里统一兜底删掉，
 * 但保留 Markdown 链接（`[文档](url)`）与代码块里的方括号。
 */

const CODE_SEGMENT = /(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>)/g;
const MARK = /\[\d{1,2}\]/g;

export function stripBracketCitations(text: string): string {
  if (!text) return text;
  // 代码块是代码，不是引用：先切出来原样保留，只在文本段上删角标。
  return text
    .split(CODE_SEGMENT)
    .map((segment, index) => {
      if (index % 2 === 1) return segment;
      return segment
        .replace(MARK, "")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/[ \t]{2,}/g, " ");
    })
    .join("");
}
