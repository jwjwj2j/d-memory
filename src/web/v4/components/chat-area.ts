import { escapeHtml } from "../../html";
import { hardenCodeBlocks, renderMarkdown } from "../../markdown";
import { stripBracketCitations } from "../citations";
import { stripPromptFileBlocks } from "../attached-files";
import { getAttachment } from "../db";
import { STREAM_PIN_THRESHOLD_PX, isPinnedToBottom, planStreamRender } from "../stream-render";
import { plainStreamTail, repairStreamingMarkdown } from "../stream-repair";
import { cacheHitRate } from "../usage";
import type { UniversalMessage } from "../types";
import { memoryRefsHtml } from "./memory-refs";
import { sourceCardsHtml } from "./source-card";
import { toolStepsCollapsedHtml, toolStepsLiveHtml } from "./tool-timeline";

/** 已解码的附件 URL 缓存；同一张图在多次重渲染之间复用。 */
const attachmentUrls = new Map<string, string>();

async function resolveAttachmentUrl(key: string): Promise<string | undefined> {
  const cached = attachmentUrls.get(key);
  if (cached) return cached;
  try {
    const stored = await getAttachment(key);
    if (!stored) return undefined;
    const url = URL.createObjectURL(stored.blob);
    attachmentUrls.set(key, url);
    return url;
  } catch {
    return undefined;
  }
}

/** 消息列表插入 DOM 后，按需把图片 Blob 换成可显示的 URL。 */
async function hydrateAttachmentImages(root: HTMLElement): Promise<void> {
  const images = root.querySelectorAll<HTMLImageElement>("img[data-attachment-key]");
  for (const image of images) {
    const key = image.dataset.attachmentKey;
    if (!key || image.src) continue;
    const url = await resolveAttachmentUrl(key);
    if (!url) {
      const figure = image.closest<HTMLElement>(".message-attachment-figure");
      figure?.classList.add("is-missing");
      const caption = figure?.querySelector<HTMLElement>(".message-attachment-caption");
      if (caption && !caption.dataset.missing) {
        caption.dataset.missing = "1";
        caption.textContent = `${caption.textContent ?? ""} · 原图未随导出包导入`;
      }
      continue;
    }
    image.src = url;
    // 等解码完再返回：调用方要靠这个 Promise 判断「气泡高度已定型，可以贴底」。
    await image.decode?.().catch(() => undefined);
  }
}

async function openAttachmentPreview(key: string, name: string): Promise<void> {
  const url = await resolveAttachmentUrl(key);
  if (!url) return;
  const overlay = document.createElement("div");
  overlay.className = "attachment-lightbox";
  overlay.innerHTML = `<button class="attachment-lightbox-close" type="button" aria-label="关闭">×</button><img src="${url}" alt="${escapeHtml(name)}" />`;
  const close = (): void => {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") close();
  };
  overlay.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    if (target === overlay || target.closest(".attachment-lightbox-close")) close();
  });
  document.addEventListener("keydown", onKey);
  document.body.append(overlay);
}

/** 聊天区只读取面板 DOM 与对话元信息，不直接改动应用数据。 */
export interface ChatAreaHost {
  getPanel(tabId: string): HTMLElement | undefined;
  getActiveTabId(): string;
  formatDate(timestamp: number): string;
  /** 当前标签所属对话的来源；用户消息据此标注原始日期。 */
  conversationSource(tabId: string): "import" | "api" | undefined;
  /** 对话级模型名；单条消息没有 model 时作为页眉回退。 */
  conversationModel(tabId: string): string | undefined;
}

export interface ChatAreaOptions {
  onCopyMessage(index: number): void;
  /** 把这条回复作为引用块放进输入框，供下一条提问引用。 */
  onQuote(index: number): void;
  /** 输出触顶后，从已写内容接着生成。 */
  onContinue(index: number): void;
  onRegenerate(index: number): void;
  onDeleteMessage(index: number): void;
  onFork(index: number): void;
  onChangeVariant(index: number, direction: "prev" | "next"): void;
  /** 消息级多选：批量复制选中消息正文。 */
  onCopyMessages(indexes: number[]): void;
  /** 消息级多选：批量删除选中消息（精确索引，可撤销）。 */
  onDeleteMessages(indexes: number[]): void;
  /** 朗读助手回复；播放状态由 main 管。 */
  onSpeak(index: number): void;
  /** 停止当前朗读；按钮只在有播放状态时显示。 */
  onStopSpeech(): void;
  /** 只重试失败的那一段朗读。 */
  onRetrySpeech(index: number): void;
  /** 切换单条消息星标收藏（精选摘录）。 */
  onToggleStar?(index: number): void;
  /** 点击空对话快捷提示词，自动填入输入框。 */
  onQuickPrompt?(text: string): void;
}

export interface ChatAreaApi {
  /** 全量渲染消息列表（切换对话、数据更新时用）。 */
  renderMessages(tabId: string, messages: UniversalMessage[]): void;
  /** 只在窗口末尾追加一条消息；返回 false 表示当前状态不适合追加。 */
  appendMessage(tabId: string, message: UniversalMessage, index: number): boolean;
  /** 只重绘一条已渲染的消息（重新生成 / 切换候选），保留滚动位置。 */
  updateMessage(tabId: string, index: number, message: UniversalMessage): boolean;
  /** 搜索命中旧消息时先把窗口扩到该索引，再滚动并短暂高亮。 */
  revealMessage(tabId: string, index: number): void;
  /** 插入流式占位气泡（打字点动画）。model 用于卡页眉提前显示模型名。 */
  beginStream(tabId: string, index: number, model?: string): void;
  /** 重新生成：复用该条已有气泡，按流式逐字刷新，不新插一条。 */
  beginStreamAt(tabId: string, index: number, model?: string): void;
  /** 增量追加流式文本，内部按帧节流。 */
  appendStreamChunk(tabId: string, chunk: string): void;
  /** 增量刷新流式工具步骤。 */
  updateStreamSteps(tabId: string, steps: UniversalMessage["toolSteps"]): void;
  /** 流式结束：取消待渲染帧，补一次最终 Markdown。 */
  finishStream(tabId: string): void;
  /** 标记某条回答被用户手动停止，渲染时显示「已停止」。 */
  markStopped(messageId: string): void;
  scrollToBottom(tabId: string): void;
  /** 取消「跟随底部」：跳大纲、搜旧消息这类主动定位时调用，否则长高的内容会把视口拽回底部。 */
  unpin(tabId: string): void;
  scrollToTop(tabId: string): void;
  /** 重新生成进行中时让该条操作栏的刷新按钮禁用并旋转。 */
  setRegenerating(tabId: string, index: number, loading: boolean): void;
  /** 绑定消息级操作（复制/重新生成/分支/删除/版本切换）。 */
  bindActions(root: HTMLElement): void;
  /** 退出消息级多选（批量删除后由外部调用）。 */
  exitMessageSelection(tabId: string): void;
  /** 高亮当前朗读段落；scroll=false 时只高亮不自动滚动。 */
  highlightSpeechSegment(tabId: string, index: number, text: string, scroll: boolean): void;
  /** 清除朗读高亮；不传 tabId 时清全部面板。 */
  clearSpeechHighlight(tabId?: string): void;
}

const EMPTY_HTML = `<div class="conversation-empty relative mx-auto flex w-full max-w-[620px] flex-col items-center pt-[12vh] text-center text-muted-foreground">
      <div class="spotlight-glow" aria-hidden="true"></div>
      <span class="empty-orbit relative z-[1]">◎</span>
      <h2 class="relative z-[1] mb-2 mt-0 text-[19px] font-semibold text-foreground">把一个问题留给记忆</h2>
      <p class="relative z-[1] mx-auto max-w-[440px] text-xs leading-[1.7] text-muted-foreground">回答会与当前对话的历史上下文一起发给模型；结束后自动写入本地记忆库。</p>
      <div class="quick-prompts" role="group" aria-label="快捷开场提示">
        <button type="button" class="quick-prompt-chip" data-quick-prompt="帮我梳理最近讨论过的核心要点和待办事项">梳理最近要点与待办</button>
        <button type="button" class="quick-prompt-chip" data-quick-prompt="把下面这段内容改写得更简洁、有条理：\n\n">精简与润色文本</button>
        <button type="button" class="quick-prompt-chip" data-quick-prompt="请从架构、边界和风险三个角度帮我评估这个方案：\n\n">技术方案评审</button>
        <button type="button" class="quick-prompt-chip" data-quick-prompt="/search ">/search 检索历史记忆</button>
      </div>
    </div>`;

/** token 计量统一千分位，避免页眉数字跳动时宽度突变。 */
function formatTokenCount(value: number): string {
  return value.toLocaleString("en-US");
}

/** 附件大小：官方导出可能没有 size，返回空串交给模板省略。 */
function formatFileSize(bytes?: number): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Lucide 细描边图标（内联 SVG，无任何图标库依赖）。 */
const ICONS = {
  file: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>`,
  branch: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>`,
  refresh: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 13 4 4L19 7"/></svg>`,
  select: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/><path d="m11 13 2 2 4-4"/></svg>`,
  speaker: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>`,
  stop: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="5" y="5" rx="2"/></svg>`,
  star: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
};

export function createChatArea(host: ChatAreaHost, options: ChatAreaOptions): ChatAreaApi {
  const streams = new Map<
    string,
    { latest: string; frame: number; steps: number; lastSeenLength: number; renderedLength: number; lastFullAt: number }
  >();
  /** 被手动停止的回答 id；仅本会话内有效，用于渲染「已停止」标记。 */
  const stoppedMessageIds = new Set<string>();
  /** 消息级多选：key = tabId，存在即为选择模式；值为选中的消息索引。 */
  const messageSelection = new Map<string, Set<number>>();
  /** 消息窗口：只渲染最近一段，避免几百上千条消息一次性进 DOM。 */
  const messageWindowStart = new Map<string, number>();
  const messageWindowEnd = new Map<string, number>();
  const latestMessages = new Map<string, UniversalMessage[]>();
  const latestFirstMessageId = new Map<string, string>();
  const latestMessageTotal = new Map<string, number>();
  const MESSAGE_WINDOW_SIZE = 60;
  const MESSAGE_WINDOW_PAGE = 40;

  function panelOf(tabId: string): HTMLElement | undefined {
    return host.getPanel(tabId);
  }

  function messagesOf(tabId: string): HTMLElement | null {
    return panelOf(tabId)?.querySelector<HTMLElement>("[data-messages]") ?? null;
  }

  /* ------------------------------------------------------------------ */
  /* 消息级多选：入口就在 AI 回复的操作栏里（复制 / 重新生成旁边）      */
  /* ------------------------------------------------------------------ */

  function selectionBarOf(tabId: string): HTMLElement | null {
    return panelOf(tabId)?.querySelector<HTMLElement>("[data-message-selection]") ?? null;
  }

  function selectionOf(tabId: string): Set<number> | undefined {
    return messageSelection.get(tabId);
  }

  function toggleSelection(tabId: string, index: number): void {
    const selection = messageSelection.get(tabId);
    if (!selection) return;
    if (selection.has(index)) selection.delete(index);
    else selection.add(index);
    renderSelectionUi(tabId);
  }

  function toggleSelectAll(tabId: string): void {
    const selection = messageSelection.get(tabId);
    const messagesEl = messagesOf(tabId);
    if (!selection || !messagesEl) return;
    // 只对当前窗口里实际渲染的消息生效：隐藏的旧消息不能用“全选”误删。
    const indexes = [...messagesEl.querySelectorAll<HTMLElement>(".message[data-message-index]")]
      .map((article) => Number(article.dataset.messageIndex))
      .filter((index) => Number.isInteger(index));
    if (selection.size >= indexes.length) selection.clear();
    else for (const index of indexes) selection.add(index);
    renderSelectionUi(tabId);
  }

  function enterMessageSelection(tabId: string, index: number): void {
    const selection = new Set<number>([index]);
    messageSelection.set(tabId, selection);
    messagesOf(tabId)?.querySelectorAll(".is-actions-open").forEach((node) => node.classList.remove("is-actions-open"));
    renderSelectionUi(tabId);
  }

  function exitMessageSelection(tabId: string): void {
    if (!messageSelection.delete(tabId)) return;
    renderSelectionUi(tabId);
  }

  /** 只改类名与工具条，不重建消息 DOM，避免打断滚动与图片解码。 */
  function renderSelectionUi(tabId: string): void {
    const messagesEl = messagesOf(tabId);
    const panel = panelOf(tabId);
    if (!messagesEl || !panel) return;
    const selection = selectionOf(tabId);
    messagesEl.classList.toggle("is-selecting", Boolean(selection));
    messagesEl.querySelectorAll<HTMLElement>(".message[data-message-index]").forEach((article) => {
      const index = Number(article.dataset.messageIndex);
      article.classList.toggle("is-picked", selection?.has(index) ?? false);
    });
    const existing = selectionBarOf(tabId);
    if (!selection) {
      existing?.remove();
      return;
    }
    let bar = existing;
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "message-selection-bar";
      bar.dataset.messageSelection = "1";
      bar.innerHTML = `<span class="message-selection-count"></span>
        <button type="button" class="button ghost" data-select-action="all">全选</button>
        <button type="button" class="button ghost" data-select-action="copy">复制</button>
        <button type="button" class="button danger-ghost" data-select-action="delete">删除</button>
        <button type="button" class="button ghost" data-select-action="exit">退出</button>`;
      (panel.querySelector<HTMLElement>(".conversation-body") ?? panel).append(bar);
    }
    const total = messagesEl.querySelectorAll<HTMLElement>(".message").length;
    const count = bar.querySelector<HTMLElement>(".message-selection-count");
    if (count) count.textContent = `已选 ${selection.size} 条`;
    const allButton = bar.querySelector<HTMLButtonElement>('[data-select-action="all"]');
    if (allButton) allButton.textContent = total > 0 && selection.size >= total ? "取消全选" : "全选";
    const copyButton = bar.querySelector<HTMLButtonElement>('[data-select-action="copy"]');
    if (copyButton) copyButton.disabled = selection.size === 0;
    const deleteButton = bar.querySelector<HTMLButtonElement>('[data-select-action="delete"]');
    if (deleteButton) deleteButton.disabled = selection.size === 0;
  }

  /**
   * 贴底意图。图片缩略图是异步解码的，气泡在插入后才长高；只跳一次会留下
   * 几百像素的缝，新消息和随后的流式回答都停在视口外。这里记住「用户想看底部」，
   * 内容长高时继续贴住，直到用户自己向上滚（wheel/触摸/翻页键）。
   */
  const stickyBottom = new Map<string, boolean>();
  const growthWatchers = new Map<string, ResizeObserver>();

  function pinNow(tabId: string): void {
    const scroller = panelOf(tabId)?.querySelector<HTMLElement>(".conv-scroll");
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }

  function watchGrowth(tabId: string, messagesEl: HTMLElement): void {
    const scroller = panelOf(tabId)?.querySelector<HTMLElement>(".conv-scroll") ?? null;
    // 面板重建会换成新的 DOM：旧观察器盯的是已卸载的节点，必须重新挂。
    const existing = growthWatchers.get(tabId);
    if (existing) {
      existing.disconnect();
      existing.observe(messagesEl);
      if (scroller) existing.observe(scroller);
      return;
    }
    const observer = new ResizeObserver(() => {
      if (stickyBottom.get(tabId)) pinNow(tabId);
    });
    observer.observe(messagesEl);
    // 输入框长高、底部导航变高都会压缩视口高度，同样要重新贴底。
    if (scroller) observer.observe(scroller);
    growthWatchers.set(tabId, observer);
  }

  function markUserScrolled(tabId: string): void {
    stickyBottom.set(tabId, false);
  }

  function bindScrollIntent(tabId: string, scroller: HTMLElement): void {
    if (scroller.dataset.scrollIntentBound) return;
    scroller.dataset.scrollIntentBound = "1";
    const clear = (): void => markUserScrolled(tabId);
    scroller.addEventListener("wheel", clear, { passive: true });
    scroller.addEventListener("touchstart", clear, { passive: true });
    // 拖滚动条、拖滚动条滑块、触控板惯性、外部脚本定位都不会发 wheel/touchstart，
    // 只靠这两条会漏判「用户已经离开底部」，之后内容一长高就把人拽回底部。
    // 贴底是「scrollTop 到底」这一事实：程序性贴底永远落在 gap≈0，所以任何
    // gap > 阈值的 scroll 事件都只可能来自用户的主动移动。
    scroller.addEventListener(
      "scroll",
      () => {
        if (!isPinnedToBottom(scroller.scrollTop, scroller.scrollHeight, scroller.clientHeight)) clear();
      },
      { passive: true },
    );
    scroller.addEventListener("keydown", (event) => {
      if (["ArrowUp", "PageUp", "Home"].includes(event.key)) clear();
    });
  }

  function scrollToBottom(tabId: string): void {
    const scroller = panelOf(tabId)?.querySelector<HTMLElement>(".conv-scroll");
    if (!scroller) return;
    stickyBottom.set(tabId, true);
    const messagesEl = messagesOf(tabId);
    if (messagesEl) watchGrowth(tabId, messagesEl);
    bindScrollIntent(tabId, scroller);
    // 强制瞬时跳转：CSS 的 smooth 会让首次定位停在半路，之后再校正一次。
    const previous = scroller.style.scrollBehavior;
    scroller.style.scrollBehavior = "auto";
    const jump = (): void => {
      scroller.scrollTop = scroller.scrollHeight;
    };
    jump();
    window.requestAnimationFrame(() => {
      // 这一帧里用户可能已经上翻，贴底意图没了就不再抢滚动条。
      if (stickyBottom.get(tabId) === true) jump();
      scroller.style.scrollBehavior = previous;
    });
  }

  function scrollToTop(tabId: string): void {
    const scroller = panelOf(tabId)?.querySelector<HTMLElement>(".conv-scroll");
    markUserScrolled(tabId);
    if (scroller) scroller.scrollTop = 0;
  }

/** 非正常结束的尾部提示；正常 stop 不渲染。 */
function terminalNoticeHtml(terminal: UniversalMessage["terminal"]): string {
  switch (terminal) {
    case "empty":
      return `<p class="message-terminal-notice">本轮已结束，但没有可显示的答复。</p>`;
    case "refusal":
      return `<p class="message-terminal-notice">服务方拒绝了本次请求，已生成的部分保留。</p>`;
    case "content_filter":
      return `<p class="message-terminal-notice">内容被安全过滤，回答可能不完整。</p>`;
    case "length":
      return `<p class="message-terminal-notice">输出达到上限，回答可能不完整。</p>`;
    default:
      return "";
  }
}

/** 气泡只显示用户自己打的字；文件块由 stripPromptFileBlocks 剥离。 */
function messageHtml(message: UniversalMessage, index: number, tabId = host.getActiveTabId()): string {    const isUser = message.role === "user";
    const isSystem = message.role === "system";
    const refs = !isUser && !isSystem ? message.memoryRefs ?? [] : [];
    // 联网来源只做底部来源卡，不再参与正文编号。
    const sources = !isUser && !isSystem ? message.sources ?? [] : [];
    // 工具时间线独立于正文与思考；没有工具事件时不渲染。
    const toolSteps = !isUser && !isSystem ? message.toolSteps ?? [] : [];
    const toolStepsHtml = toolStepsCollapsedHtml(toolSteps, sources.length);
    // 来源条不带编号：普通对话不显示 [1][2]，只说明参考了哪几条记录。
    const memoryRefs = memoryRefsHtml(refs);
    const thinking = message.thinking?.trim()
      ? `<details class="message-thinking">
        <summary>思考过程</summary>
        <div class="message-thinking-body">${escapeHtml(message.thinking)}</div>
      </details>`
      : "";
    const ocrProgress = message.ocrProgress
      ? `<div class="message-document-progress" data-ocr-progress>
        <span class="typing-dots"><i></i><i></i><i></i></span>
        <span>正在识别第 ${message.ocrProgress.page}/${message.ocrProgress.total} 页…</span>
        <button type="button" class="text-button" data-action="cancel-ocr" data-message-id="${escapeHtml(message.id)}">取消</button>
      </div>`
      : "";
    const ocrError = message.ocrError
      ? `<div class="message-document-error">
        <p>${escapeHtml(message.ocrError.message)}</p>
        ${message.ocrError.retryable ? `<button type="button" class="text-button" data-action="retry-ocr" data-message-id="${escapeHtml(message.id)}">重试</button>` : ""}
      </div>`
      : "";
    // 来源卡：标题、站点、发布时间与 snippet；正文不插 [n] 角标。
    const sourcesHtml = sourceCardsHtml(sources);
    const usage = message.usage;
    const tokens = usage ? usage.promptTokens + usage.completionTokens : 0;
    const hitRate = usage ? cacheHitRate(usage) : null;
    const stopped = stoppedMessageIds.has(message.id);
    // 卡页眉统一口径：模型名 + 「推理完成 · N tokens」+ 时间；停止时改「已停止」。
    const cacheText = hitRate === null ? "" : ` · 缓存 ${Math.round(hitRate * 100)}%`;
    const tokenText = tokens > 0 ? `${stopped ? "已停止" : "推理完成"} · ${formatTokenCount(tokens)} tokens${cacheText}` : "";
    const ocrMeta = message.ocr ? `${message.ocr.pages} 页 · ${formatTokenCount(message.ocr.chars)} 字` : "";
    const metaInfo = isUser || isSystem
      ? ""
      : `<span class="message-model">${escapeHtml(message.model || message.providerName || host.conversationModel(tabId) || "本地记忆")}</span>
        ${ocrMeta ? `<span class="message-tokens">${escapeHtml(ocrMeta)}</span>` : ""}
        ${tokenText ? `<span class="message-tokens">${escapeHtml(tokenText)}</span>` : ""}
        ${stopped && !tokenText ? `<span class="message-stopped">已停止</span>` : ""}`;
    // 只有 AI 回复带操作栏：朗读 / 复制 / 重新生成 / 创建分支 / 多选 / 删除。
    // 桌面悬停消息时淡入；移动端由长按给 .message 加 .is-actions-open 后显示。
    let actions = "";
    if (!isUser && !isSystem) {
      const starred = message.starred === true;
      actions = `<div class="message-actions" data-message-index="${index}">
        <button type="button" class="msg-action${starred ? " is-starred" : ""}" data-action="star-message" data-message-index="${index}" title="${starred ? "取消精选摘录" : "星标收藏到精选摘录"}" aria-label="${starred ? "取消星标" : "星标收藏"}" aria-pressed="${starred}">${ICONS.star}</button>
        <button type="button" class="msg-action" data-action="speak-message" data-message-index="${index}" title="朗读这条回复" aria-label="朗读" aria-pressed="false">${ICONS.speaker}</button>
        <button type="button" class="msg-action speech-stop" data-action="stop-speech" data-message-index="${index}" title="停止朗读" aria-label="停止朗读" hidden>${ICONS.stop}</button>
        <button type="button" class="msg-action speech-retry" data-action="retry-speech" data-message-index="${index}" title="重试失败段落" aria-label="重试失败段落" hidden>${ICONS.refresh}</button>
        <button type="button" class="msg-action" data-action="copy-message" data-message-index="${index}" title="复制文本" aria-label="复制">${ICONS.copy}</button>
        <button type="button" class="msg-action" data-action="quote-message" data-message-index="${index}" title="引用这段回复继续追问" aria-label="引用">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 7H5a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h2v3H4"/><path d="M20 7h-4a2 2 0 0 0-2 2v3a2 2 0 0 0 2 2h2v3h-3"/></svg>
        </button>
        <button type="button" class="msg-action" data-action="regenerate-message" data-message-index="${index}" title="重新生成这条回复" aria-label="重新生成">${ICONS.refresh}</button>
        ${message.terminal === "length" ? `<button type="button" class="msg-action" data-action="continue-message" data-message-index="${index}" title="接着写，不重复已生成内容" aria-label="继续生成">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h13"/><path d="m13 6 6 6-6 6"/></svg>
        </button>` : ""}
        <button type="button" class="msg-action" data-action="fork-message" data-message-index="${index}" title="从这条回复创建分支" aria-label="创建分支">${ICONS.branch}</button>
        <button type="button" class="msg-action" data-action="select-message" data-message-index="${index}" title="多选消息" aria-label="多选消息">${ICONS.select}</button>
        <button type="button" class="msg-action is-danger" data-action="delete-message" data-message-index="${index}" title="删除这条消息及对应问答" aria-label="删除">${ICONS.trash}</button>
      </div>`;
    }
    // 重新生成产生的多条候选：气泡底部 `< 1/2 >` 切换器（数据不足时不渲染）。
    const alternatives = message.alternatives ?? [];
    const activeVariant = Math.min(Math.max(message.activeVariant ?? 0, 0), Math.max(alternatives.length - 1, 0));
    const shownContent = alternatives.length ? alternatives[activeVariant]?.content ?? message.content : message.content;
    const variantsHtml = alternatives.length > 1 && !isSystem
      ? `<div class="message-variants" data-message-index="${index}">
        <button type="button" class="variant-btn" data-action="variant-prev" data-message-index="${index}" aria-label="上一个版本" ${activeVariant === 0 ? "disabled" : ""}>‹</button>
        <span class="variant-count">${activeVariant + 1}/${alternatives.length}</span>
        <button type="button" class="variant-btn" data-action="variant-next" data-message-index="${index}" aria-label="下一个版本" ${activeVariant === alternatives.length - 1 ? "disabled" : ""}>›</button>
      </div>`
      : "";
    // 只保留形状/间距类名；气泡颜色统一交给 styles.css 的 --bubble-* 变量，
    // 否则带 ! 前缀的 Tailwind 类会生成 !important，压掉亮色主题的覆盖规则。
    const bubbleClass = isUser
      ? "is-user-bubble"
      : isSystem
        ? "is-system-bubble"
        : "is-ai-bubble";
    // 用户标签按来源区分：导入历史标注原始消息日期，API 对话保持「用户」。
    // 导入消息的日期已经写进标签，右侧不再重复时间；也不写「导入于」避免假时间戳。
    const importedUser = isUser && host.conversationSource(tabId) === "import";
    const roleLabel = isUser
      ? importedUser
        ? `用户 · ${host.formatDate(message.createdAt)}`
        : "用户"
      : isSystem
        ? "SYSTEM"
        : message.origin === "ocr"
          ? "OCR"
          : message.origin === "asr"
            ? "语音转写"
            : "MEMORY AI";
    // 有 key 的图片懒加载原图；其余附件保持只读卡片并明确标注未随包导入。
    const attachmentsHtml = message.attachments?.length
      ? `<div class="message-attachments">
        ${message.attachments
          .map((attachment) => {
            const size = formatFileSize(attachment.size);
            const isImage =
              attachment.kind === "image" ||
              (!attachment.kind && /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(attachment.name));
            const pages = attachment.pages !== undefined ? `${attachment.pages} 页` : "";
            if (attachment.key) {
              return `<button class="message-attachment-figure" type="button" data-attachment-image="${escapeHtml(attachment.key)}" data-attachment-name="${escapeHtml(attachment.name)}">
                <img data-attachment-key="${escapeHtml(attachment.key)}" alt="${escapeHtml(attachment.name)}" loading="lazy" decoding="async" />
                <span class="message-attachment-caption">${escapeHtml(attachment.name)}${size ? ` · ${escapeHtml(size)}` : ""}</span>
              </button>`;
            }
            return `<div class="message-attachment">
            <span class="message-attachment-icon" aria-hidden="true">${ICONS.file}</span>
            <span class="message-attachment-body">
              <span class="message-attachment-name" title="${escapeHtml(attachment.name)}">${escapeHtml(attachment.name)}</span>
              <span class="message-attachment-meta">${size ? `${escapeHtml(size)} · ` : ""}${pages ? `${escapeHtml(pages)} · ` : ""}${isImage ? "原图未随导出包导入" : "原文件未随导出包导入"}</span>
            </span>
          </div>`;
          })
          .join("")}
      </div>`
      : "";
    // 正文里模型自带的 [1] [2] 一律删掉；普通对话不出现任何数字角标。
    // 本地文本附件：正文仍留在 content（重说、导出靠它复现），气泡只显示文件条。
    const files = message.files ?? [];
    const bodyText = files.length ? stripPromptFileBlocks(stripBracketCitations(shownContent)) : stripBracketCitations(shownContent);
    const cleanContent = bodyText;
    const filesHtml = files.length
      ? `<div class="message-files">${files
          .map((file) => {
            const size = formatFileSize(file.size);
            const chars = file.chars ? `${file.chars.toLocaleString("zh-CN")} 字` : "";
            const meta = [size, chars, file.clipped ? "已截断" : ""].filter(Boolean).join(" · ");
            return `<span class="message-file-chip"><span class="message-file-icon" aria-hidden="true">${ICONS.file}</span><span class="message-file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span><span class="message-file-meta">${escapeHtml(meta)}</span></span>`;
          })
          .join("")}</div>`
      : "";
    const contentHtml =
      cleanContent.trim() || (!attachmentsHtml && !filesHtml)
        ? `<div class="message-content ${bubbleClass}">${renderMarkdown(cleanContent)}</div>`
        : "";
    const terminalNotice =
      isUser || isSystem
        ? ""
        : `${terminalNoticeHtml(message.terminal)}${
            message.streamState === "interrupted"
              ? `<p class="message-terminal-notice">上次生成已中断，已保留写出的部分。可点“重说”重新生成。</p>`
              : ""
          }`;
    const picked = messageSelection.get(tabId)?.has(index) ?? false;
    return `<article class="message ${isUser ? "is-user" : isSystem ? "is-system" : "is-assistant"}${picked ? " is-picked" : ""}" data-message-index="${index}" data-message-id="${escapeHtml(message.id)}" data-longpress-message="${index}">
    <span class="message-pick" aria-hidden="true">${ICONS.check}</span>
    <div class="message-avatar" aria-hidden="true">${isUser ? "你" : "AI"}</div>
    <div class="message-body ${isUser ? "items-end" : "items-start"}">
      <header class="message-meta">
        <span class="message-index" aria-label="消息编号">${String(index + 1).padStart(2, "0")}</span>
        <span class="message-role">${escapeHtml(roleLabel)}</span>
        ${metaInfo}
        ${importedUser ? "" : `<time>${host.formatDate(message.createdAt)}</time>`}
      </header>
      ${thinking}
      ${ocrProgress}
      ${ocrError}
      ${toolStepsHtml}
      ${filesHtml}
      ${contentHtml}
      ${terminalNotice}
      ${sourcesHtml}
      ${attachmentsHtml}
      ${variantsHtml}
      ${memoryRefs}
      ${actions}
    </div>
  </article>`;
  }

  function renderMessages(tabId: string, messages: UniversalMessage[]): void {
    const messagesEl = messagesOf(tabId);
    if (!messagesEl) return;
    // 重新渲染时清掉越界的选中索引（删消息、换对话都会走到这里）。
    const selection = messageSelection.get(tabId);
    if (selection) {
      for (const index of selection) {
        if (index < 0 || index >= messages.length) selection.delete(index);
      }
      if (messages.length === 0) messageSelection.delete(tabId);
    }
    latestMessages.set(tabId, messages);
    if (messages.length === 0) {
      messageWindowStart.delete(tabId);
      messageWindowEnd.delete(tabId);
      latestFirstMessageId.delete(tabId);
      latestMessageTotal.delete(tabId);
      messagesEl.innerHTML = EMPTY_HTML;
      messagesEl.classList.remove("is-selecting");
      selectionBarOf(tabId)?.remove();
      return;
    }
    const firstId = messages[0]?.id ?? "";
    // 换了对话（首条消息变了）就回到默认窗口，避免把上一条对话的滚动位置带过来。
    if (latestFirstMessageId.get(tabId) !== firstId) {
      messageWindowStart.delete(tabId);
      messageWindowEnd.delete(tabId);
      latestMessageTotal.delete(tabId);
    }
    latestFirstMessageId.set(tabId, firstId);
    const total = messages.length;
    const previousTotal = latestMessageTotal.get(tabId) ?? total;
    let start = messageWindowStart.get(tabId);
    let end = messageWindowEnd.get(tabId);
    if (start === undefined) start = total > MESSAGE_WINDOW_SIZE ? total - MESSAGE_WINDOW_SIZE : 0;
    if (end === undefined) end = total;
    // 追加新消息时，原本贴着末尾的窗口继续跟到新末尾。
    if (end === previousTotal && total > previousTotal) end = total;
    start = Math.max(0, Math.min(start, total));
    end = Math.max(start, Math.min(end, total));
    if (start === end && total > 0) {
      start = Math.max(0, total - MESSAGE_WINDOW_SIZE);
      end = total;
    }
    messageWindowStart.set(tabId, start);
    messageWindowEnd.set(tabId, end);
    latestMessageTotal.set(tabId, total);
    const earlierButton =
      start > 0
        ? `<button class="message-load-earlier" type="button" data-load-earlier>加载更早的 ${start} 条消息</button>`
        : "";
    const newerButton =
      end < total
        ? `<button class="message-load-earlier" type="button" data-load-newer>加载更新的 ${total - end} 条消息</button>`
        : "";
    // 整段重建会把 scrollTop 清零：先记住是否贴在底部，重建后恢复，
    // 否则发送时视口会停在窗口内第一条而不是最新消息。
    const scroller = panelOf(tabId)?.querySelector<HTMLElement>(".conv-scroll");
    const previousTop = scroller?.scrollTop ?? 0;
    const pinnedGap = scroller ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight : Number.POSITIVE_INFINITY;
    messagesEl.innerHTML =
      earlierButton +
      messages.slice(start, end).map((message, index) => messageHtml(message, start + index, tabId)).join("") +
      newerButton;
    if (scroller) {
      // 「贴底」是用户意图，不是一次测量结果：输入框收缩、图片落位都会让
      // 重建前的 gap 短暂变大，只看 gap 会把用户的贴底状态误判成上翻，
      // 之后把 scrollTop 复原到旧值，表现就是发送后视口回到上面。
      const wasPinned = stickyBottom.get(tabId) === true;
      const pinned = wasPinned || pinnedGap < STREAM_PIN_THRESHOLD_PX;
      stickyBottom.set(tabId, pinned);
      const apply = (): void => {
        if (!scroller.isConnected) return;
        if (pinned) {
          if (stickyBottom.get(tabId) !== true) return;
          scroller.scrollTop = scroller.scrollHeight;
        } else if (stickyBottom.get(tabId) === false) {
          scroller.scrollTop = previousTop;
        }
      };
      apply();
      // 下一帧再对一次：字体、图片与输入框高度常在同步阶段之后才定稿。
      window.requestAnimationFrame(apply);
      if (pinned) watchGrowth(tabId, messagesEl);
    }
    const earlier = messagesEl.querySelector<HTMLButtonElement>("[data-load-earlier]");
    earlier?.addEventListener("click", () => {
      const scroller = panelOf(tabId)?.querySelector<HTMLElement>(".conv-scroll");
      const previousTop = scroller?.scrollTop ?? 0;
      const previousHeight = scroller?.scrollHeight ?? 0;
      messageWindowStart.set(tabId, Math.max(0, start - MESSAGE_WINDOW_PAGE));
      renderMessages(tabId, messages);
      if (scroller) {
        const nextHeight = scroller.scrollHeight;
        scroller.scrollTop = previousTop + Math.max(0, nextHeight - previousHeight);
      }
    });
    const newer = messagesEl.querySelector<HTMLButtonElement>("[data-load-newer]");
    newer?.addEventListener("click", () => {
      messageWindowEnd.set(tabId, Math.min(total, end + MESSAGE_WINDOW_PAGE));
      renderMessages(tabId, messages);
    });
    hardenCodeBlocks(messagesEl);
    void hydrateAttachmentImages(messagesEl);
    if (messageSelection.has(tabId)) renderSelectionUi(tabId);
  }

  /**
   * 追加一条消息：只在「窗口已停在末尾、且不在多选」时可用。
   * 发送走这条路径就不必整段重建消息流，省掉一次 Markdown 重排的卡顿。
   * 返回 false 时调用方应回落到 renderMessages。
   */
  function appendMessage(tabId: string, message: UniversalMessage, index: number): boolean {
    const messagesEl = messagesOf(tabId);
    const latest = latestMessages.get(tabId);
    if (!messagesEl || !latest) return false;
    if (messageSelection.has(tabId)) return false;
    if (messagesEl.querySelector("[data-load-newer]")) return false;
    const already = latest.length === index + 1 && latest[index]?.id === message.id;
    if (!already && latest.length !== index) return false;
    const scroller = panelOf(tabId)?.querySelector<HTMLElement>(".conv-scroll");
    const pinnedGap = scroller ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight : 0;
    const wasEmpty = messagesEl.querySelector(".conversation-empty") !== null;
    if (!already) latest.push(message);
    if (!latestFirstMessageId.get(tabId)) latestFirstMessageId.set(tabId, message.id);
    latestMessageTotal.set(tabId, latest.length);
    if (!messageWindowStart.has(tabId)) messageWindowStart.set(tabId, 0);
    messageWindowEnd.set(tabId, latest.length);
    if (wasEmpty) messagesEl.innerHTML = "";
    messagesEl.insertAdjacentHTML("beforeend", messageHtml(message, index, tabId));
    hardenCodeBlocks(messagesEl);
    const pinned = Boolean(scroller) && pinnedGap < STREAM_PIN_THRESHOLD_PX;
    if (pinned) stickyBottom.set(tabId, true);
    watchGrowth(tabId, messagesEl);
    // 附件缩略图是异步解出来的：Blob 换成 URL、图片解码完之后气泡才定型。
    // 只在插入时贴一次底会留下一条缝（新消息被挤到视口外），所以解码完再补一次。
    void hydrateAttachmentImages(messagesEl).then(() => {
      if (!pinned || !scroller?.isConnected) return;
      scroller.scrollTop = scroller.scrollHeight;
    });
    if (pinned) scroller!.scrollTop = scroller!.scrollHeight;
    return true;
  }

  /**
   * 只重绘一条消息（重新生成、切换候选时用）。
   * 整段重建会清零 scrollTop 并把几十个气泡重新排版，用户看到的就是「跳到首条 + 卡一下」；
   * 这里替换单个 `.message` 节点，滚动位置按原来的贴底/位置恢复。
   * 返回 false 表示该消息不在当前渲染窗口里，调用方应回落到整段重建。
   */
  function updateMessage(tabId: string, index: number, message: UniversalMessage): boolean {
    const panel = panelOf(tabId);
    const messagesEl = messagesOf(tabId);
    const latest = latestMessages.get(tabId);
    if (!panel || !messagesEl || !latest) return false;
    const target = messagesEl.querySelector<HTMLElement>(`.message[data-message-index="${index}"]`);
    if (!target) return false;
    const scroller = panel.querySelector<HTMLElement>(".conv-scroll");
    const previousTop = scroller?.scrollTop ?? 0;
    const pinnedGap = scroller ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight : Number.POSITIVE_INFINITY;
    const template = document.createElement("template");
    template.innerHTML = messageHtml(message, index, tabId);
    const next = template.content.firstElementChild;
    if (!next) return false;
    const wasHighlighted = target.classList.contains("is-search-target");
    target.replaceWith(next);
    if (wasHighlighted) next.classList.add("is-search-target");
    if (next instanceof HTMLElement) hardenCodeBlocks(next);
    void hydrateAttachmentImages(messagesEl);
    if (latest[index]) latest[index] = message;
    if (scroller) {
      const pinned = pinnedGap < STREAM_PIN_THRESHOLD_PX;
      if (pinned) {
        stickyBottom.set(tabId, true);
        watchGrowth(tabId, messagesEl);
      } else {
        stickyBottom.set(tabId, false);
      }
      // 换节点后布局要下一帧才生效，滚动位置统一放到 rAF 里恢复：
      // 贴底的继续贴底，看历史的保持原来的位置。贴底的再补一帧，
      // 因为候选版本切换器在同一帧后才把高度定下来。
      window.requestAnimationFrame(() => {
        if (!scroller.isConnected) return;
        scroller.scrollTop = pinned
          ? scroller.scrollHeight
          : Math.min(previousTop, Math.max(0, scroller.scrollHeight - scroller.clientHeight));
        if (!pinned) return;
        window.setTimeout(() => {
          if (scroller.isConnected) scroller.scrollTop = scroller.scrollHeight;
        }, 0);
      });
    }
    return true;
  }

  /** 搜索命中旧消息：扩窗、滚动到目标并短暂点亮，不改动对话数据。 */
  function revealMessage(tabId: string, index: number): void {
    const messages = latestMessages.get(tabId);
    if (!messages || index < 0 || index >= messages.length) return;
    stickyBottom.set(tabId, false);
    const start = messageWindowStart.get(tabId) ?? 0;
    const end = messageWindowEnd.get(tabId) ?? messages.length;
    if (index < start || index >= end) {
      // 跳旧消息时只保留目标附近一段，不把整条几千条的消息流一次性渲染出来。
      const nextStart = Math.max(0, index - 20);
      messageWindowStart.set(tabId, nextStart);
      messageWindowEnd.set(tabId, Math.min(messages.length, nextStart + MESSAGE_WINDOW_SIZE + 20));
      renderMessages(tabId, messages);
    }
    window.requestAnimationFrame(() => {
      const panel = panelOf(tabId);
      const scroller = panel?.querySelector<HTMLElement>(".conv-scroll");
      const messageEl = panel?.querySelector<HTMLElement>(`.message[data-message-index="${index}"]`);
      if (!scroller || !messageEl) return;
      // 与大纲跳转同一口径：offsetTop 依赖 offsetParent，按滚动区相对位置换算。
      const top = messageEl.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      scroller.scrollTo({ top: Math.max(0, top - 24), behavior: "smooth" });
      messageEl.classList.add("is-search-target");
      window.setTimeout(() => messageEl.classList.remove("is-search-target"), 1600);
    });
  }


  /** 朗读高亮：按渲染后的段落文字做宽松匹配；匹配不到就退回整块正文。 */
  function speechProbe(text: string): string {
    return text.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 24);
  }

  function clearSpeechHighlight(tabId?: string): void {
    const root: ParentNode | undefined = tabId ? panelOf(tabId) : document;
    root?.querySelectorAll<HTMLElement>(".is-speech-current").forEach((element) => {
      element.classList.remove("is-speech-current");
    });
  }

  function highlightSpeechSegment(tabId: string, index: number, text: string, scroll: boolean): void {
    const panel = panelOf(tabId);
    if (!panel) return;
    clearSpeechHighlight(tabId);
    const message = panel.querySelector<HTMLElement>(`.message[data-message-index="${index}"]`);
    const content = message?.querySelector<HTMLElement>(".message-content");
    if (!content) return;
    const probe = speechProbe(text);
    const nodes = [...content.querySelectorAll<HTMLElement>("p, li, blockquote, h1, h2, h3, h4, pre, td, th")];
    const target = probe
      ? nodes.find((node) => speechProbe(node.textContent ?? "").includes(probe))
      : undefined;
    const highlight = target ?? nodes[0] ?? content;
    highlight.classList.add("is-speech-current");
    if (scroll && typeof highlight.scrollIntoView === "function") {
      highlight.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
    }
  }

  function beginStream(tabId: string, index: number, model?: string): void {
    const messagesEl = messagesOf(tabId);
    if (!messagesEl) return;
    messagesEl.querySelector(".conversation-empty")?.remove();
    prepareStreamState(tabId);
    messagesEl.insertAdjacentHTML("beforeend", streamArticleHtml(index, model));
    scrollToBottom(tabId);
  }

  function prepareStreamState(tabId: string): void {
    streams.set(tabId, {
      latest: "",
      frame: 0,
      steps: 0,
      lastSeenLength: 0,
      renderedLength: 0,
      lastFullAt: 0,
    });
  }

  function streamArticleHtml(index: number, model?: string): string {
    return `<article class="message is-assistant is-streaming" data-message-index="${index}">
        <div class="message-body">
          <header class="message-meta"><span class="message-index" aria-label="消息编号">${String(index + 1).padStart(2, "0")}</span><span class="message-role">MEMORY AI</span><span class="message-model">${escapeHtml(model || "本地记忆")}</span><time>正在生成</time></header>
          <div class="message-tool-steps-slot" data-stream-steps hidden></div>
          <div class="message-content"><span class="typing-dots"><i></i><i></i><i></i></span></div>
        </div>
      </article>`;
  }

  /**
   * 在指定消息位置开始流式输出：换掉原气泡的外壳但保留同一编号，
   * 后续 append/finish 与发送流程共用同一套状态，不会留下「两条同号气泡」。
   */
  function beginStreamAt(tabId: string, index: number, model?: string): void {
    const messagesEl = messagesOf(tabId);
    if (!messagesEl) return;
    const existing = messagesEl.querySelector<HTMLElement>(`.message[data-message-index="${index}"]`);
    prepareStreamState(tabId);
    if (!existing) {
      messagesEl.insertAdjacentHTML("beforeend", streamArticleHtml(index, model));
      scrollToBottom(tabId);
      return;
    }
    existing.outerHTML = streamArticleHtml(index, model);
  }

  /** 流式工具步骤整体替换；步骤只增不减，空列表隐藏整块。 */
  function updateStreamSteps(tabId: string, steps: UniversalMessage["toolSteps"]): void {
    const state = streams.get(tabId);
    if (!state) return;
    const slot = messagesOf(tabId)?.querySelector<HTMLElement>(".message.is-streaming [data-stream-steps]");
    if (!slot) return;
    const html = toolStepsLiveHtml(steps ?? []);
    slot.hidden = !html;
    slot.innerHTML = html;
    const count = steps?.length ?? 0;
    if (count !== state.steps) {
      state.steps = count;
      scrollToBottom(tabId);
    }
  }

  function streamingContent(tabId: string): HTMLElement | null {
    const messagesEl = messagesOf(tabId);
    return messagesEl?.querySelector<HTMLElement>(".message.is-streaming .message-content") ?? null;
  }

  /** 流式正文拆成「已渲染 Markdown 区」和「纯文本尾段」；尾段只写文本，不解析。 */
  function streamParts(target: HTMLElement): { md: HTMLElement; tail: HTMLElement } {
    let md = target.querySelector<HTMLElement>("[data-stream-md]");
    let tail = target.querySelector<HTMLElement>("[data-stream-tail]");
    if (!md || !tail) {
      target.textContent = "";
      md = document.createElement("div");
      md.dataset.streamMd = "";
      tail = document.createElement("span");
      tail.dataset.streamTail = "";
      target.append(md, tail);
    }
    return { md, tail };
  }

  /** 用户仍贴着底部才跟随滚动；上滑回看历史时不被强行拉回。 */
  function followStream(tabId: string): void {
    const scroller = panelOf(tabId)?.querySelector<HTMLElement>(".conv-scroll");
    if (!scroller) return;
    if (!isPinnedToBottom(scroller.scrollTop, scroller.scrollHeight, scroller.clientHeight)) return;
    scrollToBottom(tabId);
  }

  /** 整段 Markdown 重排：只在块边界、节流到点、以及结束这三处发生。 */
  function renderStreamFull(
    target: HTMLElement,
    text: string,
    state: { renderedLength: number; lastFullAt: number },
    final = false,
  ): void {
    const { md, tail } = streamParts(target);
    md.innerHTML = renderMarkdown(final ? text : repairStreamingMarkdown(text));
    hardenCodeBlocks(md);
    tail.textContent = "";
    state.renderedLength = text.length;
    state.lastFullAt = performance.now();
  }

  function appendStreamChunk(tabId: string, chunk: string): void {
    const state = streams.get(tabId);
    if (!state) return;
    state.latest = chunk;
    if (state.frame) return;
    state.frame = window.requestAnimationFrame(() => {
      state.frame = 0;
      const target = streamingContent(tabId);
      if (!target) return;
      const delta = state.latest.slice(state.lastSeenLength);
      state.lastSeenLength = state.latest.length;
      const mode = planStreamRender({
        sinceFullRenderMs: performance.now() - state.lastFullAt,
        delta,
        renderedLength: state.renderedLength,
        latestLength: state.latest.length,
      });
      if (mode === "full") {
        renderStreamFull(target, state.latest, state);
      } else {
        streamParts(target).tail.textContent = plainStreamTail(state.latest.slice(state.renderedLength));
      }
      followStream(tabId);
    });
  }

  function finishStream(tabId: string): void {
    const state = streams.get(tabId);
    if (!state) return;
    if (state.frame) window.cancelAnimationFrame(state.frame);
    state.frame = 0;
    const target = streamingContent(tabId);
    if (target && state.latest) {
      renderStreamFull(target, state.latest, state, true);
    }
    streams.delete(tabId);
    scrollToBottom(tabId);
  }

  function setRegenerating(tabId: string, index: number, loading: boolean): void {
    const button = messagesOf(tabId)?.querySelector<HTMLButtonElement>(
      `.message[data-message-index="${index}"] [data-action="regenerate-message"]`,
    );
    if (!button) return;
    button.disabled = loading;
    button.classList.toggle("is-loading", loading);
    button.setAttribute("aria-busy", String(loading));
  }

  function bindActions(root: HTMLElement): void {
    root.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      // 多选工具条按钮（挂在 .conversation-body 上，不属于任何一条消息）。
      const selectAction = target.closest<HTMLElement>("[data-select-action]")?.dataset.selectAction;
      if (selectAction) {
        const tabId = target.closest<HTMLElement>(".tab-panel")?.dataset.tabId ?? host.getActiveTabId();
        const selection = selectionOf(tabId);
        if (!selection) return;
        if (selectAction === "exit") exitMessageSelection(tabId);
        else if (selectAction === "all") toggleSelectAll(tabId);
        else if (selection.size === 0) return;
        else if (selectAction === "copy") options.onCopyMessages([...selection].sort((a, b) => a - b));
        else if (selectAction === "delete") options.onDeleteMessages([...selection].sort((a, b) => a - b));
        return;
      }
      const actionEl = target.closest<HTMLElement>("[data-action]");
      // 「回到顶部」是面板级按钮，不在消息容器内，先于消息操作分发。
      if (actionEl?.dataset.action === "scroll-top") {
        const tabId = actionEl.closest<HTMLElement>(".tab-panel")?.dataset.tabId ?? host.getActiveTabId();
        scrollToTop(tabId);
        return;
      }
      const quickPromptBtn = target.closest<HTMLElement>("[data-quick-prompt]");
      if (quickPromptBtn?.dataset.quickPrompt) {
        options.onQuickPrompt?.(quickPromptBtn.dataset.quickPrompt);
        return;
      }
      if (!target.closest("[data-messages]")) return;
      const article = target.closest<HTMLElement>("[data-message-index]");
      const index = Number(article?.dataset.messageIndex);
      if (!Number.isInteger(index)) return;
      const tabId = article?.closest<HTMLElement>(".tab-panel")?.dataset.tabId ?? host.getActiveTabId();
      // 进入/退出多选：入口与复制、重新生成放在同一栏。
      if (actionEl?.dataset.action === "select-message") {
        if (messageSelection.has(tabId)) exitMessageSelection(tabId);
        else enterMessageSelection(tabId, index);
        return;
      }
      // 选择态下点击消息任意位置（含正文）= 勾选/取消，不触发单条操作。
      if (messageSelection.has(tabId)) {
        toggleSelection(tabId, index);
        return;
      }
      if (!actionEl?.dataset.action) return;
      const imageEl = target.closest<HTMLElement>("[data-attachment-image]");
      if (imageEl?.dataset.attachmentImage) {
        event.preventDefault();
        void openAttachmentPreview(
          imageEl.dataset.attachmentImage,
          imageEl.dataset.attachmentName ?? "图片",
        );
        return;
      }
      switch (actionEl.dataset.action) {
        case "star-message":
          options.onToggleStar?.(index);
          break;
        case "speak-message":
          options.onSpeak(index);
          break;
        case "stop-speech":
          options.onStopSpeech();
          break;
        case "retry-speech":
          options.onRetrySpeech(index);
          break;
        case "copy-message":
          options.onCopyMessage(index);
          break;
        case "quote-message":
          options.onQuote(index);
          break;
        case "regenerate-message":
          options.onRegenerate(index);
          break;
        case "continue-message":
          options.onContinue(index);
          break;
        case "delete-message":
          options.onDeleteMessage(index);
          break;
        case "fork-message":
          options.onFork(index);
          break;
        case "variant-prev":
          options.onChangeVariant(index, "prev");
          break;
        case "variant-next":
          options.onChangeVariant(index, "next");
          break;
        default:
          break;
      }
    });
  }

  return {
    renderMessages,
    appendMessage,
    updateMessage,
    revealMessage,
    beginStream,
    beginStreamAt,
    appendStreamChunk,
    updateStreamSteps,
    finishStream,
    markStopped: (messageId) => stoppedMessageIds.add(messageId),
    scrollToBottom,
    unpin: (tabId: string) => stickyBottom.set(tabId, false),
    scrollToTop,
    setRegenerating,
    bindActions,
    exitMessageSelection,
    highlightSpeechSegment,
    clearSpeechHighlight,
  };
}
