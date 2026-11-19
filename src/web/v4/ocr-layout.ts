/** OCR 原始版式标记剥离；纯函数，固定样本可复现。 */

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}

function cellText(html: string): string {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

function colspanOf(attributes: string): number {
  const match = /colspan\s*=\s*["']?(\d+)/i.exec(attributes);
  return match ? Math.min(Math.max(Number(match[1]), 1), 20) : 1;
}

/** 合并单元格按行展开：主单元格保留文本，跨列补空格占位，保证列不串行。 */
function renderTable(tableHtml: string): string {
  const rows: string[] = [];
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRe.exec(tableHtml))) {
    const cells: string[] = [];
    const cellRe = /<(td|th)([^>]*)>([\s\S]*?)<\/\1>/gi;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRe.exec(rowMatch[1]))) {
      const text = cellText(cellMatch[3]);
      cells.push(text);
      const span = colspanOf(cellMatch[2]);
      for (let index = 1; index < span; index += 1) cells.push("");
    }
    if (cells.length) rows.push(`| ${cells.join(" | ")} |`);
  }
  if (!rows.length) return "";
  const columns = Math.max(...rows.map((row) => row.split("|").length - 2));
  const separator = `| ${Array.from({ length: columns }, () => "---").join(" | ")} |`;
  return [rows[0], separator, ...rows.slice(1)].join("\n");
}

/** 先消掉最内层表格，再逐层向外，嵌套表格也不会整段丢失。 */
function replaceTables(text: string): string {
  let current = text;
  const innermost = /<table[^>]*>((?:(?!<table\b|<\/table>)[\s\S])*)<\/table>/gi;
  for (let guard = 0; guard < 12; guard += 1) {
    const next = current.replace(innermost, (_match, inner: string) => renderTable(`<tr>${inner}</tr>`));
    if (next === current) break;
    current = next;
  }
  // 仍残留的表格标签直接去标签，至少不把尖括号带进正文。
  return current.replace(/<\/?table[^>]*>/gi, "\n");
}

/** 剥掉 OCR 的结构标记与 HTML 外壳，保留文本、列顺序与段落边界。 */
export function stripOcrLayout(raw: string): string {
  let text = raw
    .replace(/<[｜|](ref|box)[｜|]>([\s\S]*?)<[｜|]\/\1[｜|]>/g, " ")
    .replace(/<[｜|][^｜|>]+[｜|]>/g, " ")
    .replace(/<box>[\s\S]*?<\/box>/gi, " ")
    .replace(/<table[\s\S]*?<\/table>/gi, (table) => replaceTables(table));
  text = replaceTables(text);
  text = text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|li|h[1-6])>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<(strong|b)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi, "**$2**")
    .replace(/<(em|i)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi, "*$2*")
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_match, inner: string) =>
      inner
        .trim()
        .split("\n")
        .map((line) => `> ${line.trim()}`)
        .join("\n"),
    )
    .replace(/<[^>]+>/g, " ");
  text = decodeEntities(text)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text;
}

export interface OcrPageText {
  index: number;
  text: string;
}

/**
 * 组装助手消息正文：多页时按「第 N 页」分节；空白页跳过，不产生空壳标题。
 * 单页不写页标题，避免一条短消息出现多余结构。
 */
export function buildOcrContent(pages: OcrPageText[]): string {
  const cleaned = pages
    .map((page) => ({ ...page, text: stripOcrLayout(page.text) }))
    .filter((page) => page.text.length > 0);
  if (!cleaned.length) return "";
  if (cleaned.length === 1) return cleaned[0].text;
  return cleaned.map((page, index) => `## 第 ${index + 1} 页\n\n${page.text}`).join("\n\n");
}
