import { marked } from "marked";
import DOMPurify from "dompurify";
import { escapeHtml, escapeRegExp } from "./html";

marked.setOptions({
  gfm: true,
  breaks: true,
});

// 代码块由渲染器直接产出“语言标签 + 深色代码容器”，
// 复制按钮仍由 hardenCodeBlocks 在 DOM 层补齐，避免把剪贴板逻辑塞进 Markdown 解析器。
marked.use({
  renderer: {
    code({ text, lang }) {
      const language = (lang ?? "").split(/\s+/)[0].trim().toLowerCase();
      const safeLanguage = language.replace(/[^a-z0-9+#._-]/g, "");
      const label = safeLanguage ? safeLanguage.toUpperCase() : "TEXT";
      return `<pre class="code-block" data-lang="${escapeHtml(label)}"><code class="${
        safeLanguage ? `language-${safeLanguage}` : ""
      }">${escapeHtml(text)}</code></pre>`;
    },
  },
});

/** Markdown → 安全 HTML。模型输出按不可信内容处理。 */
export function renderMarkdown(text: string): string {
  if (!text) return "";
  const html = marked.parse(text, { async: false }) as string;
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ["target", "rel"],
  });
}

/** 新窗口打开外链，避免把本地页面导航走。 */
export function hardenLinks(root: ParentNode): void {
  root.querySelectorAll("a[href]").forEach((link) => {
    const anchor = link as HTMLAnchorElement;
    if (/^https?:/i.test(anchor.getAttribute("href") ?? "")) {
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
    }
  });
}

/** 处理 Markdown 里的图片；默认不加载外链图片，避免破坏“完全离线”。 */
export function hardenImages(root: ParentNode, allowRemoteImages = false): void {
  root.querySelectorAll("img").forEach((node) => {
    const image = node as HTMLImageElement;
    const source = image.getAttribute("src") ?? "";
    const remote = /^https?:/i.test(source);

    if (remote && !allowRemoteImages) {
      const note = document.createElement("span");
      note.className = "md-image-blocked";
      note.textContent = `外链图片已阻止${image.alt ? `：${image.alt}` : ""}（离线模式） `;
      const link = document.createElement("a");
      link.href = source;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "在浏览器中打开原图";
      note.append(link);
      image.replaceWith(note);
      return;
    }

    image.loading = "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.classList.add("md-image");
    image.title = "点击查看原图";

    const showBroken = () => {
      if (!image.isConnected) return;
      const note = document.createElement("span");
      note.className = "md-image-error";
      note.textContent = `图片加载失败${image.alt ? `：${image.alt}` : ""}（外链可能已失效，或当前无网络）`;
      image.replaceWith(note);
    };

    image.addEventListener("error", showBroken, { once: true });
    image.addEventListener("click", () => {
      const current = image.currentSrc || image.src;
      if (current) window.open(current, "_blank", "noopener,noreferrer");
    });
    if (image.complete && image.naturalWidth === 0) showBroken();
  });
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

/** 给每个代码块右上角加“复制”按钮，并确保存在语言标签。 */
export function hardenCodeBlocks(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>("pre").forEach((pre) => {
    if (pre.querySelector(".code-copy")) return;
    pre.classList.add("code-block");
    if (!pre.dataset.lang) {
      const className = pre.querySelector("code")?.className ?? "";
      const language = /language-([a-z0-9+#._-]+)/i.exec(className)?.[1];
      pre.dataset.lang = language ? language.toUpperCase() : "TEXT";
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "code-copy";
    button.textContent = "复制";
    button.setAttribute("aria-label", "复制代码");
    button.addEventListener("click", async (event) => {
      event.stopPropagation();
      const code = pre.querySelector("code")?.textContent ?? pre.textContent ?? "";
      const ok = await copyText(code);
      button.textContent = ok ? "已复制" : "复制失败";
      window.setTimeout(() => {
        button.textContent = "复制";
      }, 1600);
    });
    pre.append(button);
  });
}

/** 在已渲染的 HTML 里高亮文字节点，不会破坏 Markdown 结构。 */
export function highlightElement(root: ParentNode, tokens: string[]): void {
  if (tokens.length === 0) return;
  const pattern = new RegExp(`(${tokens.map(escapeRegExp).join("|")})`, "gi");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    nodes.push(current as Text);
    current = walker.nextNode();
  }

  for (const node of nodes) {
    const value = node.nodeValue ?? "";
    if (!value) continue;
    pattern.lastIndex = 0;
    if (!pattern.test(value)) continue;
    pattern.lastIndex = 0;

    const fragment = document.createDocumentFragment();
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(value)) !== null) {
      if (match.index > lastIndex) {
        fragment.append(document.createTextNode(value.slice(lastIndex, match.index)));
      }
      const mark = document.createElement("mark");
      mark.textContent = match[0];
      fragment.append(mark);
      lastIndex = match.index + match[0].length;
      if (match[0].length === 0) pattern.lastIndex += 1;
    }
    if (lastIndex < value.length) {
      fragment.append(document.createTextNode(value.slice(lastIndex)));
    }
    node.parentNode?.replaceChild(fragment, node);
  }
}
