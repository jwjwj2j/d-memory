/**
 * 引用角标：把 AI 正文里的 [1] [2] 渲染成可点击上标，
 * 点击后滚动到同一条消息 / 同一份搜索结果里的来源卡片并短暂高亮。
 *
 * 只处理文本段，代码块里的 `[1]` 原样保留（那是代码，不是引用）。
 */

const CODE_SEGMENT = /(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>)/g;
const CITE_MARK = /\[(\d{1,2})\]/g;

export function decorateCitations(html: string, maxIndex: number): string {
  if (maxIndex <= 0) return html;
  return html
    .split(CODE_SEGMENT)
    .map((segment, index) => {
      // split 带捕获组时，奇数位就是代码段，直接跳过。
      if (index % 2 === 1) return segment;
      return segment.replace(CITE_MARK, (raw, digits: string) => {
        const number = Number(digits);
        if (!Number.isFinite(number) || number < 1 || number > maxIndex) return raw;
        return `<sup class="cite-mark" data-cite-index="${number}" role="button" tabindex="0" aria-label="引用 ${number}">[${number}]</sup>`;
      });
    })
    .join("");
}

/** 容器级事件委托，只绑定一次。 */
export function bindCitationJump(root: HTMLElement): void {
  if (root.dataset.citeBound === "1") return;
  root.dataset.citeBound = "1";
  root.addEventListener("click", (event) => {
    const mark = (event.target as HTMLElement | null)?.closest<HTMLElement>(".cite-mark");
    const index = mark?.dataset.citeIndex;
    if (!mark || !index) return;
    // 消息内跳本消息的来源 pill；搜索结果页则跳对应的结果卡片。
    const scope = mark.closest(".message") ?? root;
    const card = scope.querySelector<HTMLElement>(
      `.message-ref-pill[data-cite-index="${index}"], .search-hit[data-cite-index="${index}"]`,
    );
    if (!card) return;
    event.preventDefault();
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
    card.classList.remove("is-cite-flash");
    // 强制一次重排，连续点同一个角标也能重新触发高亮动画。
    void card.offsetWidth;
    card.classList.add("is-cite-flash");
    window.setTimeout(() => card.classList.remove("is-cite-flash"), 1400);
  });
}
