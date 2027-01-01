/**
 * 底部输入框（Composer）模块。
 *
 * 负责：输入框 HTML 渲染、高度自适应、发送/停止生成、深度思考、联网开关与图片/文件附件。
 * 所有应用状态都通过 host 访问，模块内不保存任何全局变量，便于后续独立测试。
 */
import { escapeHtml } from "../../html";
import { completeOnce, messageTerminalFor, streamChat, type ChatContentPart, type ChatMessage } from "../api";
import { composeRequestMessages } from "../request-context";
import { buildBudgetView } from "../context-budget";
import { buildQuoteBlock } from "../quote";
import { deleteAttachments, putAttachment } from "../db";
import { deleteConversation as deleteConversationDb, putConversation } from "../data";
import { MAX_IMAGE_BYTES, MAX_MESSAGE_IMAGES, imageGateText, type ImageGateReason } from "../image-gating";
import { buildMemorySystemPrompt, retrieveMemory } from "../memory";
import {
  buildMemoryEntriesAfter,
  buildMemoryEntriesBefore,
  selectMemoryEntries,
} from "../memory-entries";
import {
  applySummary,
  buildSummaryInsertion,
  buildSummaryPrompt,
  isSummaryContextStale,
  latestValidSummary,
  planSummary,
  summaryContextSnapshot,
} from "../summary";
import { asrErrorText, AsrError, transcribeAudio } from "../asr";
import { buildOcrContent } from "../ocr-layout";
import { filterSlashCommands, parseSlashCommand, slashHelpText, type SlashCommandInfo } from "../slash-commands";
import { dequeueSend, enqueueSend, promoteQueuedSend, removeQueuedSend } from "../queue";
import {
  normalizeRecording,
  VOICE_MAX_SECONDS,
  VOICE_MIN_SECONDS,
  VOICE_SILENCE_RMS,
  voicePermissionText,
} from "../voice";
import { ocrDocument, ocrErrorText, OcrError, type OcrErrorReason, inspectOcrFile, isOcrCandidate, ocrPreflightText } from "../ocr";
import { classifyFile, extractFileText, FileExtractError, SUPPORTED_FILE_HINT } from "../file-extract";
import {
  clipFileText,
  composePromptWithFiles,
  MAX_PENDING_FILES,
  MAX_TOTAL_FILE_CHARS,
  pendingFileMeta,
} from "../attached-files";
import type {
  ApiConfig,
  MemoryReference,
  MemoryEntry,
  PendingFile,
  PendingImage,
  ProviderConfig,
  TabState,
  TokenUsage,
  ToolStep,
  UniversalAttachment,
  UniversalConversation,
  UniversalMessage,
  WebSource,
} from "../types";

export type ToastKind = "success" | "error" | "info";

/** 由 main.ts 注入的应用能力；模块不直接 import main，避免循环依赖。 */
export interface ComposerHost {
  isMobileLayout(): boolean;
  providerOptionsHtml(): string;
  activeProvider(): ProviderConfig | undefined;
  activeApiConfig(): ApiConfig;
  /** 当前对话的请求配置：合并对话级参数覆盖；无覆盖时等于 activeApiConfig。 */
  apiConfigForConversation(conversation?: UniversalConversation): ApiConfig;
  providerLabel(provider: ProviderConfig): string;
  enabledProviderCount(): number;
  getTabs(): TabState[];
  getActiveTab(): TabState;
  getConversations(): UniversalConversation[];
  getConversation(tab: TabState): UniversalConversation | undefined;
  /** 用户手工维护的长期记忆条目；关闭历史记忆挂载时也不注入。 */
  memoryEntries(): MemoryEntry[];
  getPanel(tabId: string): HTMLElement | undefined;
  streamingTabId(): string | null;
  setStreamingTabId(value: string | null): void;
  abortController(): AbortController | null;
  setAbortController(value: AbortController | null): void;
  uid(prefix: string): string;
  conversationTitle(conversation: UniversalConversation): string;
  formatDate(timestamp: number): string;
  beginStream(tabId: string, index: number, model?: string): void;
  appendStreamChunk(tabId: string, chunk: string): void;
  updateStreamSteps(tabId: string, steps: ToolStep[]): void;
  finishStream(tabId: string): void;
  markStopped(messageId: string): void;
  scrollToBottom(tabId: string): void;
  refreshConversationPanel(tab: TabState): void;
  /** 只追加这一条消息；实现方发现无法安全追加时会自行回落整段重建。 */
  appendMessage(tab: TabState, message: UniversalMessage): void;
  reloadConversations(render?: boolean): Promise<void>;
  renderTabs(): void;
  renderSidebar(): void;
  refreshDashboard(): void;
  recordUsage(provider: ProviderConfig, usage: TokenUsage): void;
  showToast(message: string, kind?: ToastKind): void;
  showSaveFailure(error: unknown): void;
  showApiError(tabId: string, error: unknown): void;
  clearApiError(tabId: string): void;
  openSettings(): void;
  /** 助手回复完成后触发自动朗读；关闭时不调用。 */
  autoReadAssistant?(tabId: string, index: number): void;
  /** 用户发送新消息时中断正在播放的朗读。 */
  stopSpeech?(): void;
  /** 当前提供商是否为 DeepSeek 官方地址；非官方不挂联网。 */
  supportsWebSearch(): boolean;
  /** 官方地址才支持思考参数。 */
  supportsDeepThink(): boolean;
  /** 当前图像入口状态：provider / model 两因（截图能力属于模型本身，没有设置开关）。 */
  imageGateReason(): ImageGateReason;
  /** OCR 入口状态；官方地址 + 设置开关。 */
  ocrGateReason(): "ok" | "provider" | "capability";
  /** 语音输入入口状态；官方地址 + 设置开关。 */
  asrGateReason(): "ok" | "provider" | "capability";
  /** 自动滚动摘要开关；关闭时只允许手动 /compact。 */
  autoSummaryEnabled(): boolean;
  /** 自动摘要是否被冻结；手动 /compact 与「立即摘要」不受影响。 */
  summaryFrozen(): boolean;
  /** 斜杠命令的落点：全部复用既有动作，不新增业务逻辑。 */
  startNewConversation(): void;
  openSearchQuery(query: string): void;
  exportActiveConversation(format: "json" | "markdown" | "word"): void;
  focusModelSwitcher(tabId: string): void;
}

export interface ComposerApi {
  /** 生成一段对话面板里的输入框 HTML。 */
  renderMarkup(tabId: string): string;
  /** 同步输入框相关的 UI：模型切换器、深度思考与附件预览、草稿、高度、禁用态。 */
  syncPanel(tab: TabState, section: HTMLElement): void;
  /** 发送中/结束时的按钮与状态文字切换。 */
  updateStreamingUi(tabId: string, streaming: boolean, status?: string): void;
  /** 绑定输入框的输入与回车发送（在 panelsEl 上做一次委托）。 */
  bindPanelEvents(root: HTMLElement): void;
  send(tabId: string): Promise<void>;
  /** 输出触顶后从已写内容接着生成；只更新指定回答。 */
  continueMessage(tabId: string, index: number): Promise<void>;
  /** 生成中入队，空闲时直接发送。 */
  sendOrQueue(tabId: string): void;
  /** 生成较早对话摘要；force 对应 /compact，自动触发时 force=false。 */
  summarize(tabId: string, options?: { force?: boolean; silent?: boolean }): Promise<boolean>;
  stop(): void;
  /** 会话级深度思考开关；不写入全局设置，切标签各自保留。 */
  toggleThinking(tab: TabState): void;
  /** 会话级联网开关；不写入全局设置，切标签各自保留。 */
  toggleWeb(tab: TabState): void;
  /** 取消进行中的 OCR；不回调进度、不写库。 */
  cancelOcr(messageId: string): Promise<void>;
  /** 重试失败的 OCR（文件只在内存里保留）。 */
  retryOcr(messageId: string): Promise<void>;
  /** 录音中切会话/退后台：停止并丢弃，不产生半截转写。 */
  cancelVoice(reason: string): void;
  /** 重试上一次失败的语音转写；录音只在内存里保留。 */
  retryAsr(): void;
  /** 把当前输入框里的语音转写整理成要点/待办，落一条助手消息。 */
  organizeTranscript(): Promise<void>;
  autoGrow(input: HTMLTextAreaElement): void;
}

export function createComposer(host: ComposerHost): ComposerApi {
  interface OcrJob {
    controller: AbortController;
    tabId: string;
    conversation: UniversalConversation;
    message: UniversalMessage;
    file: File;
    isNew: boolean;
    cancelled: boolean;
  }
  /** OCR 文件只保存在内存里；失败/取消后不落附件库，也不写库。 */
  const ocrJobs = new Map<string, OcrJob>();
  interface VoiceSession {
    tabId: string;
    recorder: MediaRecorder;
    stream: MediaStream;
    chunks: Blob[];
    startedAt: number;
    maxTimer: number;
    tickTimer: number;
    cancelled: boolean;
  }
  let voiceSession: VoiceSession | null = null;
  let voicePermissionDenied = false;
  /** 正在生成摘要的会话 id，避免自动与手动同时打两次模型。 */
  const summarizing = new Set<string>();
  /** 摘要请求的取消句柄：用户发新消息时立即停掉，不再白付一次调用。 */
  const summaryAborts = new Map<string, AbortController>();
  let voiceGlobalCleanup: (() => void) | null = null;
  let lastVoice: { blob: Blob; tabId: string } | null = null;
  let asrAbort: AbortController | null = null;
  let budgetTimer: number | null = null;
  const voiceTimers = new Map<string, number>();
  let slashCandidates: SlashCommandInfo[] = [];
  let slashSelectedIndex = 0;

  function hideSlashPopover(section?: HTMLElement | null): void {
    slashCandidates = [];
    slashSelectedIndex = 0;
    const popover = section?.querySelector<HTMLElement>("[data-slash-popover]");
    if (popover) {
      popover.hidden = true;
      popover.innerHTML = "";
    }
  }

  function renderSlashPopover(section: HTMLElement, value: string): void {
    const popover = section.querySelector<HTMLElement>("[data-slash-popover]");
    if (!popover) return;
    slashCandidates = filterSlashCommands(value);
    if (slashCandidates.length === 0) {
      hideSlashPopover(section);
      return;
    }
    if (slashSelectedIndex >= slashCandidates.length) slashSelectedIndex = 0;
    popover.hidden = false;
    popover.innerHTML = slashCandidates
      .map((cmd, idx) => {
        const selected = idx === slashSelectedIndex;
        const hint = cmd.argsHint ? ` ${cmd.argsHint}` : "";
        return `<button type="button" class="slash-popover-item${selected ? " is-selected" : ""}" role="option" aria-selected="${selected}" data-slash-cmd="${escapeHtml(cmd.name)}">
          <span class="slash-popover-cmd">/${escapeHtml(cmd.name)}${escapeHtml(hint)}</span>
          <span class="slash-popover-desc">${escapeHtml(cmd.description)}</span>
        </button>`;
      })
      .join("");
  }

  function applySlashCandidate(section: HTMLElement, input: HTMLTextAreaElement, cmd: SlashCommandInfo): void {
    const tab = host.getActiveTab();
    const needsArgs = Boolean(cmd.argsHint && !cmd.argsHint.startsWith("["));
    const nextValue = needsArgs ? `/${cmd.name} ` : `/${cmd.name}`;
    input.value = nextValue;
    tab.inputDraft = nextValue;
    autoGrow(input);
    hideSlashPopover(section);
    input.focus();
  }

  function autoGrow(input: HTMLTextAreaElement): void {
    input.style.height = "auto";
    if (host.isMobileLayout()) {
      // 手机端：单行 44px 起，最多占屏幕 20%（超出后在输入框内滚动）
      const max = Math.round(window.innerHeight * 0.2);
      input.style.height = `${Math.min(Math.max(input.scrollHeight, 44), max)}px`;
      return;
    }
    input.style.height = `${Math.min(Math.max(input.scrollHeight, 100), Math.round(window.innerHeight * 0.4))}px`;
  }

  function renderMarkup(tabId: string): string {
    return `<div class="composer-wrap">
      <div class="api-error" data-api-error hidden></div>
      <div class="composer-queue" data-composer-queue hidden></div>
      <div class="composer-shell">
        <div class="slash-popover" data-slash-popover role="listbox" aria-label="斜杠命令补全" hidden></div>
        <div class="composer">
        <div class="composer-quote" data-composer-quote hidden>
          <div class="composer-quote-head"><span>引用</span><button type="button" class="text-button" data-action="clear-quote">移除</button></div>
          <div class="composer-quote-text" data-composer-quote-text></div>
        </div>
        <div class="composer-attachments" data-composer-attachments hidden></div>
        <textarea class="composer-input" data-composer rows="1" placeholder="继续这段记忆，或直接问一个问题…"></textarea>
        <div class="composer-inline-hints">
          <span class="inherit-warning" data-inherit-warning hidden>完整分支会发送全部历史，Token 成本可能显著增加</span>
        </div>
        <div class="composer-toolbar">
          <div class="composer-toolbar-left">
            <select class="provider-select" data-provider-select aria-label="切换模型提供商">${host.providerOptionsHtml()}</select>
            <button type="button" class="think-toggle" data-action="toggle-thinking" role="switch" aria-checked="true" title="深度思考：先推理再回答">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3a7 7 0 0 0-4 12.7V19h8v-3.3A7 7 0 0 0 12 3Z"/><path d="M9 22h6"/></svg>
              <span class="think-label">深度思考</span>
            </button>
            <button type="button" class="web-toggle" data-action="toggle-web" role="switch" aria-checked="false" title="联网搜索（仅 DeepSeek 官方地址）">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18"/></svg>
              <span class="web-label">联网</span>
            </button>
            ${host.isMobileLayout() ? `<button type="button" class="voice-toggle" data-action="toggle-voice" title="按住说话，转成文字" aria-label="语音输入">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/></svg>
            </button>` : ""}
            <div class="attach-wrap">
              <button type="button" class="attach-toggle" data-action="toggle-attach" title="添加图片或文件" aria-label="添加图片或文件" aria-expanded="false">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 5v14"/><path d="M5 12h14"/></svg>
              </button>
              <div class="attach-menu" data-attach-menu hidden>
                <button type="button" class="attach-menu-item" data-action="attach-image">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4.6-4.6a2 2 0 0 0-2.8 0L3 21"/></svg>
                  <span>图片</span>
                </button>
                <button type="button" class="attach-menu-item" data-action="attach-file">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>
                  <span>文件</span>
                </button>
              </div>
            </div>
            <input type="file" accept="image/*" multiple hidden data-image-input />
            <input type="file" accept=".txt,.text,.md,.markdown,.mdx,.csv,.tsv,.json,.jsonl,.xml,.yaml,.yml,.toml,.ini,.cfg,.conf,.log,.srt,.vtt,.tex,.sql,.sh,.ps1,.py,.js,.ts,.tsx,.jsx,.java,.kt,.go,.rs,.c,.h,.cpp,.hpp,.cs,.php,.rb,.swift,.lua,.dart,.vue,.html,.htm,.svg,.rtf,.eml,.ics,.vcf,.docx,.xlsx,.pptx,.odt,.ods,.odp,.pdf,.epub,.doc,.xls,.ppt,.wps,.et,.dps,.png,.jpg,.jpeg,.webp,.gif,.bmp,.tif,.tiff,.heic,.avif" multiple hidden data-file-input />
          </div>
          <div class="composer-toolbar-right">
            ${host.isMobileLayout() ? `<button type="button" class="text-button voice-retry" data-action="retry-asr" hidden>重试转写</button>
            <button type="button" class="text-button voice-organize" data-action="organize-transcript" hidden>整理成要点</button>` : ""}
            <span class="composer-budget" data-budget hidden></span>
            <span data-stream-status class="composer-status">Enter 发送 · Shift+Enter 换行</span>
            <button class="send-button" type="button" data-action="send" data-tab="${escapeHtml(tabId)}" title="发送" aria-label="发送">
              <span class="send-key" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg></span>
            </button>
            <button class="stop-button" type="button" data-action="stop" data-tab="${escapeHtml(tabId)}" title="停止生成" aria-label="停止生成" hidden><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg></button>
          </div>
        </div>
        </div>
      </div>
    </div>`;
  }

  /**
   * 「+」菜单贴输入框上沿展示，并按可用宽度收进视口。
   * 原来的绝对定位会压住输入框正文，键盘弹起时还会落到键盘后面点不到。
   */
  function placeAttachMenu(section: HTMLElement, menu: HTMLElement, toggle: HTMLElement): void {
    const shell = section.querySelector<HTMLElement>(".composer-shell") ?? section;
    const shellRect = shell.getBoundingClientRect();
    const toggleRect = toggle.getBoundingClientRect();
    const width = Math.min(220, Math.max(132, window.innerWidth - 16));
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, toggleRect.left));
    menu.style.position = "fixed";
    menu.style.left = `${Math.round(left)}px`;
    menu.style.right = "auto";
    menu.style.top = "auto";
    menu.style.width = `${Math.round(width)}px`;
    menu.style.maxHeight = `${Math.round(Math.max(96, shellRect.top - 24))}px`;
    menu.style.bottom = `${Math.round(Math.max(8, window.innerHeight - shellRect.top + 8))}px`;
  }

  /** 图片压到 1280px 长边、JPEG 0.82：够模型看，也不会把对话库撑爆。 */
  async function compressImage(file: File): Promise<string> {
    const raw = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.readAsDataURL(file);
    });
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片格式无法解析"));
      el.src = raw;
    });
    const max = 1280;
    const scale = Math.min(1, max / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return raw;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
  }

  function dataUrlToBlob(dataUrl: string): Blob {
    const [meta, base64] = dataUrl.split(",");
    const mime = /data:([^;]+)/.exec(meta)?.[1] || "image/jpeg";
    const binary = atob(base64 ?? "");
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type: mime });
  }

  function renderQuote(tab: TabState, section: HTMLElement): void {
    const wrap = section.querySelector<HTMLElement>("[data-composer-quote]");
    const body = section.querySelector<HTMLElement>("[data-composer-quote-text]");
    if (!wrap || !body) return;
    wrap.hidden = !tab.quote;
    body.textContent = tab.quote?.text ?? "";
    body.title = tab.quote?.title ? `引自《${tab.quote.title}》` : "引自当前对话";
  }

  function renderAttachmentStrip(tab: TabState, section: HTMLElement): void {
    const strip = section.querySelector<HTMLElement>("[data-composer-attachments]");
    if (!strip) return;
    const images = tab.pendingImages ?? [];
    const files = tab.pendingFiles ?? [];
    strip.hidden = images.length === 0 && files.length === 0;
    const imageHtml = images
      .map(
        (image, index) => `<div class="composer-attachment">
          <img src="${image.dataUrl}" alt="${escapeHtml(image.name)}" />
          <button type="button" class="composer-attachment-remove" data-action="remove-attachment" data-image-index="${index}" title="移除这张图片" aria-label="移除这张图片">×</button>
        </div>`,
      )
      .join("");
    const fileHtml = files
      .map(
        (file, index) => `<div class="composer-file" title="${escapeHtml(file.name)}">
          <span class="composer-file-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg></span>
          <span class="composer-file-body">
            <span class="composer-file-name">${escapeHtml(file.name)}</span>
            <span class="composer-file-meta">${escapeHtml(pendingFileMeta(file))}</span>
          </span>
          <button type="button" class="composer-file-remove" data-action="remove-file" data-file-index="${index}" title="移除这个文件" aria-label="移除 ${escapeHtml(file.name)}">×</button>
        </div>`,
      )
      .join("");
    strip.innerHTML = imageHtml + fileHtml;
  }

  function syncPanel(tab: TabState, section: HTMLElement): void {
    const input = section.querySelector<HTMLTextAreaElement>("[data-composer]");
    const providerSelect = section.querySelector<HTMLSelectElement>("[data-provider-select]");
    const active = host.activeProvider();
    if (providerSelect) {
      providerSelect.innerHTML = host.providerOptionsHtml();
      if (active) providerSelect.value = active.id;
      // 多模型池：只有启用 2 个以上模型才显示切换器（否则输入框保持极简）
      providerSelect.hidden = host.enabledProviderCount() <= 1;
    }
    const composerModel = section.querySelector<HTMLElement>("[data-composer-model]");
    if (composerModel) composerModel.textContent = active ? `${host.providerLabel(active)} · ${active.model}` : "未配置模型";

    // 深度思考：非官方地址灰显；未设置时按服务端默认视为开启。
    const thinkToggle = section.querySelector<HTMLButtonElement>('[data-action="toggle-thinking"]');
    if (thinkToggle) {
      const supported = host.supportsDeepThink();
      const on = supported && tab.thinking !== false;
      thinkToggle.disabled = !supported;
      thinkToggle.classList.toggle("is-on", on);
      thinkToggle.setAttribute("aria-checked", String(on));
      thinkToggle.title = supported
        ? on
          ? "深度思考已开启，点击关闭"
          : "深度思考已关闭，点击开启"
        : "仅 DeepSeek 官方地址支持深度思考";
    }

    // 图片入口只在支持图像的模型上可用；文件入口不受限制。
    const imageEntry = section.querySelector<HTMLButtonElement>('[data-action="attach-image"]');
    if (imageEntry) {
      const gate = host.imageGateReason();
      imageEntry.disabled = gate !== "ok";
      imageEntry.title = imageGateText(gate);
    }
    // 语音入口：官方地址 + asr 开关；录音中显示红点态。语音输入只在手机端提供。
    const voiceEntry = section.querySelector<HTMLButtonElement>('[data-action="toggle-voice"]');
    if (voiceEntry && !host.isMobileLayout()) voiceEntry.remove();
    if (voiceEntry) {
      const gate = host.asrGateReason();
      voiceEntry.disabled = gate !== "ok";
      voiceEntry.classList.toggle("is-recording", voiceSession?.tabId === tab.id);
      voiceEntry.title =
        gate === "provider"
          ? "语音输入只支持 DeepSeek 官方地址"
          : gate === "capability"
            ? "语音输入已关闭，请先在设置中开启"
            : voiceSession?.tabId === tab.id
              ? "点击结束录音"
              : "按住说话，转成文字";
    }
    const retryButton = section.querySelector<HTMLButtonElement>('[data-action="retry-asr"]');
    if (retryButton) retryButton.hidden = !lastVoice || lastVoice.tabId !== tab.id;
    const organizeButton = section.querySelector<HTMLButtonElement>('[data-action="organize-transcript"]');
    if (organizeButton) organizeButton.hidden = !(tab.inputDraft ?? "").trim();
    renderQuote(tab, section);
    renderAttachmentStrip(tab, section);
    renderBudget(tab, section);

    // 联网开关：非官方地址灰显并说明原因，不假装能开。
    const webToggle = section.querySelector<HTMLButtonElement>('[data-action="toggle-web"]');
    if (webToggle) {
      const supported = host.supportsWebSearch();
      const on = supported && tab.webSearch === true;
      webToggle.disabled = !supported;
      webToggle.classList.toggle("is-on", on);
      webToggle.setAttribute("aria-checked", String(on));
      webToggle.title = supported
        ? on
          ? "联网已开启：本次提问会搜索网页并标注来源"
          : "联网已关闭：模型只凭已有上下文作答"
        : "仅 DeepSeek 官方地址支持联网搜索";
    }

    renderQueue(tab, section);
    if (!input) return;
    const streaming = host.streamingTabId() === tab.id;
    if (tab.inputDraft && input.value !== tab.inputDraft && !streaming) {
      input.value = tab.inputDraft;
    }
    autoGrow(input);
    input.disabled = false;
  }

  function updateStreamingUi(tabId: string, streaming: boolean, status = ""): void {
    const section = host.getPanel(tabId);
    if (!section) return;
    const sendButton = section.querySelector<HTMLButtonElement>('[data-action="send"]');
    const stopButton = section.querySelector<HTMLButtonElement>('[data-action="stop"]');
    const input = section.querySelector<HTMLTextAreaElement>("[data-composer]");
    const statusEl = section.querySelector<HTMLElement>("[data-stream-status]");
    if (sendButton) {
      sendButton.hidden = false;
      sendButton.title = streaming ? "加入队列" : "发送";
      sendButton.setAttribute("aria-label", streaming ? "加入队列" : "发送");
    }
    if (stopButton) stopButton.hidden = !streaming;
    if (input) input.disabled = false;
    if (statusEl) {
      statusEl.textContent =
        status || (streaming ? "正在生成 · Enter 排队，Ctrl+Enter 插话" : "Enter 发送 · Shift+Enter 换行");
    }
  }

  /** 输入区预算：按最终请求组装估算，包含记忆条目、滚动摘要与对话系统提示。 */
  function renderBudget(tab: TabState, section: HTMLElement): void {
    const el = section.querySelector<HTMLElement>("[data-budget]");
    if (!el) return;
    const conversation = host.getConversation(tab);
    const config = host.apiConfigForConversation(conversation);
    const limit = config.contextTokens ?? 0;
    if (limit <= 0) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    const input = section.querySelector<HTMLTextAreaElement>("[data-composer]");
    const draft = (input?.value ?? tab.inputDraft ?? "").trim();
    const history = conversation ? toApiMessages(conversation) : [];
    if (!draft && history.length === 0) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    const entrySelection =
      tab.memoryMounted !== false
        ? selectMemoryEntries(host.memoryEntries(), draft)
        : { before: [], after: [], usedCodePoints: 0 };
    const composed = composeRequestMessages({
      history,
      userContent: draft,
      memoryPrompt: buildMemoryEntriesBefore(entrySelection.before),
      memoryAfterPrompt: buildMemoryEntriesAfter(entrySelection.after),
      systemPrompt: conversation?.systemPrompt,
      summaryPrompt: conversation ? buildSummaryInsertion(conversation.messages, conversation.summaries) : "",
      contextTokens: limit,
    });
    const view = buildBudgetView(composed.messages, limit);
    if (!view) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = view.text;
    el.classList.toggle("is-warn", view.level === "warn");
    el.classList.toggle("is-over", view.level === "over");
    el.title =
      view.level === "over"
        ? `估算 ${view.usedTokens} / ${view.limitTokens} tokens，已超出预算；建议先 /compact（不含自动检索片段）`
        : `估算 ${view.usedTokens} / ${view.limitTokens} tokens（${view.percent}%），不含自动检索片段`;
  }

  /** 队列条：只在有排队消息时显示；按钮带 queue id，避免和消息 id 混淆。 */
  function renderQueue(tab: TabState, section: HTMLElement): void {
    const el = section.querySelector<HTMLElement>("[data-composer-queue]");
    if (!el) return;
    const queue = tab.queue ?? [];
    el.hidden = queue.length === 0;
    if (queue.length === 0) {
      el.innerHTML = "";
      return;
    }
    el.innerHTML = queue
      .map((item, index) => {
        const preview = item.text.length > 60 ? `${item.text.slice(0, 60)}…` : item.text;
        return `<div class="composer-queue-item">
          <span class="composer-queue-index">${index + 1}</span>
          <span class="composer-queue-text" title="${escapeHtml(item.text)}">${escapeHtml(preview)}</span>
          <button type="button" class="composer-queue-action" data-action="queue-promote" data-tab="${escapeHtml(tab.id)}" data-queue-id="${escapeHtml(item.id)}">立即发送</button>
          <button type="button" class="composer-queue-action" data-action="queue-drop" data-tab="${escapeHtml(tab.id)}" data-queue-id="${escapeHtml(item.id)}">撤回</button>
        </div>`;
      })
      .join("");
  }

  async function addImages(files: File[], tab: TabState, section: HTMLElement): Promise<void> {
    if (files.length === 0) return;
    const gate = host.imageGateReason();
    if (gate !== "ok") {
      host.showToast(imageGateText(gate), "error");
      return;
    }
    const current = [...(tab.pendingImages ?? [])];
    for (const file of files) {
      if (current.length >= MAX_MESSAGE_IMAGES) {
        host.showToast(`最多添加 ${MAX_MESSAGE_IMAGES} 张图片`, "info");
        break;
      }
      if (!file.type.startsWith("image/")) {
        host.showToast(`${file.name} 不是图片文件`, "error");
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        host.showToast(`${file.name} 超过 12 MB，请先压缩`, "error");
        continue;
      }
      try {
        const dataUrl = await compressImage(file);
        current.push({
          key: host.uid("img"),
          name: file.name || "image.jpg",
          mime: "image/jpeg",
          size: file.size,
          dataUrl,
        });
      } catch (error) {
        host.showToast(error instanceof Error ? error.message : "图片读取失败", "error");
      }
    }
    tab.pendingImages = current;
    renderAttachmentStrip(tab, section);
  }

  /**
   * 文本文件不再灌进输入框：进附件区，发送时随正文一起给模型。
   * 这样输入框不会被几万字撑到半屏，正文也不会在编辑时被误删。
   */
  function addPendingFile(file: File, raw: string, tab: TabState, section: HTMLElement): void {
    const files = [...(tab.pendingFiles ?? [])];
    if (files.length >= MAX_PENDING_FILES) {
      host.showToast(`一条消息最多带 ${MAX_PENDING_FILES} 个文件`, "info");
      return;
    }
    const clipped = clipFileText(raw);
    if (!clipped.text.trim()) {
      host.showToast(`${file.name} 里没有可直接读取的文字`, "error");
      return;
    }
    const total = files.reduce((sum, item) => sum + item.text.length, 0);
    if (total + clipped.text.length > MAX_TOTAL_FILE_CHARS) {
      host.showToast(`文件合计超过 ${MAX_TOTAL_FILE_CHARS.toLocaleString("zh-CN")} 字，请分次发送`, "error");
      return;
    }
    files.push({
      key: host.uid("file"),
      name: file.name,
      size: file.size,
      text: clipped.text,
      clipped: clipped.clipped,
      chars: clipped.chars,
    });
    tab.pendingFiles = files;
    renderAttachmentStrip(tab, section);
    host.showToast(
      clipped.clipped ? `已添加 ${file.name}（超出上限，只带前 20000 字）` : `已添加 ${file.name}，发送时一并给模型`,
    );
  }

  /**
   * 文件入口：先本地取文本（txt/docx/xlsx/pptx/pdf/epub/html/rtf…），
   * 取不到文字（扫描版 PDF、纯图片）才落到 OCR；两者都不行就给明确提示。
   */
  async function addFile(file: File, tab: TabState, section: HTMLElement): Promise<void> {
    if (file.size > MAX_FILE_BYTES) {
      host.showToast(`${file.name} 超过 ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB，请先拆分`, "error");
      return;
    }
    const kind = classifyFile(file);
    if (kind === "image") {
      // 图片走 OCR 识别文字；想直接让模型看图请用「图片」入口。
      void addDocumentFile(file, tab, section);
      return;
    }
    try {
      const result = await extractFileText(file);
      if (result.text?.trim()) {
        addPendingFile(file, result.text, tab, section);
        return;
      }
    } catch (error) {
      if (!(error instanceof FileExtractError) || error.reason !== "empty") {
        host.showToast(error instanceof Error ? error.message : "文件读取失败", "error");
        return;
      }
    }
    // 本地没取到文字：PDF 交给文档 OCR；其余格式直接说明支持范围。
    if (kind === "pdf" && isOcrCandidate(file)) {
      void addDocumentFile(file, tab, section);
      return;
    }
    host.showToast(`${file.name} 里没有可直接读取的文字。${SUPPORTED_FILE_HINT}`, "error");
  }

  /** 体积上限：本地解压只处理几十 MB 的文件，更大的请先在电脑上拆分。 */
  const MAX_FILE_BYTES = 32 * 1024 * 1024;


  function ocrGateToast(): boolean {
    const gate = host.ocrGateReason();
    if (gate === "ok") return true;
    host.showToast(
      gate === "provider" ? "文档识别只支持 DeepSeek 官方地址" : "文档 OCR 已关闭，请先在设置中开启",
      "error",
    );
    return false;
  }

  function ensureConversation(tab: TabState, title: string, model: string): { conversation: UniversalConversation; isNew: boolean } {
    const existing = host.getConversation(tab);
    if (existing) return { conversation: existing, isNew: false };
    const now = Date.now();
    const conversation: UniversalConversation = {
      id: host.uid("api"),
      title,
      platform: "deepseek",
      source: "api",
      model,
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    host.getConversations().push(conversation);
    tab.conversationId = conversation.id;
    tab.draft = false;
    tab.title = host.conversationTitle(conversation);
    return { conversation, isNew: true };
  }

  async function finishOcrFailure(job: OcrJob, reason: OcrErrorReason): Promise<void> {
    if (job.cancelled) return;
    job.message.ocrProgress = undefined;
    job.message.ocrError = {
      message: ocrErrorText(reason),
      retryable: reason !== "too-large" && reason !== "pages" && reason !== "encrypted" && reason !== "unsupported",
    };
    host.refreshConversationPanel(host.getActiveTab());
    host.showToast(ocrErrorText(reason), "error");
  }

  async function runOcr(job: OcrJob): Promise<void> {
    const { conversation, message, file, tabId } = job;
    message.ocrError = undefined;
    message.content = "";
    message.ocrProgress = { page: 1, total: 1 };
    host.refreshConversationPanel(host.getActiveTab());
    host.scrollToBottom(tabId);
    try {
      const result = await ocrDocument(host.activeApiConfig(), file, {
        signal: job.controller.signal,
        onProgress: (page, total) => {
          if (job.cancelled || job.controller.signal.aborted) return;
          message.ocrProgress = { page, total };
          host.refreshConversationPanel(host.getActiveTab());
        },
      });
      if (job.cancelled || job.controller.signal.aborted) return;
      const content = buildOcrContent(result.pages);
      if (!content) throw new OcrError("empty", "没有识别到文字");
      message.content = content;
      message.ocrProgress = undefined;
      message.ocrError = undefined;
      message.ocr = { pages: result.pageCount, chars: result.chars };
      message.model = "OCR";
      message.providerName = "DeepSeek";
      message.createdAt = Date.now();
      conversation.updatedAt = Date.now();
      await putConversation(conversation);
      ocrJobs.delete(message.id);
      await host.reloadConversations(false);
      host.refreshConversationPanel(host.getActiveTab());
      host.refreshDashboard();
      host.renderSidebar();
      host.renderTabs();
      host.scrollToBottom(tabId);
      host.showToast(`已识别 ${result.pageCount} 页`);
    } catch (error) {
      if (job.cancelled || job.controller.signal.aborted || error instanceof DOMException && error.name === "AbortError") return;
      const reason = error instanceof OcrError ? error.reason : "network";
      await finishOcrFailure(job, reason);
    }
  }

  async function addDocumentFile(file: File, tab: TabState, section: HTMLElement): Promise<void> {
    if (!isOcrCandidate(file)) {
      host.showToast(`${file.name} 不是可识别的 PDF 或图片文件`, "error");
      return;
    }
    if (!ocrGateToast()) return;
    const inspected = await inspectOcrFile(file);
    const blocked = ocrPreflightText(file, inspected.pages, inspected.encrypted);
    if (blocked) {
      host.showToast(blocked, "error");
      return;
    }
    const provider = host.activeProvider();
    if (!provider) {
      host.showToast("请先配置模型提供商", "error");
      return;
    }
    const { conversation, isNew } = ensureConversation(tab, file.name.replace(/\.[^.]+$/, "").slice(0, 34) || "文档识别", provider.model);
    const message: UniversalMessage = {
      id: host.uid("msg"),
      role: "assistant",
      content: "",
      createdAt: Date.now(),
      source: "api",
      origin: "ocr",
      model: "OCR",
      providerName: host.providerLabel(provider),
      ocrProgress: { page: 1, total: Math.max(1, inspected.pages) },
    };
    conversation.messages.push(message);
    conversation.updatedAt = Date.now();
    tab.inputDraft = "";
    host.renderTabs();
    host.refreshConversationPanel(host.getActiveTab());
    host.scrollToBottom(tab.id);
    const job: OcrJob = { controller: new AbortController(), tabId: tab.id, conversation, message, file, isNew, cancelled: false };
    ocrJobs.set(message.id, job);
    void runOcr(job);
  }

  async function cancelOcr(messageId: string): Promise<void> {
    const job = ocrJobs.get(messageId);
    if (!job) return;
    job.cancelled = true;
    job.controller.abort();
    ocrJobs.delete(messageId);
    const tab = host.getTabs().find((item) => item.id === job.tabId);
    job.conversation.messages = job.conversation.messages.filter((item) => item.id !== messageId);
    if (job.isNew && tab) {
      const list = host.getConversations();
      const index = list.indexOf(job.conversation);
      if (index >= 0) list.splice(index, 1);
      tab.conversationId = undefined;
      tab.draft = true;
      tab.title = "新对话";
    }
    await host.reloadConversations(false);
    if (tab) host.refreshConversationPanel(tab);
    host.renderTabs();
    host.showToast("已取消识别，未写入任何内容", "info");
  }

  async function retryOcr(messageId: string): Promise<void> {
    const job = ocrJobs.get(messageId);
    if (!job) return;
    if (!ocrGateToast()) return;
    job.controller = new AbortController();
    job.cancelled = false;
    void runOcr(job);
  }

  function asrGateToast(): boolean {
    const gate = host.asrGateReason();
    if (gate === "ok") return true;
    host.showToast(
      gate === "provider" ? "语音输入只支持 DeepSeek 官方地址" : "语音输入已关闭，请先在设置中开启",
      "error",
    );
    return false;
  }

  function setVoiceStatus(tabId: string, text: string): void {
    const panel = host.getPanel(tabId);
    const status = panel?.querySelector<HTMLElement>("[data-stream-status]");
    if (status) status.textContent = text;
  }

  /* ---------------------------- 长按录音浮层 ---------------------------- */

  interface VoiceOverlay {
    root: HTMLElement;
    canvas: HTMLCanvasElement;
    timer: HTMLElement;
    hint: HTMLElement;
    state: "recording" | "transcribing";
  }

  let voiceOverlay: VoiceOverlay | null = null;
  let waveFrame = 0;
  let analyser: AnalyserNode | null = null;
  let waveContext: AudioContext | null = null;
  let waveColor = "";

  function ensureVoiceOverlay(): VoiceOverlay {
    if (voiceOverlay) return voiceOverlay;
    const root = document.createElement("div");
    root.className = "voice-overlay";
    root.hidden = true;
    root.setAttribute("aria-hidden", "true");
    root.innerHTML = `
      <div class="voice-overlay-panel" role="dialog" aria-modal="true" aria-label="语音输入">
        <p class="voice-overlay-kicker">语音输入</p>
        <canvas class="voice-wave" data-voice-wave aria-hidden="true"></canvas>
        <p class="voice-overlay-timer" data-voice-timer>0.0s</p>
        <p class="voice-overlay-hint" data-voice-hint>松开发送，转成文字后可直接编辑</p>
      </div>`;
    document.body.append(root);
    voiceOverlay = {
      root,
      canvas: root.querySelector<HTMLCanvasElement>("[data-voice-wave]")!,
      timer: root.querySelector<HTMLElement>("[data-voice-timer]")!,
      hint: root.querySelector<HTMLElement>("[data-voice-hint]")!,
      state: "recording",
    };
    return voiceOverlay;
  }

  /** 示波器曲线：时域采样直接画成一条左右跑动的波浪线，比等高的柱状更像「在听」。 */
  function drawWave(samples: Uint8Array): void {
    const overlay = voiceOverlay;
    if (!overlay) return;
    const canvas = overlay.canvas;
    const context = canvas.getContext("2d");
    if (!context) return;
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const cssWidth = canvas.clientWidth || 320;
    const cssHeight = canvas.clientHeight || 96;
    const pixelWidth = Math.round(cssWidth * dpr);
    const pixelHeight = Math.round(cssHeight * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, cssWidth, cssHeight);
    if (!waveColor) {
      waveColor = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#4D6BFE";
    }
    const mid = cssHeight / 2;
    const amplitude = mid - 6;
    context.lineWidth = 2;
    context.lineJoin = "round";
    context.strokeStyle = waveColor;
    context.beginPath();
    // 采样比像素多，横向按像素取最近的样本，画出来就是连续的波浪而不是锯齿柱。
    for (let x = 0; x <= cssWidth; x += 1) {
      const index = Math.min(samples.length - 1, Math.round((x / cssWidth) * (samples.length - 1)));
      const deviation = (samples[index] - 128) / 128;
      const y = mid + Math.max(-1, Math.min(1, deviation * 1.6)) * amplitude;
      if (x === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.stroke();
  }

  function stopWaveLoop(): void {
    if (waveFrame) {
      window.cancelAnimationFrame(waveFrame);
      waveFrame = 0;
    }
    analyser = null;
    const context = waveContext;
    waveContext = null;
    if (context) void context.close().catch(() => undefined);
  }

  /** 用真实麦克风流画波形：没有 analyser 时保持一条静音直线，不假装有声音。 */
  function startWaveLoop(stream: MediaStream): void {
    stopWaveLoop();
    drawWave(new Uint8Array(256).fill(128));
    try {
      const context = new AudioContext();
      waveContext = context;
      const source = context.createMediaStreamSource(stream);
      const node = context.createAnalyser();
      node.fftSize = 1024;
      node.smoothingTimeConstant = 0.6;
      source.connect(node);
      analyser = node;
      const buffer = new Uint8Array(node.fftSize);
      const tick = (): void => {
        if (!analyser) return;
        analyser.getByteTimeDomainData(buffer);
        drawWave(buffer);
        waveFrame = window.requestAnimationFrame(tick);
      };
      waveFrame = window.requestAnimationFrame(tick);
    } catch {
      // 例：老浏览器不支持 WebAudio，留一条直线即可。
      analyser = null;
    }
  }

  function showVoiceOverlay(state: VoiceOverlay["state"], timerText?: string): void {
    const overlay = ensureVoiceOverlay();
    overlay.state = state;
    overlay.root.hidden = false;
    overlay.root.setAttribute("aria-hidden", "false");
    overlay.root.classList.toggle("is-transcribing", state === "transcribing");
    overlay.hint.textContent =
      state === "transcribing" ? "正在转写…" : "松开发送，转成文字后可直接编辑";
    if (timerText !== undefined) overlay.timer.textContent = timerText;
    // 主题切换后线条颜色要跟着走，每次打开重新取一次。
    waveColor = "";
  }

  function updateVoiceOverlayTimer(seconds: number): void {
    if (!voiceOverlay || voiceOverlay.root.hidden || voiceOverlay.state !== "recording") return;
    voiceOverlay.timer.textContent = `${seconds.toFixed(1)}s`;
  }

  function hideVoiceOverlay(): void {
    stopWaveLoop();
    if (!voiceOverlay) return;
    voiceOverlay.root.hidden = true;
    voiceOverlay.root.setAttribute("aria-hidden", "true");
    voiceOverlay.root.classList.remove("is-transcribing");
  }

  async function startVoice(tab: TabState, section: HTMLElement): Promise<void> {
    if (voiceSession) {
      await stopVoice(false);
      return;
    }
    if (!asrGateToast()) return;
    if (voicePermissionDenied) {
      host.showToast(voicePermissionText(true), "error");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      host.showToast("当前环境不支持录音，请改用桌面版或浏览器", "error");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, sampleRate: 16_000, echoCancellation: true, noiseSuppression: true },
      });
    } catch (error) {
      const name = (error as { name?: string } | null)?.name;
      voicePermissionDenied = name === "NotAllowedError" || name === "SecurityError";
      host.showToast(voicePermissionText(voicePermissionDenied), "error");
      return;
    }
    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";
    let recorder: MediaRecorder;
    try {
      recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      host.showToast("无法初始化录音，请检查麦克风设备", "error");
      return;
    }
    const chunks: Blob[] = [];
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    });
    const startedAt = Date.now();
    recorder.start(250);
    const session: VoiceSession = {
      tabId: tab.id,
      recorder,
      stream,
      chunks,
      startedAt,
      maxTimer: 0,
      tickTimer: 0,
      cancelled: false,
    };
    session.tickTimer = window.setInterval(() => {
      if (voiceSession !== session) return;
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      updateVoiceOverlayTimer((Date.now() - startedAt) / 1000);
      if (elapsed >= 100) {
        const remain = Math.max(0, VOICE_MAX_SECONDS - elapsed);
        setVoiceStatus(tab.id, `录音中 · ${remain} 秒后自动截断`);
      } else {
        setVoiceStatus(tab.id, `录音中 · ${elapsed} 秒`);
      }
    }, 500);
    session.maxTimer = window.setTimeout(() => {
      if (voiceSession !== session) return;
      host.showToast(`已录满 ${VOICE_MAX_SECONDS} 秒，自动停止并转写`, "info");
      void stopVoice(true);
    }, VOICE_MAX_SECONDS * 1000);
    voiceSession = session;
    // 长按期间手指滑出按钮、或在别处松开，都要能停止录音；
    // 只靠面板上的 pointerup 在移动端会漏掉（浮层已经盖住了面板）。
    const onRelease = (): void => {
      if (voiceSession) void stopVoice(false);
    };
    const onCancel = (): void => {
      if (voiceSession) cancelVoice("录音已取消");
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && voiceSession) cancelVoice("录音已取消");
    };
    window.addEventListener("pointerup", onRelease, true);
    window.addEventListener("pointercancel", onCancel, true);
    window.addEventListener("keydown", onKey, true);
    voiceGlobalCleanup = () => {
      window.removeEventListener("pointerup", onRelease, true);
      window.removeEventListener("pointercancel", onCancel, true);
      window.removeEventListener("keydown", onKey, true);
      voiceGlobalCleanup = null;
    };
    showVoiceOverlay("recording", "0.0s");
    startWaveLoop(stream);
    syncPanel(tab, section);
    setVoiceStatus(tab.id, "录音中 · 0 秒");
  }

  async function stopVoice(autoTruncated = false): Promise<void> {
    const session = voiceSession;
    if (!session) {
      hideVoiceOverlay();
      return;
    }
    voiceSession = null;
    voiceGlobalCleanup?.();
    window.clearInterval(session.tickTimer);
    window.clearTimeout(session.maxTimer);
    showVoiceOverlay("transcribing");
    stopWaveLoop();
    const blob = await new Promise<Blob>((resolve) => {
      const finish = () => resolve(new Blob(session.chunks, { type: session.recorder.mimeType || "audio/webm" }));
      if (session.recorder.state === "inactive") {
        finish();
        return;
      }
      session.recorder.addEventListener("stop", finish, { once: true });
      session.recorder.stop();
    });
    session.stream.getTracks().forEach((track) => track.stop());
    const tab = host.getTabs().find((item) => item.id === session.tabId);
    const section = tab ? host.getPanel(tab.id) : undefined;
    if (tab && section) syncPanel(tab, section);
    if (session.cancelled) return;
    setVoiceStatus(session.tabId, "正在准备音频…");
    try {
      const normalized = await normalizeRecording(blob);
      if (normalized.durationMs < VOICE_MIN_SECONDS * 1000) {
        setVoiceStatus(session.tabId, "录音太短，未上传");
        hideVoiceOverlay();
        host.showToast("录音太短，至少说 1 秒再试", "info");
        return;
      }
      if (normalized.rms < VOICE_SILENCE_RMS) {
        setVoiceStatus(session.tabId, "没有检测到声音，未上传");
        hideVoiceOverlay();
        host.showToast("没有检测到声音，请检查麦克风后重试", "info");
        return;
      }
      lastVoice = { blob: normalized.wav, tabId: session.tabId };
      await runAsr(session.tabId, normalized.wav, autoTruncated);
    } catch (error) {
      setVoiceStatus(session.tabId, "音频处理失败");
      hideVoiceOverlay();
      host.showToast(error instanceof Error ? error.message : "音频处理失败", "error");
    }
  }

  async function runAsr(tabId: string, wav: Blob, autoTruncated = false): Promise<void> {
    asrAbort?.abort();
    const controller = new AbortController();
    asrAbort = controller;
    setVoiceStatus(tabId, "正在转写…");
    try {
      const result = await transcribeAudio(host.activeApiConfig(), wav, controller.signal);
      const tab = host.getTabs().find((item) => item.id === tabId);
      if (!tab) return;
      const text = result.text.trim();
      tab.inputDraft = (tab.inputDraft ?? "").trim() ? `${(tab.inputDraft ?? "").trim()}\n${text}` : text;
      const input = host.getPanel(tabId)?.querySelector<HTMLTextAreaElement>("[data-composer]");
      if (input) {
        input.value = tab.inputDraft;
        autoGrow(input);
        input.focus();
      }
      lastVoice = null;
      setVoiceStatus(tabId, autoTruncated ? `已转写（录音已截断到 ${VOICE_MAX_SECONDS} 秒）` : "已转写，可编辑后发送");
      hideVoiceOverlay();
      const panel = host.getPanel(tabId);
      if (panel) syncPanel(tab, panel);
      host.showToast("语音已转成文字，可修改后再发送", "success");
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
        hideVoiceOverlay();
        return;
      }
      const reason = error instanceof AsrError ? error.reason : "network";
      setVoiceStatus(tabId, "转写失败，可重试");
      hideVoiceOverlay();
      const tab = host.getTabs().find((item) => item.id === tabId);
      if (tab) {
        const panel = host.getPanel(tabId);
        if (panel) syncPanel(tab, panel);
      }
      host.showToast(asrErrorText(reason), "error");
    }
  }

  function cancelVoice(reason: string): void {
    hideVoiceOverlay();
    voiceGlobalCleanup?.();
    if (voiceSession) {
      const session = voiceSession;
      session.cancelled = true;
      voiceSession = null;
      window.clearInterval(session.tickTimer);
      window.clearTimeout(session.maxTimer);
      if (session.recorder.state !== "inactive") session.recorder.stop();
      session.stream.getTracks().forEach((track) => track.stop());
      const tab = host.getTabs().find((item) => item.id === session.tabId);
      if (tab) {
        const panel = host.getPanel(tab.id);
        if (panel) syncPanel(tab, panel);
        setVoiceStatus(tab.id, reason);
      }
      host.showToast(reason, "info");
    }
    if (asrAbort) {
      asrAbort.abort();
      asrAbort = null;
      host.showToast(reason, "info");
    }
  }

  function retryAsr(): void {
    if (!lastVoice) return;
    if (!asrGateToast()) return;
    void runAsr(lastVoice.tabId, lastVoice.blob);
  }

  async function organizeTranscript(): Promise<void> {
    const tab = host.getActiveTab();
    if (tab.kind !== "conversation") return;
    const text = (tab.inputDraft ?? "").trim();
    if (!text) return;
    const provider = host.activeProvider();
    if (!provider?.apiKey.trim()) {
      host.showToast("请先在设置中配置模型提供商", "error");
      return;
    }
    setVoiceStatus(tab.id, "正在整理成要点…");
    try {
      const result = await completeOnce(
        host.activeApiConfig(),
        [
          {
            role: "system",
            content:
              "你是语音转写整理器。把下面的口语转写整理成简洁的要点；出现明确行动项时单列「待办」。保留事实与数字，不编造。只输出 Markdown。",
          },
          { role: "user", content: text },
        ],
      );
      const { conversation } = ensureConversation(tab, text.slice(0, 34), provider.model);
      conversation.messages.push({
        id: host.uid("msg"),
        role: "assistant",
        content: result.trim(),
        createdAt: Date.now(),
        source: "api",
        origin: "asr",
        model: provider.model,
        providerName: host.providerLabel(provider),
      });
      conversation.updatedAt = Date.now();
      await putConversation(conversation);
      tab.inputDraft = "";
      const input = host.getPanel(tab.id)?.querySelector<HTMLTextAreaElement>("[data-composer]");
      if (input) {
        input.value = "";
        autoGrow(input);
      }
      await host.reloadConversations(false);
      host.refreshConversationPanel(tab);
      host.refreshDashboard();
      host.renderSidebar();
      host.renderTabs();
      host.scrollToBottom(tab.id);
      setVoiceStatus(tab.id, "已整理为助手消息");
    } catch (error) {
      setVoiceStatus(tab.id, "整理失败，转写仍在输入框");
      host.showToast(error instanceof Error ? error.message : "整理失败", "error");
    }
  }

  function bindPanelEvents(root: HTMLElement): void {
    root.addEventListener("pointerdown", (event) => {
      if (!host.isMobileLayout()) return;
      const target = event.target as HTMLElement;
      const button = target.closest<HTMLElement>('[data-action="toggle-voice"]');
      if (!button) return;
      event.preventDefault();
      const tab = host.getActiveTab();
      if (tab.kind !== "conversation") return;
      const section = host.getPanel(tab.id);
      if (!section) return;
      if (voiceSession) void stopVoice(false);
      else void startVoice(tab, section);
    });
    root.addEventListener("pointerup", (event) => {
      if (voiceSession && (event.target as HTMLElement).closest('[data-action="toggle-voice"]')) {
        void stopVoice(false);
      }
    });
    root.addEventListener("pointercancel", () => {
      if (voiceSession) cancelVoice("录音已取消");
    });

    root.addEventListener("keydown", (event) => {
      const target = event.target as HTMLElement;
      if (!target.matches("[data-composer]")) return;
      const input = target as HTMLTextAreaElement;
      const active = host.getActiveTab();
      const section = host.getPanel(active.id);
      if (section && slashCandidates.length > 0) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          slashSelectedIndex = (slashSelectedIndex + 1) % slashCandidates.length;
          renderSlashPopover(section, input.value);
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          slashSelectedIndex = (slashSelectedIndex - 1 + slashCandidates.length) % slashCandidates.length;
          renderSlashPopover(section, input.value);
          return;
        }
        if (event.key === "Tab") {
          event.preventDefault();
          const chosen = slashCandidates[slashSelectedIndex];
          if (chosen) applySlashCandidate(section, input, chosen);
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          hideSlashPopover(section);
          return;
        }
        if (event.key === "Enter" && !event.shiftKey) {
          const chosen = slashCandidates[slashSelectedIndex];
          const exact = parseSlashCommand(input.value);
          if (chosen && exact.kind !== "command") {
            event.preventDefault();
            applySlashCandidate(section, input, chosen);
            return;
          }
          hideSlashPopover(section);
        }
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        if (host.streamingTabId() === active.id) {
          if (event.ctrlKey || event.metaKey) interruptWithMessage(active.id);
          else queueMessage(active.id);
        } else {
          void send(active.id);
        }
      }
      active.inputDraft = input.value;
    });

    root.addEventListener("input", (event) => {
      const target = event.target as HTMLElement;
      if (!target.matches("[data-composer]")) return;
      const tab = host.getActiveTab();
      const input = target as HTMLTextAreaElement;
      tab.inputDraft = input.value;
      // 随输入实时长高/收回：清空或删短时必须缩回去，否则会留下半屏高的空输入框。
      autoGrow(input);
      const section = host.getPanel(tab.id);
      if (section) {
        renderSlashPopover(section, input.value);
        // 组装 + token 估算比单纯重绘贵；输入时合并到 120ms 一次。
        if (budgetTimer !== null) window.clearTimeout(budgetTimer);
        budgetTimer = window.setTimeout(() => {
          budgetTimer = null;
          renderBudget(tab, section);
        }, 120);
      }
    });

    root.addEventListener("click", (event) => {
      const slashBtn = (event.target as HTMLElement).closest<HTMLElement>("[data-slash-cmd]");
      if (slashBtn?.dataset.slashCmd) {
        const tab = host.getActiveTab();
        const section = host.getPanel(tab.id);
        const input = section?.querySelector<HTMLTextAreaElement>("[data-composer]");
        const cmd = slashCandidates.find((item) => item.name === slashBtn.dataset.slashCmd);
        if (section && input && cmd) applySlashCandidate(section, input, cmd);
        return;
      }
      const element = (event.target as HTMLElement).closest<HTMLElement>("[data-action]");
      const action = element?.dataset.action;
      if (!action) return;
      const tab = host.getActiveTab();
      const section = host.getPanel(tab.id);
      if (!section) return;
      const menu = section.querySelector<HTMLElement>("[data-attach-menu]");
      const toggle = section.querySelector<HTMLElement>('[data-action="toggle-attach"]');
      if (action === "clear-quote") {
        tab.quote = undefined;
        renderQuote(tab, section);
        return;
      }
      if (action === "queue-promote" || action === "queue-drop") {
        const tabId = element?.dataset.tab;
        const queueId = element?.dataset.queueId;
        if (!tabId || !queueId) return;
        const queueTab = host.getTabs().find((item) => item.id === tabId);
        if (!queueTab) return;
        if (action === "queue-drop") {
          queueTab.queue = removeQueuedSend(queueTab.queue, queueId);
          const queueSection = host.getPanel(tabId);
          if (queueSection) renderQueue(queueTab, queueSection);
        } else {
          sendQueuedNow(tabId, queueId);
        }
        return;
      }
      if (action === "toggle-attach") {
        if (!menu) return;
        menu.hidden = !menu.hidden;
        toggle?.setAttribute("aria-expanded", String(!menu.hidden));
        if (!menu.hidden) placeAttachMenu(section, menu, element!);
        return;
      }
      if (action === "attach-image") {
        if (menu) menu.hidden = true;
        toggle?.setAttribute("aria-expanded", "false");
        if (host.imageGateReason() !== "ok") {
          host.showToast(imageGateText(host.imageGateReason()), "error");
          return;
        }
        section.querySelector<HTMLInputElement>("[data-image-input]")?.click();
        return;
      }
      if (action === "attach-file") {
        if (menu) menu.hidden = true;
        toggle?.setAttribute("aria-expanded", "false");
        section.querySelector<HTMLInputElement>("[data-file-input]")?.click();
        return;
      }
      if (action === "remove-attachment") {
        const index = Number(element?.dataset.imageIndex);
        if (!Number.isFinite(index)) return;
        tab.pendingImages = (tab.pendingImages ?? []).filter((_, itemIndex) => itemIndex !== index);
        renderAttachmentStrip(tab, section);
      }
      if (action === "remove-file") {
        const index = Number(element?.dataset.fileIndex);
        if (!Number.isFinite(index)) return;
        tab.pendingFiles = (tab.pendingFiles ?? []).filter((_, itemIndex) => itemIndex !== index);
        renderAttachmentStrip(tab, section);
      }
    });

    root.addEventListener("change", (event) => {
      const target = event.target as HTMLInputElement;
      if (!(target instanceof HTMLInputElement)) return;
      const tab = host.getActiveTab();
      const section = host.getPanel(tab.id);
      if (!section) return;
      if (target.matches("[data-image-input]")) {
        const files = Array.from(target.files ?? []);
        target.value = "";
        void addImages(files, tab, section);
        return;
      }
      if (target.matches("[data-file-input]")) {
        const files = Array.from(target.files ?? []);
        target.value = "";
        for (const file of files) void addFile(file, tab, section);
      }
    });
  }

  // 松开鼠标/手指即结束录音，即使指针离开按钮也能停。
  document.addEventListener("pointerup", () => {
    if (voiceSession) void stopVoice(false);
  });
  // 切到后台时丢弃半截录音，不产生转写。
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") cancelVoice("页面进入后台，录音已取消");
  });

  // 点空白处收起附件菜单；点在附件区内部则交给上面的委托处理。
  document.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest(".attach-wrap")) return;
    document.querySelectorAll<HTMLElement>("[data-attach-menu]:not([hidden])").forEach((menu) => {
      menu.hidden = true;
      const panel = menu.closest<HTMLElement>(".composer");
      panel?.querySelector<HTMLElement>('[data-action="toggle-attach"]')?.setAttribute("aria-expanded", "false");
    });
  });

  /* ---------------- 发送 / 停止 ---------------- */

  function toApiMessages(conversation: UniversalConversation): ChatMessage[] {
    const history = conversation.messages.filter((message) => message.role !== "system");
    const scoped = conversation.inheritMode === "all" ? history : history.slice(-10);
    return scoped.map((message) => ({
      role: message.role === "assistant" ? "assistant" : "user",
      // 纯图片消息正文为空；补一个占位，避免历史里出现空 user 消息。
      content: message.content || (message.attachments?.length ? "[图片]" : ""),
    }));
  }

  function isAbortError(error: unknown): boolean {
    if ((error as { name?: string } | null)?.name === "AbortError") return true;
    const text = error instanceof Error ? error.message : String(error);
    return /user aborted|signal is aborted|aborted a request/i.test(text);
  }

  /** 生成中把当前输入放进队列；空闲时等价于点发送。 */
  function sendOrQueue(tabId: string): void {
    if (host.streamingTabId() === tabId) {
      queueMessage(tabId);
      return;
    }
    void send(tabId);
  }

  function queueMessage(tabId: string): void {
    const tab = host.getTabs().find((item) => item.id === tabId);
    if (!tab) return;
    if ((tab.pendingImages?.length ?? 0) + (tab.pendingFiles?.length ?? 0) > 0) {
      host.showToast("生成中不能排队带附件的消息，等本轮结束后再发", "info");
      return;
    }
    const section = host.getPanel(tabId);
    const input = section?.querySelector<HTMLTextAreaElement>("[data-composer]");
    const typed = (input?.value ?? tab.inputDraft ?? "").trim();
    const result = enqueueSend(tab.queue, typed, host.uid("queue"), Date.now());
    if (!result.ok) {
      host.showToast(result.reason === "full" ? "队列已满，先发一条或撤回一条" : "先输入内容再排队", "info");
      return;
    }
    tab.queue = result.queue;
    if (input) {
      input.value = "";
      autoGrow(input);
    }
    tab.inputDraft = "";
    if (section) renderQueue(tab, section);
    host.showToast(`已加入队列（第 ${result.queue.length} 条），本轮结束后发送`, "info");
  }

  /** Ctrl+Enter：把当前输入插到队首并中断当前生成。 */
  function interruptWithMessage(tabId: string): void {
    const tab = host.getTabs().find((item) => item.id === tabId);
    if (!tab) return;
    if ((tab.pendingImages?.length ?? 0) + (tab.pendingFiles?.length ?? 0) > 0) {
      host.showToast("生成中不能插话带附件的消息，等本轮结束后再发", "info");
      return;
    }
    const section = host.getPanel(tabId);
    const input = section?.querySelector<HTMLTextAreaElement>("[data-composer]");
    const typed = (input?.value ?? tab.inputDraft ?? "").trim();
    const id = host.uid("queue");
    const result = enqueueSend(tab.queue, typed, id, Date.now());
    if (!result.ok) {
      host.showToast("先输入内容再插话", "info");
      return;
    }
    tab.queue = promoteQueuedSend(result.queue, id);
    if (input) {
      input.value = "";
      autoGrow(input);
    }
    tab.inputDraft = "";
    if (section) renderQueue(tab, section);
    if (host.streamingTabId() === tabId) {
      host.abortController()?.abort();
      host.showToast("正在中断当前生成，随后发送这条", "info");
    } else {
      resumeQueue(tabId);
    }
  }

  /** 成功后或停止后只取队首一条，避免并发两次 send。 */
  function resumeQueue(tabId: string): void {
    if (host.streamingTabId()) return;
    const tab = host.getTabs().find((item) => item.id === tabId);
    if (!tab) return;
    const { next, rest } = dequeueSend(tab.queue);
    if (!next) return;
    tab.queue = rest;
    const section = host.getPanel(tabId);
    const input = section?.querySelector<HTMLTextAreaElement>("[data-composer]");
    if (input) {
      input.value = next.text;
      autoGrow(input);
    }
    tab.inputDraft = next.text;
    if (section) renderQueue(tab, section);
    void send(tabId);
  }

  function sendQueuedNow(tabId: string, queueId: string): void {
    const tab = host.getTabs().find((item) => item.id === tabId);
    if (!tab) return;
    const section = host.getPanel(tabId);
    if (host.streamingTabId() === tabId) {
      tab.queue = promoteQueuedSend(tab.queue, queueId);
      if (section) renderQueue(tab, section);
      host.abortController()?.abort();
      host.showToast("正在中断当前生成，随后发送这条", "info");
      return;
    }
    tab.queue = promoteQueuedSend(tab.queue, queueId);
    resumeQueue(tabId);
  }

  /** 用户发新消息时中止正在生成的摘要，避免请求完成后又被守卫丢弃。 */
  function abortSummary(conversationId: string): void {
    const controller = summaryAborts.get(conversationId);
    if (!controller) return;
    controller.abort();
    summaryAborts.delete(conversationId);
  }

  async function summarize(
    tabId: string,
    options: { force?: boolean; silent?: boolean } = {},
  ): Promise<boolean> {
    const tab = host.getTabs().find((item) => item.id === tabId);
    if (!tab || tab.kind !== "conversation") return false;
    const conversation = host.getConversation(tab);
    if (!conversation) return false;
    const provider = host.activeProvider();
    if (!provider?.apiKey.trim()) {
      if (!options.silent) host.showToast("请先在设置中配置模型提供商", "error");
      return false;
    }
    if (summarizing.has(conversation.id)) return false;
    if (!options.force && host.summaryFrozen()) {
      if (!options.silent) host.showToast("自动摘要已冻结；可手动「立即摘要」或 /compact", "info");
      return false;
    }
    const previous = latestValidSummary(conversation.messages, conversation.summaries)?.summary.text;
    const plan = planSummary(conversation.messages, conversation.summaries, { force: options.force });
    if (!plan) {
      if (!options.silent) {
        host.showToast(
          options.force
            ? "没有可摘要的内容：最近 6 条会保留原文，至少还需要 2 条更早的消息"
            : "内容还不够，达到 12 条或 6000 字后会自动摘要",
          "info",
        );
      }
      return false;
    }
    summarizing.add(conversation.id);
    const snapshot = summaryContextSnapshot(conversation);
    const controller = new AbortController();
    summaryAborts.set(conversation.id, controller);
    try {
      const text = await completeOnce(
        host.activeApiConfig(),
        buildSummaryPrompt(conversation.messages, plan, previous),
        controller.signal,
      );
      if (controller.signal.aborted) return false;
      const current = host.getConversations().find((item) => item.id === conversation.id);
      if (!current || isSummaryContextStale(snapshot, current)) {
        host.showToast("对话已变化，本次摘要已丢弃", "info");
        return false;
      }
      current.summaries = applySummary(current, plan, text, Date.now(), provider.model);
      current.updatedAt = Date.now();
      await putConversation(current);
      await host.reloadConversations(false);
      if (!options.silent) host.showToast(`已更新摘要，覆盖 ${plan.messageCount} 条较早消息`);
      return true;
    } catch (error) {
      // 主动取消不是失败：用户已经发了新消息，这次摘要不再需要。
      if (controller.signal.aborted) return false;
      if (!options.silent) host.showToast(error instanceof Error ? error.message : "摘要失败", "error");
      return false;
    } finally {
      if (summaryAborts.get(conversation.id) === controller) summaryAborts.delete(conversation.id);
      summarizing.delete(conversation.id);
    }
  }

  /** 输出触顶后接着写：只更新这条回答，不新增用户消息，也不重复已写内容。 */
  async function continueMessage(tabId: string, index: number): Promise<void> {
    const tab = host.getTabs().find((item) => item.id === tabId);
    const conversation = tab ? host.getConversation(tab) : undefined;
    const message = conversation?.messages[index];
    if (!tab || !conversation || !message) return;
    if (message.role !== "assistant" || message.terminal !== "length") return;
    if (index !== conversation.messages.length - 1) {
      host.showToast("只能继续最后一条回答；后面的消息会打乱上下文", "info");
      return;
    }
    if (host.streamingTabId()) {
      host.showToast("当前还有回答在生成，先停止再继续写", "info");
      return;
    }
    const provider = host.activeProvider();
    if (!provider) {
      host.showToast("先在设置里添加模型提供商", "error");
      return;
    }
    const base = message.content;
    if (!base.trim()) {
      host.showToast("这条回答没有可接着写的内容，请用“重说”", "info");
      return;
    }

    const controller = new AbortController();
    host.setAbortController(controller);
    host.setStreamingTabId(tabId);
    let latest = base;
    let lastPersistAt = 0;
    let tokenUsage: TokenUsage | undefined;
    const flush = (force = false): void => {
      const now = Date.now();
      if (!force && now - lastPersistAt < 1000) return;
      lastPersistAt = now;
      message.content = latest;
      message.streamState = "streaming";
      conversation.updatedAt = now;
      void putConversation(conversation).catch((error) => {
        console.warn("[continue] 草稿落盘失败", error);
      });
    };

    message.terminal = undefined;
    message.streamState = "streaming";
    conversation.updatedAt = Date.now();
    try {
      await putConversation(conversation);
    } catch (error) {
      message.streamState = undefined;
      message.terminal = "length";
      host.setAbortController(null);
      host.setStreamingTabId(null);
      host.showSaveFailure(error);
      return;
    }
    host.beginStream(tabId, index, message.model);
    host.appendStreamChunk(tabId, base);
    updateStreamingUi(tabId, true, "正在接着写…");
    host.renderTabs();

    try {
      const contextMessages = toApiMessages(conversation);
      contextMessages.push({
        role: "user",
        content: "请从上面这条回答中断的地方接着写，只写后续内容，不要重复已经写过的部分。",
      });
      if (conversation.systemPrompt?.trim()) {
        contextMessages.unshift({ role: "system", content: conversation.systemPrompt.trim() });
      }
      const result = await streamChat(
        host.apiConfigForConversation(conversation),
        contextMessages,
        { webSearch: false, thinking: false },
        {
          onUsage: (value) => {
            tokenUsage = value;
          },
          onDelta: (textNow) => {
            latest = base + textNow;
            flush();
            host.appendStreamChunk(tabId, latest);
          },
        },
        controller.signal,
      );
      latest = base + result.content;
      host.appendStreamChunk(tabId, latest);
      host.finishStream(tabId);
      message.content = latest;
      message.terminal = messageTerminalFor(result.finishReason, latest);
      message.streamState = undefined;
      message.usage = tokenUsage;
      conversation.updatedAt = Date.now();
      if (tokenUsage) host.recordUsage(provider, tokenUsage);
      await putConversation(conversation);
      host.setAbortController(null);
      host.setStreamingTabId(null);
      await host.reloadConversations(false);
      host.refreshConversationPanel(tab);
      updateStreamingUi(tabId, false);
      host.renderSidebar();
      host.renderTabs();
      host.refreshDashboard();
      host.scrollToBottom(tabId);
      if (message.terminal === "length") {
        host.showToast("又到输出上限了，可以再点一次继续写", "info");
      }
    } catch (error) {
      host.finishStream(tabId);
      host.setAbortController(null);
      host.setStreamingTabId(null);
      if (isAbortError(error)) {
        message.content = latest;
        message.terminal = "length";
        message.streamState = undefined;
        conversation.updatedAt = Date.now();
        try {
          await putConversation(conversation);
        } catch (saveError) {
          host.showSaveFailure(saveError);
        }
        await host.reloadConversations(false);
        host.refreshConversationPanel(tab);
        updateStreamingUi(tabId, false);
        host.scrollToBottom(tabId);
        host.showToast("已停止续写，已保留写出的部分", "info");
        return;
      }
      message.content = base;
      message.terminal = "length";
      message.streamState = undefined;
      conversation.updatedAt = Date.now();
      try {
        await putConversation(conversation);
      } catch (saveError) {
        host.showSaveFailure(saveError);
      }
      await host.reloadConversations(false);
      host.refreshConversationPanel(tab);
      updateStreamingUi(tabId, false, "继续生成失败");
      host.showApiError(tabId, error);
    }
  }

  async function send(tabId: string): Promise<void> {
    const tab = host.getTabs().find((item) => item.id === tabId);
    if (!tab) return;
    const section = host.getPanel(tabId);
    const input = section?.querySelector<HTMLTextAreaElement>("[data-composer]");
    const typed = (input?.value ?? tab.inputDraft ?? "").trim();
    const pendingImages = [...(tab.pendingImages ?? [])];
    const pendingFiles = [...(tab.pendingFiles ?? [])];
    const clearComposer = (): void => {
      if (input) {
        input.value = "";
        autoGrow(input);
      }
      tab.inputDraft = "";
    };
    // 斜杠命令：只走既有动作；带附件时不解析，避免把文件内容当命令。
    if (pendingImages.length === 0 && pendingFiles.length === 0) {
      const parsed = parseSlashCommand(typed);
      if (parsed.kind === "unknown") {
        host.showToast(`没有 /${parsed.name} 这个命令。可用：\n${slashHelpText()}`, "info");
        return;
      }
      if (parsed.kind === "command") {
        const { command, args } = parsed;
        if (command.name === "compact") {
          clearComposer();
          void summarize(tabId, { force: true });
          return;
        }
        if (command.name === "export") {
          const format = args === "json" || args === "word" ? args : "markdown";
          clearComposer();
          host.exportActiveConversation(format);
          return;
        }
        if (command.name === "model") {
          clearComposer();
          host.focusModelSwitcher(tabId);
          return;
        }
        if (command.name === "new") {
          clearComposer();
          host.startNewConversation();
          return;
        }
        if (command.name === "search") {
          if (!args) {
            host.showToast("用法：/search 关键词", "info");
            return;
          }
          clearComposer();
          host.openSearchQuery(args);
          return;
        }
      }
    }
    if (host.streamingTabId()) return;
    const provider = host.activeProvider();
    if (!provider?.apiKey.trim()) {
      host.showToast("请先在设置中添加并配置模型提供商", "error");
      host.openSettings();
      return;
    }
    let apiConfig = host.activeApiConfig();
    if (!typed && !tab.quote && pendingImages.length === 0 && pendingFiles.length === 0) return;
    host.stopSpeech?.();
    // 文件正文与输入框文字一起组成这一条消息；输入框本身只留用户自己打的字。
    const quoteBlock = tab.quote ? buildQuoteBlock(tab.quote.text) : "";
    const promptText = `${quoteBlock}${composePromptWithFiles(typed, pendingFiles) || "请描述这张图片"}`;
    const titleSource = typed || tab.quote?.text.slice(0, 34) || pendingFiles[0]?.name || "";

    let conversation = host.getConversation(tab);
    const isNew = !conversation;
    if (!conversation) {
      const now = Date.now();
      conversation = {
        id: host.uid("api"),
        title: titleSource.slice(0, 34) || "新对话",
        platform: "deepseek",
        source: "api",
        model: provider.model,
        messages: [],
        createdAt: now,
        updatedAt: now,
      };
      host.getConversations().push(conversation);
      tab.conversationId = conversation.id;
      tab.draft = false;
      tab.title = host.conversationTitle(conversation);
    }
    apiConfig = host.apiConfigForConversation(conversation);
    // 新消息会改变摘要覆盖区间；旧摘要请求立即中止，不再等待后丢弃。
    abortSummary(conversation.id);

    const prior = [...conversation.messages];
    const priorUpdatedAt = conversation.updatedAt;
    const priorTitle = conversation.title;
    const entrySelection =
      tab.memoryMounted !== false
        ? selectMemoryEntries(host.memoryEntries(), promptText)
        : { before: [], after: [], usedCodePoints: 0 };
    const memoryRefs: MemoryReference[] =
      tab.memoryMounted !== false ? retrieveMemory(promptText, host.getConversations(), conversation.id, 6) : [];
    // 原图先落附件库；用户消息只存元数据，阅读界面按 key 懒加载。
    const attachments: UniversalAttachment[] = [];
    /** 已成功写库的附件 key；发送失败时按这份清单回收，避免孤儿。 */
    const writtenAttachmentKeys: string[] = [];
    for (const image of pendingImages) {
      try {
        await putAttachment({
          key: image.key,
          name: image.name,
          size: image.size,
          mime: image.mime,
          createdAt: Date.now(),
          blob: dataUrlToBlob(image.dataUrl),
        });
        writtenAttachmentKeys.push(image.key);
        attachments.push({ name: image.name, size: image.size, key: image.key, mime: image.mime, kind: "image" });
      } catch {
        host.showToast(`${image.name} 写入附件库失败，本次仍会发送`, "error");
      }
    }
    const now = Date.now();
    const userMessage: UniversalMessage = {
      id: host.uid("msg"),
      role: "user",
      // 正文包含附件文字：历史、重说与导出都靠它，删掉就无法复现当时的内容。
      content: promptText,
      createdAt: now,
      source: "api",
      model: provider.model,
      attachments: attachments.length ? attachments : undefined,
      files: pendingFiles.length
        ? pendingFiles.map((file) => ({ name: file.name, size: file.size, chars: file.chars, clipped: file.clipped }))
        : undefined,
    };
    conversation.messages.push(userMessage);
    conversation.updatedAt = now;
    if (isNew) {
      conversation.title = titleSource.slice(0, 34) || (pendingImages.length ? "图片对话" : "新对话");
    }

    host.clearApiError(tabId);
    if (input) {
      input.value = "";
      autoGrow(input);
    }
    tab.inputDraft = "";
    tab.quote = undefined;
    if (section) renderQuote(tab, section);
    // 只追加这一条用户消息，不整段重建消息流（重建会让发送按钮按下去卡一帧）。
    host.appendMessage(tab, userMessage);
    host.scrollToBottom(tabId);

    let contextMessages: ChatMessage[] = toApiMessages(conversation).slice(0, -1);
    const previousTitle = isNew ? "" : priorTitle;
    const previousUpdatedAt = isNew ? 0 : priorUpdatedAt;
    const userContent: string | ChatContentPart[] = pendingImages.length
      ? [
          { type: "text", text: promptText },
          ...pendingImages.map(
            (image): ChatContentPart => ({ type: "image_url", image_url: { url: image.dataUrl } }),
          ),
        ]
      : promptText;
    let assistantMessage: UniversalMessage | null = null;
    let latest = "";
    let lastStreamPersistAt = 0;
    let startPersisted = false;
    let tokenUsage: TokenUsage | undefined;
    let webSources: WebSource[] = [];
    let toolSteps: ToolStep[] = [];
    // 联网只对官方地址生效；关着就与旧版本请求体完全一致。
    const webSearch = host.supportsWebSearch() && tab.webSearch === true;
    // 思考默认开启；用户显式关掉才下发 disabled。
    const thinking = host.supportsDeepThink() ? tab.thinking !== false : undefined;
    // 中断控制器要在任何请求（含压缩后的请求）之前就绪，否则这一阶段点停止是空操作。
    const controller = new AbortController();
    host.setAbortController(controller);
    host.setStreamingTabId(tabId);
    try {
      // 组装顺序：历史 → 预算压缩 → 角色归一 → 记忆并入本次提问。
      // 记忆不能作为独立 system 夹在历史与提问之间：它不落库，下一轮的历史会与
      // 上一轮的请求前缀错位，DeepSeek 的整段前缀缓存就失效了。
      const entryBefore = buildMemoryEntriesBefore(entrySelection.before);
      const entryAfter = buildMemoryEntriesAfter(entrySelection.after);
      const memoryPrompt = [entryBefore, memoryRefs.length > 0 ? buildMemorySystemPrompt(memoryRefs) : ""]
        .filter(Boolean)
        .join("\n\n");
      const composed = composeRequestMessages({
        history: contextMessages,
        userContent,
        memoryPrompt,
        memoryAfterPrompt: entryAfter,
        systemPrompt: conversation.systemPrompt,
        summaryPrompt: buildSummaryInsertion(conversation.messages, conversation.summaries),
        contextTokens: apiConfig.contextTokens ?? 0,
      });
      contextMessages = composed.messages;
      if (composed.compaction.digestApplied) {
        host.showToast(`已压缩 ${composed.compaction.dropped} 条较早消息以适配上下文预算`, "info");
      }

      assistantMessage = {
        id: host.uid("msg"),
        role: "assistant",
        content: "",
        createdAt: Date.now(),
        source: "api",
        model: provider.model,
        providerName: host.providerLabel(provider),
        memoryRefs,
      };
      conversation.messages.push(assistantMessage);
      const assistantIndex = conversation.messages.length - 1;
      assistantMessage.streamState = "streaming";
      conversation.updatedAt = Date.now();
      // 先把用户消息与助手占位落库：进程被杀后至少能看到这一轮和空回答。
      await putConversation(conversation);
      startPersisted = true;
      /** 流式期间最多每秒落一次盘；不刷新列表，避免打断生成。 */
      const flushStream = (force = false): void => {
        if (!assistantMessage) return;
        const now = Date.now();
        if (!force && now - lastStreamPersistAt < 1000) return;
        lastStreamPersistAt = now;
        assistantMessage.content = latest || assistantMessage.content;
        assistantMessage.streamState = "streaming";
        conversation.updatedAt = now;
        void putConversation(conversation).catch((error) => {
          console.warn("[stream] 草稿落盘失败", error);
        });
      };
      host.beginStream(tabId, assistantIndex, provider.model);

      updateStreamingUi(tabId, true, webSearch ? "正在联网搜索并生成…" : "正在生成…");
      host.renderTabs();

      const result = await streamChat(
        apiConfig,
        contextMessages,
        { webSearch, thinking },
        {
          onUsage: (value) => {
            tokenUsage = value;
          },
          onDelta: (textNow) => {
            latest = textNow;
            flushStream();
            host.appendStreamChunk(tabId, textNow);
          },
          onSources: (value) => {
            webSources = value;
          },
          onSteps: (value) => {
            toolSteps = value;
            host.updateStreamSteps(tabId, value);
          },
        },
        controller.signal,
      );
      host.finishStream(tabId);
      const answer = result.content;
      assistantMessage.content = answer;
      assistantMessage.thinking = result.thinking?.trim() || undefined;
      assistantMessage.terminal = messageTerminalFor(result.finishReason, answer);
      assistantMessage.streamState = undefined;
      assistantMessage.sources = webSources.length > 0 ? webSources : undefined;
      assistantMessage.toolSteps = toolSteps.length > 0 ? toolSteps : undefined;
      assistantMessage.createdAt = Date.now();
      assistantMessage.usage = tokenUsage;
      if (tokenUsage) {
        host.recordUsage(provider, tokenUsage);
      }
      conversation.updatedAt = Date.now();
      try {
        await putConversation(conversation);
      } catch (error) {
        // 落盘失败：不刷新界面，避免看起来「已保存」。
        host.setStreamingTabId(null);
        host.setAbortController(null);
        updateStreamingUi(tabId, false);
        host.showSaveFailure(error);
        return;
      }
      host.setStreamingTabId(null);
      host.setAbortController(null);
      tab.pendingImages = [];
      tab.pendingFiles = [];
      if (section) renderAttachmentStrip(tab, section);
      host.clearApiError(tabId);
      await host.reloadConversations(false);
      host.refreshConversationPanel(tab);
      host.refreshDashboard();
      updateStreamingUi(tabId, false);
      host.renderSidebar();
      host.renderTabs();
      host.scrollToBottom(tabId);
      window.setTimeout(() => resumeQueue(tabId), 0);
      if (host.autoSummaryEnabled()) void summarize(tabId, { silent: true });
      if (host.autoReadAssistant) host.autoReadAssistant(tabId, assistantIndex);
    } catch (error) {
      host.setStreamingTabId(null);
      host.setAbortController(null);
      host.finishStream(tabId);
      // 用户点「停止生成」不是失败：已生成的内容必须保留并落库。
      if (isAbortError(error)) {
        const partial = (latest || assistantMessage?.content || "").trim();
        if (assistantMessage && partial) {
          assistantMessage.content = partial;
          assistantMessage.streamState = undefined;
          assistantMessage.createdAt = Date.now();
          assistantMessage.sources = webSources.length > 0 ? webSources : undefined;
          assistantMessage.toolSteps = toolSteps.length > 0 ? toolSteps : undefined;
          if (tokenUsage) {
            assistantMessage.usage = tokenUsage;
            host.recordUsage(provider, tokenUsage);
          }
          host.markStopped(assistantMessage.id);
        } else if (assistantMessage) {
          conversation.messages = conversation.messages.filter((item) => item.id !== assistantMessage?.id);
        }
        conversation.updatedAt = Date.now();
        let persisted = true;
        try {
          await putConversation(conversation);
        } catch (error) {
          persisted = false;
          host.showSaveFailure(error);
        }
        if (persisted) await host.reloadConversations(false);
        host.clearApiError(tabId);
        host.refreshConversationPanel(tab);
        updateStreamingUi(tabId, false);
        host.renderSidebar();
        host.renderTabs();
        host.refreshDashboard();
        host.scrollToBottom(tabId);
        if (persisted) host.showToast(partial ? "已停止生成，已保留上面的内容" : "已停止生成", "info");
        if (persisted) window.setTimeout(() => resumeQueue(tabId), 0);
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      if (assistantMessage) assistantMessage.streamState = undefined;
      // 带图消息失败：整条回滚用户消息、助手占位与已写附件，图片留在待重试区。
      // 重试时只会有重新插入的一条用户消息，不会出现两条带同一张图的旧消息。
      if (pendingImages.length > 0) {
        conversation.messages = prior;
        conversation.updatedAt = previousUpdatedAt || Date.now();
        if (isNew) {
          conversation.title = previousTitle;
          const list = host.getConversations();
          const index = list.indexOf(conversation);
          if (index >= 0) list.splice(index, 1);
          tab.conversationId = undefined;
          tab.draft = true;
          tab.title = "新对话";
          if (startPersisted) {
            try {
              await deleteConversationDb(conversation.id);
            } catch {
              // 回滚失败不掩盖原始报错；启动扫描会把残留回答标成中断。
            }
          }
        } else {
          conversation.title = previousTitle;
        }
        tab.pendingImages = pendingImages;
        tab.pendingFiles = pendingFiles;
        if (input) {
          input.value = typed;
          autoGrow(input);
        }
        tab.inputDraft = typed;
        if (section) renderAttachmentStrip(tab, section);
        if (writtenAttachmentKeys.length) {
          try {
            await deleteAttachments(writtenAttachmentKeys);
          } catch {
            host.showToast("回滚附件失败，可在设置中清理本地数据", "error");
          }
        }
      } else if (assistantMessage && !assistantMessage.content.trim()) {
        conversation.messages = conversation.messages.filter((item) => item.id !== assistantMessage?.id);
      }
      conversation.updatedAt = Date.now();
      if (!isNew || startPersisted) {
        try {
          await putConversation(conversation);
        } catch (saveError) {
          host.showSaveFailure(saveError);
          host.refreshConversationPanel(tab);
          updateStreamingUi(tabId, false, `生成失败：${message}`);
          host.showApiError(tabId, error);
          return;
        }
      }
      await host.reloadConversations(false);
      host.refreshConversationPanel(tab);
      updateStreamingUi(tabId, false, `生成失败：${message}`);
      host.showApiError(tabId, error);
      if (pendingImages.length > 0) {
        host.showToast("发送失败，图片已保留，可直接重试", "info");
      }
    }
  }

  function stop(): void {
    host.abortController()?.abort();
  }

  function toggleThinking(tab: TabState): void {
    if (!host.supportsDeepThink()) {
      host.showToast("深度思考只在 DeepSeek 官方地址可用", "error");
      return;
    }
    tab.thinking = tab.thinking === false;
    host.refreshConversationPanel(tab);
    host.showToast(tab.thinking === false ? "已关闭深度思考" : "已开启深度思考");
  }

  function toggleWeb(tab: TabState): void {
    if (!host.supportsWebSearch()) {
      host.showToast("联网搜索只在 DeepSeek 官方地址可用", "error");
      return;
    }
    tab.webSearch = tab.webSearch !== true;
    host.refreshConversationPanel(tab);
    host.showToast(tab.webSearch ? "本次对话已开启联网搜索" : "已关闭联网搜索");
  }

  return {
    renderMarkup,
    syncPanel,
    updateStreamingUi,
    bindPanelEvents,
    send,
    sendOrQueue,
    continueMessage,
    summarize,
    stop,
    toggleThinking,
    toggleWeb,
    cancelOcr,
    retryOcr,
    cancelVoice,
    retryAsr,
    organizeTranscript,
    autoGrow,
  };
}
