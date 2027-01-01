import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import { hardenCodeBlocks, hardenImages, hardenLinks, renderMarkdown } from "../../../markdown";
import { stripPromptFileBlocks } from "../../attached-files";
import { stripBracketCitations } from "../../citations";
import {
  fallbackSiteIcon,
  sourceDateLabel,
  sourceLabel,
  sourceSnippetLabel,
} from "../../components/source-card";
import { toolStepSummary } from "../../components/tool-timeline";
import { getAttachment } from "../../db";
import { safeExternalUrl } from "../../external";
import { escapeHtml, escapeRegExp } from "../../../html";
import { STREAM_FULL_RENDER_INTERVAL_MS, planStreamRender } from "../../stream-render";
import { repairStreamingMarkdown } from "../../stream-repair";
import type { ToolStep, UniversalAttachment, UniversalMessage, WebSource } from "../../types";
import { cacheHitRate } from "../../usage";
import { Icon } from "../components/Icon";
import { Popover } from "../components/Popover";
import { formatShortDate } from "../store/useAppStore";
import {
  ATTACHMENT_URL_CACHE_LIMIT,
  LruCache,
  REFINE_PRESETS,
  copyToClipboard,
  formatFileSize,
  formatMemoryRefScore,
  formatTokenCount,
  getMessageDisplayContent,
  terminalNoticeText,
} from "./view-helpers";

/** 已解码的附件 URL LRU 缓存；淘汰时自动 revokeObjectURL 防止内存泄漏。 */
const attachmentUrlCache = new LruCache<string, string>(
  ATTACHMENT_URL_CACHE_LIMIT,
  (_key, url) => {
    if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(url);
    }
  },
);

interface CodeBlockToggleState {
  numbered: boolean;
  wrap: boolean;
}

/** 按消息 ID 保存每个代码块的行号 / 换行开关，跨流式重排与虚拟列表卸载复用。 */
const codeToggleCache = new LruCache<string, Map<number, CodeBlockToggleState>>(128);

function getMessageCodeToggleMap(messageId: string): Map<number, CodeBlockToggleState> {
  let map = codeToggleCache.get(messageId);
  if (!map) {
    map = new Map<number, CodeBlockToggleState>();
    codeToggleCache.set(messageId, map);
  }
  return map;
}

function applyCodeBlockToggleState(
  pre: HTMLElement,
  state: CodeBlockToggleState | undefined,
): void {
  if (!state) return;
  const lineBtn = pre.querySelector<HTMLButtonElement>('.code-tool-btn[aria-label="切换代码行号"]');
  const wrapBtn = pre.querySelector<HTMLButtonElement>('.code-tool-btn[aria-label="切换自动换行"]');
  const codeEl = pre.querySelector("code");

  if (state.numbered) {
    pre.classList.add("is-numbered");
    lineBtn?.classList.add("is-active");
    if (codeEl && !codeEl.dataset.linesWrapped) {
      const rawCode = codeEl.textContent ?? "";
      const lines = rawCode.replace(/\n$/, "").split("\n");
      codeEl.innerHTML = lines
        .map((line) => `<span class="code-line">${escapeHtml(line) || " "}</span>`)
        .join("");
      codeEl.dataset.linesWrapped = "1";
    }
  }
  if (state.wrap) {
    pre.classList.add("is-wrap");
    wrapBtn?.classList.add("is-active");
  }
}

function clearChatFindMarks(root: HTMLElement): void {
  const marks = root.querySelectorAll<HTMLElement>("mark.chat-find-mark");
  if (marks.length === 0) return;
  marks.forEach((mark) => {
    const text = document.createTextNode(mark.textContent ?? "");
    mark.parentNode?.replaceChild(text, mark);
  });
  root.normalize();
}

function highlightInChatMatches(
  root: HTMLElement,
  rawQuery: string,
  activeOccurrence: number | null,
): void {
  clearChatFindMarks(root);
  const query = rawQuery.trim();
  if (!query) return;
  const pattern = new RegExp(escapeRegExp(query), "gi");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    const parent = current.parentElement;
    if (!parent?.closest(".code-toolbar")) {
      nodes.push(current as Text);
    }
    current = walker.nextNode();
  }

  let occurrence = 0;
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
      mark.className =
        activeOccurrence !== null && occurrence === activeOccurrence
          ? "chat-find-mark is-current"
          : "chat-find-mark";
      mark.textContent = match[0];
      fragment.append(mark);
      occurrence += 1;
      lastIndex = match.index + match[0].length;
      if (match[0].length === 0) pattern.lastIndex += 1;
    }
    if (lastIndex < value.length) {
      fragment.append(document.createTextNode(value.slice(lastIndex)));
    }
    node.parentNode?.replaceChild(fragment, node);
  }
}

async function resolveAttachmentUrl(key: string): Promise<string | null> {
  const cached = attachmentUrlCache.get(key);
  if (cached) return cached;
  try {
    const stored = await getAttachment(key);
    if (!stored) return null;
    const url = URL.createObjectURL(stored.blob);
    attachmentUrlCache.set(key, url);
    return url;
  } catch {
    return null;
  }
}

function AttachmentImageFigure({
  attachment,
  onOpenLightbox,
}: {
  attachment: UniversalAttachment;
  onOpenLightbox: (src: string, name: string) => void;
}) {
  const key = attachment.key!;
  const [url, setUrl] = useState<string | null>(() => attachmentUrlCache.get(key) ?? null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let active = true;
    const cached = attachmentUrlCache.get(key);
    if (cached) {
      setUrl(cached);
      setMissing(false);
      return;
    }
    void resolveAttachmentUrl(key).then((resolved) => {
      if (!active) return;
      if (resolved) {
        setUrl(resolved);
        setMissing(false);
      } else {
        setMissing(true);
      }
    });
    return () => {
      active = false;
    };
  }, [key]);

  const size = formatFileSize(attachment.size);
  const caption = `${attachment.name}${size ? ` · ${size}` : ""}${missing ? " · 原图未随导出包导入" : ""}`;

  return (
    <button
      className={`message-attachment-figure${missing ? " is-missing" : ""}`}
      type="button"
      onClick={() => {
        if (url) onOpenLightbox(url, attachment.name);
      }}
    >
      {url ? <img src={url} alt={attachment.name} loading="lazy" decoding="async" /> : null}
      <span className="message-attachment-caption">{caption}</span>
    </button>
  );
}

function SourceCardItem({ source }: { source: WebSource }) {
  const safe = safeExternalUrl(source.url);
  const site = sourceLabel(source);
  const date = sourceDateLabel(source.publishedAt);
  const snippet = sourceSnippetLabel(source.snippet);
  const meta = [site, date].filter(Boolean).join(" · ") || site;
  const explicit = source.siteIcon ? safeExternalUrl(source.siteIcon) : null;
  const iconUrl = explicit ?? safeExternalUrl(fallbackSiteIcon(source.url) ?? "");
  const letter = site.trim().slice(0, 1).toUpperCase() || "?";
  const [iconFailed, setIconFailed] = useState(false);

  return (
    <a
      className={`message-source-card${safe ? "" : " is-unsafe"}`}
      href={safe ?? "#"}
      data-external-url={source.url}
      target="_blank"
      rel="noopener noreferrer"
      title={source.title}
      onClick={(e) => {
        if (!safe) e.preventDefault();
      }}
    >
      <span className="message-source-meta">
        <span
          className={`message-source-icon${iconUrl && !iconFailed ? " has-icon" : ""}${iconFailed ? " is-missing" : ""}`}
          aria-hidden="true"
        >
          {iconUrl && !iconFailed ? (
            <img
              className="message-source-icon-img"
              src={iconUrl}
              alt=""
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setIconFailed(true)}
            />
          ) : null}
          <span className="message-source-icon-letter">{letter}</span>
        </span>
        <span className="message-source-meta-text">{meta}</span>
      </span>
      <span className="message-source-title">{source.title}</span>
      {snippet ? <span className="message-source-snippet">{snippet}</span> : null}
    </a>
  );
}

function ToolStepList({ steps }: { steps: ToolStep[] }) {
  return (
    <div className="tool-step-list">
      {steps.map((step) => {
        const label =
          step.kind === "search"
            ? step.queries?.filter(Boolean).length
              ? `检索：${step.queries.filter(Boolean).join("、")}`
              : "检索网页"
            : step.title || step.url || "打开页面";
        const status =
          step.status === "running"
            ? "进行中"
            : step.status === "failed"
              ? step.error
                ? `失败：${step.error}`
                : "失败"
              : "";
        return (
          <div
            key={`${step.step}-${step.kind}`}
            className={`tool-step is-${step.status}`}
            data-tool-step={step.step}
            data-tool-kind={step.kind}
          >
            <span className="tool-step-dot" aria-hidden="true" />
            <span className="tool-step-label">{label}</span>
            {status ? <span className="tool-step-status">{status}</span> : null}
          </div>
        );
      })}
    </div>
  );
}

export interface MessageItemProps {
  message: UniversalMessage;
  index: number;
  conversationSource?: "import" | "api";
  conversationModel?: string;
  isStreaming: boolean;
  isRegenerating: boolean;
  isSpeaking: boolean;
  isHighlighted: boolean;
  selectingMode: boolean;
  isPicked: boolean;
  findQuery?: string;
  activeFindOccurrence?: number | null;
  onTogglePick: (index: number) => void;
  onEnterSelect: (index: number) => void;
  onToggleStar: (index: number) => void;
  onSpeak: (index: number) => void;
  onStopSpeech: () => void;
  onQuote: (index: number) => void;
  onRegenerate: (index: number) => void;
  onRegenerateWithInstruction?: (index: number, instruction: string) => void;
  onEditAndResend?: (index: number, nextContent: string) => void;
  onContinue: (index: number) => void;
  onFork: (index: number) => void;
  onDelete: (index: number) => void;
  onSwitchVariant: (index: number, delta: -1 | 1) => void;
  onOpenMemoryRef: (conversationId: string, messageIndex?: number) => void;
  onOpenLightbox: (src: string, name: string) => void;
  onCopied?: () => void;
}

export const MessageItem = memo(function MessageItem({
  message,
  index,
  conversationSource,
  conversationModel,
  isStreaming,
  isRegenerating,
  isSpeaking,
  isHighlighted,
  selectingMode,
  isPicked,
  findQuery = "",
  activeFindOccurrence = null,
  onTogglePick,
  onEnterSelect,
  onToggleStar,
  onSpeak,
  onStopSpeech,
  onQuote,
  onRegenerate,
  onRegenerateWithInstruction,
  onEditAndResend,
  onContinue,
  onFork,
  onDelete,
  onSwitchVariant,
  onOpenMemoryRef,
  onOpenLightbox,
  onCopied,
}: MessageItemProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  const [refineOpen, setRefineOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState("");
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);

  const isUser = message.role === "user";
  const isSystem = message.role === "system";
  const isAssistant = !isUser && !isSystem;

  const alternatives = message.alternatives ?? [];
  const activeVariant = Math.min(
    Math.max(message.activeVariant ?? Math.max(0, alternatives.length - 1), 0),
    Math.max(alternatives.length - 1, 0),
  );
  const shownContent = getMessageDisplayContent(message);

  const files = message.files ?? [];
  const cleanContent = useMemo(() => {
    const stripped = stripBracketCitations(shownContent);
    return files.length > 0 ? stripPromptFileBlocks(stripped) : stripped;
  }, [shownContent, files.length]);

  // 150ms 流式节流：块边界或满 150ms 才重跑完整 Markdown/DOMPurify 管线，结束时必出完整版。
  const [throttledContent, setThrottledContent] = useState<string>(cleanContent);
  const lastRenderAtRef = useRef<number>(0);
  const lastRenderedLenRef = useRef<number>(0);
  const throttleTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (throttleTimerRef.current !== null) {
      window.clearTimeout(throttleTimerRef.current);
      throttleTimerRef.current = null;
    }

    if (!isStreaming) {
      lastRenderAtRef.current = Date.now();
      lastRenderedLenRef.current = cleanContent.length;
      setThrottledContent(cleanContent);
      return;
    }

    const now = Date.now();
    const delta =
      cleanContent.length >= lastRenderedLenRef.current
        ? cleanContent.slice(lastRenderedLenRef.current)
        : cleanContent;
    const sinceFullRenderMs =
      lastRenderAtRef.current > 0 ? now - lastRenderAtRef.current : Number.POSITIVE_INFINITY;

    const mode = planStreamRender({
      sinceFullRenderMs,
      delta,
      renderedLength: lastRenderedLenRef.current,
      latestLength: cleanContent.length,
    });

    if (mode === "full") {
      lastRenderAtRef.current = now;
      lastRenderedLenRef.current = cleanContent.length;
      setThrottledContent(cleanContent);
      return;
    }

    const remaining = Math.max(16, STREAM_FULL_RENDER_INTERVAL_MS - sinceFullRenderMs);
    throttleTimerRef.current = window.setTimeout(() => {
      throttleTimerRef.current = null;
      lastRenderAtRef.current = Date.now();
      lastRenderedLenRef.current = cleanContent.length;
      setThrottledContent(cleanContent);
    }, remaining);

    return () => {
      if (throttleTimerRef.current !== null) {
        window.clearTimeout(throttleTimerRef.current);
        throttleTimerRef.current = null;
      }
    };
  }, [cleanContent, isStreaming]);

  useEffect(() => {
    if (editing) {
      editTextareaRef.current?.focus();
      const len = editTextareaRef.current?.value.length ?? 0;
      editTextareaRef.current?.setSelectionRange(len, len);
    }
  }, [editing]);

  const effectiveContent = isStreaming ? throttledContent : cleanContent;

  const renderedHtml = useMemo(() => {
    if (!effectiveContent) return "";
    const text = isStreaming ? repairStreamingMarkdown(effectiveContent) : effectiveContent;
    return renderMarkdown(text);
  }, [effectiveContent, isStreaming]);

  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    hardenCodeBlocks(el);
    hardenLinks(el);
    hardenImages(el, false);

    // 绑定并恢复代码块“行号 / 换行”开关状态，防止流式重排或虚拟滚动后重置。
    const toggleMap = getMessageCodeToggleMap(message.id);
    const cleanups: Array<() => void> = [];
    el.querySelectorAll<HTMLElement>("pre.code-block").forEach((pre, codeIdx) => {
      pre.dataset.codeIndex = String(codeIdx);
      applyCodeBlockToggleState(pre, toggleMap.get(codeIdx));

      const lineBtn = pre.querySelector<HTMLButtonElement>('.code-tool-btn[aria-label="切换代码行号"]');
      const wrapBtn = pre.querySelector<HTMLButtonElement>('.code-tool-btn[aria-label="切换自动换行"]');

      const syncState = () => {
        toggleMap.set(codeIdx, {
          numbered: pre.classList.contains("is-numbered"),
          wrap: pre.classList.contains("is-wrap"),
        });
      };

      if (lineBtn) {
        lineBtn.addEventListener("click", syncState);
        cleanups.push(() => lineBtn.removeEventListener("click", syncState));
      }
      if (wrapBtn) {
        wrapBtn.addEventListener("click", syncState);
        cleanups.push(() => wrapBtn.removeEventListener("click", syncState));
      }
    });

    highlightInChatMatches(el, findQuery, activeFindOccurrence);

    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [renderedHtml, message.id, findQuery, activeFindOccurrence]);

  const refs = isAssistant ? (message.memoryRefs ?? []) : [];
  const sources = isAssistant ? (message.sources ?? []) : [];
  const toolSteps = isAssistant ? (message.toolSteps ?? []) : [];
  const attachments = message.attachments ?? [];

  const usage = message.usage;
  const tokens = usage ? usage.promptTokens + usage.completionTokens : 0;
  const hitRate = usage ? cacheHitRate(usage) : null;
  const cacheText = hitRate === null ? "" : ` · 缓存 ${Math.round(hitRate * 100)}%`;
  const tokenText =
    tokens > 0 ? `推理完成 · ${formatTokenCount(tokens)} tokens${cacheText}` : "";
  const ocrMeta = message.ocr
    ? `${message.ocr.pages} 页 · ${formatTokenCount(message.ocr.chars)} 字`
    : "";

  const importedUser = isUser && conversationSource === "import";
  const roleLabel = isUser
    ? importedUser
      ? `用户 · ${formatShortDate(message.createdAt)}`
      : "用户"
    : isSystem
      ? "SYSTEM"
      : message.origin === "ocr"
        ? "OCR"
        : message.origin === "asr"
          ? "语音转写"
          : "MEMORY AI";

  const bubbleClass = isUser
    ? "is-user-bubble"
    : isSystem
      ? "is-system-bubble"
      : "is-ai-bubble";

  const terminalText = isAssistant ? terminalNoticeText(message.terminal) : "";
  const showContinue =
    isAssistant &&
    !isStreaming &&
    (message.terminal === "length" || message.streamState === "interrupted");

  const visibleSources = sources.slice(0, 9);
  const restSources = sources.slice(9);

  const handleCopy = async () => {
    const ok = await copyToClipboard(cleanContent || shownContent);
    if (ok) {
      setCopied(true);
      onCopied?.();
      window.setTimeout(() => setCopied(false), 1600);
    }
  };

  const handleStartEdit = () => {
    setEditDraft(shownContent);
    setEditing(true);
  };

  const handleSubmitEdit = () => {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    setEditing(false);
    onEditAndResend?.(index, trimmed);
  };

  return (
    <article
      className={`message ${isUser ? "is-user" : isSystem ? "is-system" : "is-assistant"}${
        isStreaming ? " is-streaming" : ""
      }${isPicked ? " is-picked" : ""}${isHighlighted ? " is-search-target" : ""}`}
      data-message-index={index}
      data-message-id={message.id}
      onClick={() => {
        if (selectingMode) onTogglePick(index);
      }}
    >
      <span className="message-pick" aria-hidden="true">
        <Icon name="check" size={14} strokeWidth={2.2} />
      </span>
      <div className="message-avatar" aria-hidden="true">
        {isUser ? "你" : "AI"}
      </div>
      <div className={`message-body ${isUser ? "items-end" : "items-start"}`}>
        <header className="message-meta">
          <span className="message-index" aria-label="消息编号">
            {String(index + 1).padStart(2, "0")}
          </span>
          <span className="message-role">{roleLabel}</span>
          {isAssistant ? (
            <>
              <span className="message-model">
                {message.model || message.providerName || conversationModel || "本地记忆"}
              </span>
              {ocrMeta ? <span className="message-tokens">{ocrMeta}</span> : null}
              {tokenText ? <span className="message-tokens">{tokenText}</span> : null}
            </>
          ) : null}
          {!importedUser ? <time>{formatShortDate(message.createdAt)}</time> : null}
        </header>

        {message.thinking?.trim() ? (
          <details className="message-thinking" open={isStreaming}>
            <summary>{isStreaming ? "正在思考…" : "思考过程"}</summary>
            <div className="message-thinking-body">{message.thinking}</div>
          </details>
        ) : null}

        {message.ocrProgress ? (
          <div className="message-document-progress">
            <span className="typing-dots">
              <i />
              <i />
              <i />
            </span>
            <span>
              正在识别第 {message.ocrProgress.page}/{message.ocrProgress.total} 页…
            </span>
          </div>
        ) : null}

        {message.ocrError ? (
          <div className="message-document-error">
            <p>{message.ocrError.message}</p>
          </div>
        ) : null}

        {toolSteps.length > 0 ? (
          isStreaming ? (
            <div className="message-tool-steps is-live" aria-label="联网过程">
              <ToolStepList steps={toolSteps} />
            </div>
          ) : (
            <details className="message-tool-steps is-collapsed">
              <summary>
                <span className="tool-steps-summary">
                  {toolStepSummary(toolSteps, sources.length)}
                </span>
              </summary>
              <ToolStepList steps={toolSteps} />
            </details>
          )
        ) : null}

        {files.length > 0 ? (
          <div className="message-files">
            {files.map((file, idx) => {
              const size = formatFileSize(file.size);
              const chars = file.chars ? `${file.chars.toLocaleString("zh-CN")} 字` : "";
              const meta = [size, chars, file.clipped ? "已截断" : ""].filter(Boolean).join(" · ");
              return (
                <span key={`${file.name}-${idx}`} className="message-file-chip">
                  <span className="message-file-icon" aria-hidden="true">
                    <Icon name="paperclip" size={14} />
                  </span>
                  <span className="message-file-name" title={file.name}>
                    {file.name}
                  </span>
                  {meta ? <span className="message-file-meta">{meta}</span> : null}
                </span>
              );
            })}
          </div>
        ) : null}

        {editing && isUser ? (
          <div
            className="message-inline-editor"
            onClick={(e) => e.stopPropagation()}
          >
            <textarea
              ref={editTextareaRef}
              className="message-inline-textarea"
              value={editDraft}
              aria-label="编辑消息并重发"
              onChange={(e) => setEditDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setEditing(false);
                } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  handleSubmitEdit();
                }
              }}
            />
            <div className="message-inline-editor-actions">
              <span className="message-inline-editor-hint">Ctrl/⌘ + Enter 发送 · Esc 取消</span>
              <div className="message-inline-editor-btns">
                <button
                  type="button"
                  className="button ghost"
                  onClick={() => setEditing(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="button primary"
                  disabled={!editDraft.trim()}
                  onClick={handleSubmitEdit}
                >
                  保存并发送
                </button>
              </div>
            </div>
          </div>
        ) : isStreaming && !cleanContent.trim() ? (
          <div className={`message-content ${bubbleClass}`}>
            <span className="typing-dots" aria-label="正在生成">
              <i />
              <i />
              <i />
            </span>
          </div>
        ) : cleanContent.trim() || (!attachments.length && !files.length) ? (
          <div
            ref={contentRef}
            className={`message-content ${bubbleClass}`}
            dangerouslySetInnerHTML={{ __html: renderedHtml }}
          />
        ) : null}

        {terminalText ? <p className="message-terminal-notice">{terminalText}</p> : null}
        {isAssistant && message.streamState === "interrupted" && !isStreaming ? (
          <p className="message-terminal-notice">
            上次生成已中断，已保留写出的部分。可点击“继续生成”或“重新生成”。
          </p>
        ) : null}

        {showContinue ? (
          <div className="settings-row message-continue-row">
            <button
              type="button"
              className="button secondary"
              onClick={(e) => {
                e.stopPropagation();
                onContinue(index);
              }}
            >
              继续生成
            </button>
          </div>
        ) : null}

        {sources.length > 0 ? (
          <div className="message-sources" aria-label="来源">
            <div className="message-source-grid">
              {visibleSources.map((source, idx) => (
                <SourceCardItem key={`${source.url}-${idx}`} source={source} />
              ))}
            </div>
            {restSources.length > 0 ? (
              <details className="message-sources-more">
                <summary>还有 {restSources.length} 条来源</summary>
                <div className="message-source-grid">
                  {restSources.map((source, idx) => (
                    <SourceCardItem key={`${source.url}-rest-${idx}`} source={source} />
                  ))}
                </div>
              </details>
            ) : null}
          </div>
        ) : null}

        {attachments.length > 0 ? (
          <div className="message-attachments">
            {attachments.map((att, idx) => {
              if (att.key) {
                return (
                  <AttachmentImageFigure
                    key={`${att.key}-${idx}`}
                    attachment={att}
                    onOpenLightbox={onOpenLightbox}
                  />
                );
              }
              const size = formatFileSize(att.size);
              const isImage =
                att.kind === "image" ||
                (!att.kind && /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(att.name));
              const pages = att.pages !== undefined ? `${att.pages} 页` : "";
              const meta = [size, pages, isImage ? "原图未随导出包导入" : "原文件未随导出包导入"]
                .filter(Boolean)
                .join(" · ");
              return (
                <div key={`${att.name}-${idx}`} className="message-attachment">
                  <span className="message-attachment-icon" aria-hidden="true">
                    <Icon name="paperclip" size={14} />
                  </span>
                  <span className="message-attachment-body">
                    <span className="message-attachment-name" title={att.name}>
                      {att.name}
                    </span>
                    <span className="message-attachment-meta">{meta}</span>
                  </span>
                </div>
              );
            })}
          </div>
        ) : null}

        {alternatives.length > 1 && !isSystem ? (
          <div className="message-variants" data-message-index={index}>
            <button
              type="button"
              className="variant-btn"
              aria-label="上一个版本"
              disabled={activeVariant === 0}
              onClick={(e) => {
                e.stopPropagation();
                onSwitchVariant(index, -1);
              }}
            >
              <Icon name="chevron-left" size={14} />
            </button>
            <span className="variant-count">
              {activeVariant + 1}/{alternatives.length}
            </span>
            <button
              type="button"
              className="variant-btn"
              aria-label="下一个版本"
              disabled={activeVariant === alternatives.length - 1}
              onClick={(e) => {
                e.stopPropagation();
                onSwitchVariant(index, 1);
              }}
            >
              <Icon name="chevron-right" size={14} />
            </button>
          </div>
        ) : null}

        {refs.length > 0 ? (
          <div className="message-refs">
            {refs.map((ref, idx) => {
              const scoreLabel = formatMemoryRefScore(ref.score);
              return (
                <div key={`${ref.conversationId}-${idx}`} className="message-ref-wrap">
                  <button
                    type="button"
                    className="message-ref-pill"
                    title={`来自《${ref.title}》`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenMemoryRef(ref.conversationId, ref.messageIndex);
                    }}
                  >
                    来自《{ref.title}》
                  </button>
                  {ref.snippet ? (
                    <div className="message-ref-preview" role="tooltip">
                      <div className="message-ref-preview-head">
                        <span className="message-ref-preview-title">{ref.title}</span>
                        {scoreLabel ? (
                          <span className="message-ref-preview-score">{scoreLabel}</span>
                        ) : null}
                      </div>
                      <p className="message-ref-preview-snippet">{ref.snippet}</p>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {isUser && !editing && !isStreaming ? (
          <div
            className="message-actions is-user-actions"
            data-message-index={index}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="msg-action"
              title={copied ? "已复制" : "复制提问"}
              aria-label="复制"
              onClick={() => void handleCopy()}
            >
              <Icon name={copied ? "check" : "copy"} size={15} strokeWidth={copied ? 2.2 : 1.75} />
            </button>
            {onEditAndResend ? (
              <button
                type="button"
                className="msg-action"
                title="编辑并重新发送"
                aria-label="编辑并重发"
                onClick={handleStartEdit}
              >
                <Icon name="edit-3" size={15} />
              </button>
            ) : null}
            <button
              type="button"
              className="msg-action"
              title="从这条提问创建分支"
              aria-label="创建分支"
              onClick={() => onFork(index)}
            >
              <Icon name="git-branch" size={15} />
            </button>
          </div>
        ) : null}

        {isAssistant && !isStreaming ? (
          <div
            className="message-actions"
            data-message-index={index}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className={`msg-action${message.starred ? " is-starred" : ""}`}
              title={message.starred ? "取消精选摘录" : "星标收藏到精选摘录"}
              aria-label={message.starred ? "取消星标" : "星标收藏"}
              aria-pressed={Boolean(message.starred)}
              onClick={() => onToggleStar(index)}
            >
              <Icon name="star" size={15} filled={Boolean(message.starred)} />
            </button>

            {isSpeaking ? (
              <button
                type="button"
                className="msg-action speech-stop"
                title="停止朗读"
                aria-label="停止朗读"
                onClick={onStopSpeech}
              >
                <Icon name="square" size={14} />
              </button>
            ) : (
              <button
                type="button"
                className="msg-action"
                title="朗读这条回复"
                aria-label="朗读"
                onClick={() => onSpeak(index)}
              >
                <Icon name="volume-2" size={15} />
              </button>
            )}

            <button
              type="button"
              className="msg-action"
              title={copied ? "已复制" : "复制文本"}
              aria-label="复制"
              onClick={() => void handleCopy()}
            >
              <Icon name={copied ? "check" : "copy"} size={15} strokeWidth={copied ? 2.2 : 1.75} />
            </button>

            <button
              type="button"
              className="msg-action"
              title="引用这段回复继续追问（支持先选中文字）"
              aria-label="引用"
              onClick={() => onQuote(index)}
            >
              <Icon name="quote" size={14} />
            </button>

            <div className="msg-refine-wrap">
              <button
                type="button"
                className={`msg-action${isRegenerating ? " is-loading" : ""}`}
                title="重新生成这条回复"
                aria-label="重新生成"
                disabled={isRegenerating}
                onClick={() => onRegenerate(index)}
              >
                <Icon name="refresh-cw" size={15} />
              </button>

              {onRegenerateWithInstruction ? (
                <Popover
                  open={refineOpen}
                  onOpenChange={setRefineOpen}
                  placement="top-start"
                  ariaLabel="快速精修重新生成"
                  contentClassName="msg-refine-menu"
                  trigger={
                    <button
                      type="button"
                      className="msg-refine-trigger"
                      title="按指令快速改写重新生成"
                      aria-label="快速精修菜单"
                      aria-expanded={refineOpen}
                      disabled={isRegenerating}
                      onClick={() => setRefineOpen((v) => !v)}
                    >
                      <Icon name="chevron-down" size={13} />
                    </button>
                  }
                >
                  <div className="msg-refine-header">快速精修</div>
                  {REFINE_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className="msg-refine-item"
                      role="menuitem"
                      onClick={() => {
                        setRefineOpen(false);
                        onRegenerateWithInstruction(index, preset.instruction);
                      }}
                    >
                      <Icon name="sparkles" size={13} />
                      <span>{preset.label}</span>
                    </button>
                  ))}
                </Popover>
              ) : null}
            </div>

            {showContinue ? (
              <button
                type="button"
                className="msg-action"
                title="接着写，不重复已生成内容"
                aria-label="继续生成"
                onClick={() => onContinue(index)}
              >
                <Icon name="arrow-right" size={14} />
              </button>
            ) : null}

            <button
              type="button"
              className="msg-action"
              title="从这条回复创建分支"
              aria-label="创建分支"
              onClick={() => onFork(index)}
            >
              <Icon name="git-branch" size={15} />
            </button>

            <button
              type="button"
              className="msg-action"
              title="多选消息"
              aria-label="多选消息"
              onClick={() => onEnterSelect(index)}
            >
              <Icon name="check-square" size={15} />
            </button>

            <button
              type="button"
              className="msg-action is-danger"
              title="删除这条消息及对应问答"
              aria-label="删除"
              onClick={() => onDelete(index)}
            >
              <Icon name="trash" size={15} />
            </button>
          </div>
        ) : null}
      </div>
    </article>
  );
});
