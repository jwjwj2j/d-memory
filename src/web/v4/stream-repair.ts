/**
 * 流式尾段修补：只处理「最后一块还没写完」的 Markdown，已闭合的内容不动。
 *
 * 目标不是做一个完整的 Markdown 解析器，而是避免生成过程中看到裸的 `**`、
 * 未闭合反引号、半截链接或半个表格。最终文本仍由 `renderMarkdown` 原样渲染。
 */

function countToken(text: string, token: string): number {
  if (!token) return 0;
  let count = 0;
  let index = text.indexOf(token);
  while (index >= 0) {
    count += 1;
    index = text.indexOf(token, index + token.length);
  }
  return count;
}

/** 去掉已经闭合的行内代码，避免把代码里的 `**` 当成未闭合强调。 */
function withoutClosedInlineCode(text: string): string {
  return text.replace(/`[^`\n]*`/g, "");
}

/** 末尾是否还有未闭合的代码围栏；返回需要补上的围栏标记。 */
export function unclosedFenceMarker(text: string): string | null {
  let open: string | null = null;
  for (const line of text.split("\n")) {
    const match = /^[ \t]*(`{3,}|~{3,})/.exec(line);
    if (!match) continue;
    const marker = match[1];
    if (!open) {
      open = marker;
    } else if (marker[0] === open[0]) {
      open = null;
    }
  }
  return open;
}

/**
 * 补齐最后一块：围栏、`**`、`~~`、行内反引号、半截链接。
 * 半截图片直接隐藏（Markdown 无法安全地显示一个没有 URL 的图片）。
 */
export function repairStreamingMarkdown(text: string): string {
  if (!text) return text;
  const fence = unclosedFenceMarker(text);
  if (fence) return `${text}\n${fence}`;

  let repaired = text;

  // 半截图片：URL 还没写完，先不显示整段，避免出现破图。
  repaired = repaired.replace(/!\[[^\]]*\]\([^)]*$/, "");

  // 半截链接：先补右括号，按链接显示；安全协议过滤仍由 hardenLinks 负责。
  if (/\[[^\]]*\]\([^)]*$/.test(repaired)) repaired = `${repaired})`;

  const masked = withoutClosedInlineCode(repaired);
  if (countToken(masked, "**") % 2 === 1) repaired += "**";
  if (countToken(masked, "~~") % 2 === 1) repaired += "~~";

  const lastLine = repaired.slice(repaired.lastIndexOf("\n") + 1);
  // 单星号强调只处理最后一行，且避开列表项开头的 `* `。
  if (!/^[ \t]*\*[ \t]/.test(lastLine) && countToken(lastLine.replace(/\*\*/g, ""), "*") % 2 === 1) {
    repaired += "*";
  }

  // 未闭合的行内反引号：只补一个，连续围栏已在上面处理。
  const backticks = countToken(repaired.replace(/`{3,}/g, ""), "`");
  if (backticks % 2 === 1) repaired += "`";

  return repaired;
}

/**
 * 追加帧的纯文本尾巴：去掉裸标记，保证生成中不会出现半截语法。
 * 下一个整段重排会把这些文字恢复成正确的 Markdown。
 */
export function plainStreamTail(tail: string): string {
  if (!tail) return tail;
  let visible = tail;
  visible = visible.replace(/!\[[^\]]*\]\([^)]*$/, "");
  visible = visible.replace(/\[([^\]]*)\]\([^)]*$/, "$1");
  visible = visible.replace(/```[^\n]*$/g, "");
  visible = visible.replace(/\*\*/g, "").replace(/~~/g, "");
  visible = visible.replace(/`/g, "");
  // 末尾孤立的强调符（`*` / `_`）不显示，等整段重排再呈现。
  visible = visible.replace(/[*_]+$/g, "");
  return visible;
}
