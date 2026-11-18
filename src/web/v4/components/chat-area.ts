import { escapeHtml } from "../../html";
import { hardenCodeBlocks, renderMarkdown } from "../../markdown";
import { bindCitationJump, decorateCitations } from "../citations";
import { getAttachment } from "../db";
import type { UniversalMessage } from "../types";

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
  onRegenerate(index: number): void;
  onDeleteMessage(index: number): void;
  onFork(index: number): void;
  onChangeVariant(index: number, direction: "prev" | "next"): void;
  /** 消息级多选：批量复制选中消息正文。 */
  onCopyMessages(indexes: number[]): void;
  /** 消息级多选：批量删除选中消息（精确索引，可撤销）。 */
  onDeleteMessages(indexes: number[]): void;
}

export interface ChatAreaApi {
  /** 全量渲染消息列表（切换对话、数据更新时用）。 */
  renderMessages(tabId: string, messages: UniversalMessage[]): void;
  /** 插入流式占位气泡（打字点动画）。model 用于卡页眉提前显示模型名。 */
  beginStream(tabId: string, index: number, model?: string): void;
  /** 增量追加流式文本，内部按帧节流。 */
  appendStreamChunk(tabId: string, chunk: string): void;
  /** 流式结束：取消待渲染帧，补一次最终 Markdown。 */
  finishStream(tabId: string): void;
  /** 标记某条回答被用户手动停止，渲染时显示「已停止」。 */
  markStopped(messageId: string): void;
  scrollToBottom(tabId: string): void;
  scrollToTop(tabId: string): void;
  /** 重新生成进行中时让该条操作栏的刷新按钮禁用并旋转。 */
  setRegenerating(tabId: string, index: number, loading: boolean): void;
  /** 绑定消息级操作（复制/重新生成/分支/删除/版本切换）。 */
  bindActions(root: HTMLElement): void;
  /** 退出消息级多选（批量删除后由外部调用）。 */
  exitMessageSelection(tabId: string): void;
}

const EMPTY_HTML = `<div class="conversation-empty relative mx-auto flex w-full max-w-[620px] flex-col items-center pt-[12vh] text-center text-muted-foreground">
      <div class="spotlight-glow" aria-hidden="true"></div>
      <span class="empty-orbit relative z-[1]">◎</span>
      <h2 class="relative z-[1] mb-2 mt-0 text-[19px] font-semibold text-foreground">把一个问题留给记忆</h2>
      <p class="relative z-[1] mx-auto max-w-[440px] text-xs leading-[1.7] text-muted-foreground">回答会与当前对话的历史上下文一起发给模型；结束后自动写入本地记忆库。</p>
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
};

export function createChatArea(host: ChatAreaHost, options: ChatAreaOptions): ChatAreaApi {
  const streams = new Map<string, { latest: string; frame: number }>();
  /** 被手动停止的回答 id；仅本会话内有效，用于渲染「已停止」标记。 */
  const stoppedMessageIds = new Set<string>();
  /** 消息级多选：key = tabId，存在即为选择模式；值为选中的消息索引。 */
  const messageSelection = new Map<string, Set<number>>();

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
    const total = messagesEl.querySelectorAll<HTMLElement>(".message").length;
    if (selection.size >= total) selection.clear();
    else for (let index = 0; index < total; index += 1) selection.add(index);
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

  function scrollToBottom(tabId: string): void {
    const scroller = panelOf(tabId)?.querySelector<HTMLElement>(".conv-scroll");
    if (!scroller) return;
    // 强制瞬时跳转：CSS 的 smooth 会让首次定位停在半路，之后再校正一次。
    const previous = scroller.style.scrollBehavior;
    scroller.style.scrollBehavior = "auto";
    const jump = (): void => {
      scroller.scrollTop = scroller.scrollHeight;
    };
    jump();
    window.requestAnimationFrame(() => {
      jump();
      scroller.style.scrollBehavior = previous;
    });
  }

  function scrollToTop(tabId: string): void {
    const scroller = panelOf(tabId)?.querySelector<HTMLElement>(".conv-scroll");
    if (scroller) scroller.scrollTop = 0;
  }

  function messageHtml(message: UniversalMessage, index: number, tabId = host.getActiveTabId()): string {
    const isUser = message.role === "user";
    const isSystem = message.role === "system";
    const refs = !isUser && !isSystem ? message.memoryRefs ?? [] : [];
    // 编号与 Prompt 里的 [记忆 N] 一致：单行横向滑动，不换行堆叠。
    const memoryRefs = refs.length
      ? `<div class="message-refs">
        ${refs
          .map(
            (ref, refIndex) =>
              `<button type="button" class="message-ref-pill" data-memory-conversation="${escapeHtml(ref.conversationId)}" data-cite-index="${refIndex + 1}" title="[${refIndex + 1}]《${escapeHtml(ref.title)}》"><span class="message-ref-index">[${refIndex + 1}]</span>来自《${escapeHtml(ref.title)}》</button>`,
          )
          .join("")}
      </div>`
      : "";
    const thinking = message.thinking?.trim()
      ? `<details class="message-thinking">
        <summary>思考过程</summary>
        <div class="message-thinking-body">${escapeHtml(message.thinking)}</div>
      </details>`
      : "";
    const usage = message.usage;
    const tokens = usage ? usage.promptTokens + usage.completionTokens : 0;
    const stopped = stoppedMessageIds.has(message.id);
    // 卡页眉统一口径：模型名 + 「推理完成 · N tokens」+ 时间；停止时改「已停止」。
    const tokenText = tokens > 0 ? `${stopped ? "已停止" : "推理完成"} · ${formatTokenCount(tokens)} tokens` : "";
    const metaInfo = isUser || isSystem
      ? ""
      : `<span class="message-model">${escapeHtml(message.model || message.providerName || host.conversationModel(tabId) || "本地记忆")}</span>
        ${tokenText ? `<span class="message-tokens">${escapeHtml(tokenText)}</span>` : ""}
        ${stopped && !tokenText ? `<span class="message-stopped">已停止</span>` : ""}`;
    // 只有 AI 回复带操作栏：复制 / 重新生成 / 创建分支 / 多选 / 删除（5 个内联图标）。
    // 桌面悬停消息时淡入；移动端由长按给 .message 加 .is-actions-open 后显示。
    let actions = "";
    if (!isUser && !isSystem) {
      actions = `<div class="message-actions" data-message-index="${index}">
        <button type="button" class="msg-action" data-action="copy-message" data-message-index="${index}" title="复制文本" aria-label="复制">${ICONS.copy}</button>
        <button type="button" class="msg-action" data-action="regenerate-message" data-message-index="${index}" title="重新生成这条回复" aria-label="重新生成">${ICONS.refresh}</button>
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
        : "MEMORY AI";
    // 有 key 的图片懒加载原图；其余附件保持只读卡片并明确标注未随包导入。
    const attachmentsHtml = message.attachments?.length
      ? `<div class="message-attachments">
        ${message.attachments
          .map((attachment) => {
            const size = formatFileSize(attachment.size);
            const isImage = /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(attachment.name);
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
              <span class="message-attachment-meta">${size ? `${escapeHtml(size)} · ` : ""}${isImage ? "原图未随导出包导入" : "原文件未随导出包导入"}</span>
            </span>
          </div>`;
          })
          .join("")}
      </div>`
      : "";
    // 只有附件的消息不再渲染空正文气泡，避免出现一条空白横线。
    // [1] [2] 角标在 Markdown 渲染后再装饰，编号上限＝本条消息的来源条数。
    const contentHtml =
      shownContent.trim() || !attachmentsHtml
        ? `<div class="message-content ${bubbleClass}">${decorateCitations(renderMarkdown(shownContent), refs.length)}</div>`
        : "";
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
      ${contentHtml}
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
    if (messages.length === 0) {
      messagesEl.innerHTML = EMPTY_HTML;
      messagesEl.classList.remove("is-selecting");
      selectionBarOf(tabId)?.remove();
      return;
    }
    messagesEl.innerHTML = messages.map((message, index) => messageHtml(message, index, tabId)).join("");
    hardenCodeBlocks(messagesEl);
    bindCitationJump(messagesEl);
    void hydrateAttachmentImages(messagesEl);
    if (messageSelection.has(tabId)) renderSelectionUi(tabId);
  }

  function beginStream(tabId: string, index: number, model?: string): void {
    const messagesEl = messagesOf(tabId);
    if (!messagesEl) return;
    messagesEl.querySelector(".conversation-empty")?.remove();
    streams.set(tabId, { latest: "", frame: 0 });
    messagesEl.insertAdjacentHTML(
      "beforeend",
      `<article class="message is-assistant is-streaming" data-message-index="${index}">
        <div class="message-body">
          <header class="message-meta"><span class="message-index" aria-label="消息编号">${String(index + 1).padStart(2, "0")}</span><span class="message-role">MEMORY AI</span><span class="message-model">${escapeHtml(model || "本地记忆")}</span><time>正在生成</time></header>
          <div class="message-content"><span class="typing-dots"><i></i><i></i><i></i></span></div>
        </div>
      </article>`,
    );
    scrollToBottom(tabId);
  }

  function streamingContent(tabId: string): HTMLElement | null {
    const messagesEl = messagesOf(tabId);
    return messagesEl?.querySelector<HTMLElement>(".message.is-streaming .message-content") ?? null;
  }

  function appendStreamChunk(tabId: string, chunk: string): void {
    const state = streams.get(tabId);
    if (!state) return;
    state.latest = chunk;
    if (state.frame) return;
    state.frame = window.requestAnimationFrame(() => {
      state.frame = 0;
      const target = streamingContent(tabId);
      if (target) {
        target.innerHTML = renderMarkdown(state.latest);
        hardenCodeBlocks(target);
      }
      scrollToBottom(tabId);
    });
  }

  function finishStream(tabId: string): void {
    const state = streams.get(tabId);
    if (!state) return;
    if (state.frame) window.cancelAnimationFrame(state.frame);
    state.frame = 0;
    const target = streamingContent(tabId);
    if (target && state.latest) {
      target.innerHTML = renderMarkdown(state.latest);
      hardenCodeBlocks(target);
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
        case "copy-message":
          options.onCopyMessage(index);
          break;
        case "regenerate-message":
          options.onRegenerate(index);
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
    beginStream,
    appendStreamChunk,
    finishStream,
    markStopped: (messageId) => stoppedMessageIds.add(messageId),
    scrollToBottom,
    scrollToTop,
    setRegenerating,
    bindActions,
    exitMessageSelection,
  };
}
