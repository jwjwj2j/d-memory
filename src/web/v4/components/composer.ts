/**
 * 底部输入框（Composer）模块。
 *
 * 负责：输入框 HTML 渲染、高度自适应、发送/停止生成、深度思考、联网开关与图片/文件附件。
 * 所有应用状态都通过 host 访问，模块内不保存任何全局变量，便于后续独立测试。
 */
import { escapeHtml } from "../../html";
import { compactMessagesToContext, completeOnce, normalizeMessageRoles, streamChat, type ChatContentPart, type ChatMessage } from "../api";
import { deleteAttachments, putAttachment } from "../db";
import { putConversation } from "../data";
import { MAX_IMAGE_BYTES, MAX_MESSAGE_IMAGES, imageGateText, type ImageGateReason } from "../image-gating";
import { buildMemorySystemPrompt, retrieveMemory } from "../memory";
import { asrErrorText, AsrError, transcribeAudio } from "../asr";
import { buildOcrContent } from "../ocr-layout";
import { normalizeRecording, VOICE_MAX_SECONDS, VOICE_MIN_SECONDS, VOICE_SILENCE_RMS, voicePermissionText } from "../voice";
import { ocrDocument, ocrErrorText, OcrError, type OcrErrorReason, inspectOcrFile, isOcrCandidate, ocrPreflightText } from "../ocr";
import type {
  ApiConfig,
  MemoryReference,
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
  providerLabel(provider: ProviderConfig): string;
  enabledProviderCount(): number;
  getTabs(): TabState[];
  getActiveTab(): TabState;
  getConversations(): UniversalConversation[];
  getConversation(tab: TabState): UniversalConversation | undefined;
  getPanel(tabId: string): HTMLElement | undefined;
  streamingTabId(): string | null;
  setStreamingTabId(value: string | null): void;
  abortController(): AbortController | null;
  setAbortController(value: AbortController | null): void;
  summaryMode: Set<string>;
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
  /** 当前图像入口状态：provider / model / vision 三因分开。 */
  imageGateReason(): ImageGateReason;
  /** OCR 入口状态；官方地址 + 设置开关。 */
  ocrGateReason(): "ok" | "provider" | "capability";
  /** 语音输入入口状态；官方地址 + 设置开关。 */
  asrGateReason(): "ok" | "provider" | "capability";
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
  let lastVoice: { blob: Blob; tabId: string } | null = null;
  let asrAbort: AbortController | null = null;
  const voiceTimers = new Map<string, number>();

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
      <div class="context-hint" data-context-hint hidden>
        <span>内容较长，是否先提炼摘要以节省 API 费？</span>
        <button type="button" class="text-button" data-action="summary">提炼摘要</button>
      </div>
      <div class="composer-shell">
        <div class="composer">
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
            <button type="button" class="voice-toggle" data-action="toggle-voice" title="按住说话，转成文字" aria-label="语音输入">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/></svg>
            </button>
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
            <input type="file" accept=".txt,.md,.markdown,.json,.csv,.log,.yaml,.yml,.pdf,.png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff" hidden data-file-input />
          </div>
          <div class="composer-toolbar-right">
            <button type="button" class="text-button voice-retry" data-action="retry-asr" hidden>重试转写</button>
            <button type="button" class="text-button voice-organize" data-action="organize-transcript" hidden>整理成要点</button>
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

  function renderAttachmentStrip(tab: TabState, section: HTMLElement): void {
    const strip = section.querySelector<HTMLElement>("[data-composer-attachments]");
    if (!strip) return;
    const images = tab.pendingImages ?? [];
    strip.hidden = images.length === 0;
    strip.innerHTML = images
      .map(
        (image, index) => `<div class="composer-attachment">
          <img src="${image.dataUrl}" alt="${escapeHtml(image.name)}" />
          <button type="button" class="composer-attachment-remove" data-action="remove-attachment" data-image-index="${index}" title="移除这张图片" aria-label="移除这张图片">×</button>
        </div>`,
      )
      .join("");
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
    // 语音入口：官方地址 + asr 开关；录音中显示红点态。
    const voiceEntry = section.querySelector<HTMLButtonElement>('[data-action="toggle-voice"]');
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
    renderAttachmentStrip(tab, section);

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

    if (!input) return;
    const streaming = host.streamingTabId() === tab.id;
    if (tab.inputDraft && input.value !== tab.inputDraft && !streaming) {
      input.value = tab.inputDraft;
    }
    autoGrow(input);
    input.disabled = streaming;
  }

  function updateStreamingUi(tabId: string, streaming: boolean, status = ""): void {
    const section = host.getPanel(tabId);
    if (!section) return;
    const sendButton = section.querySelector<HTMLButtonElement>('[data-action="send"]');
    const stopButton = section.querySelector<HTMLButtonElement>('[data-action="stop"]');
    const input = section.querySelector<HTMLTextAreaElement>("[data-composer]");
    const statusEl = section.querySelector<HTMLElement>("[data-stream-status]");
    if (sendButton) sendButton.hidden = streaming;
    if (stopButton) stopButton.hidden = !streaming;
    if (input) input.disabled = streaming;
    if (statusEl) statusEl.textContent = status || (streaming ? "正在生成…" : "Enter 发送 · Shift+Enter 换行");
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

  async function addTextFile(file: File, tab: TabState, section: HTMLElement): Promise<void> {
    if (file.size > 2 * 1024 * 1024) {
      host.showToast(`${file.name} 超过 2 MB，请先截取需要的部分`, "error");
      return;
    }
    let text = "";
    try {
      text = await file.text();
    } catch {
      host.showToast("文件读取失败，请换一个纯文本文件", "error");
      return;
    }
    if (!text.trim()) {
      host.showToast("文件内容为空", "error");
      return;
    }
    const input = section.querySelector<HTMLTextAreaElement>("[data-composer]");
    if (!input) return;
    const clipped = text.slice(0, 20_000);
    input.value = input.value.trim() ? `${input.value.trim()}\n\n${clipped}` : clipped;
    tab.inputDraft = input.value;
    autoGrow(input);
    input.focus();
    host.showToast(
      text.length > 20_000 ? `已导入 ${file.name} 前 20000 字` : `已导入 ${file.name}`,
    );
  }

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
    syncPanel(tab, section);
    setVoiceStatus(tab.id, "录音中 · 0 秒");
  }

  async function stopVoice(autoTruncated = false): Promise<void> {
    const session = voiceSession;
    if (!session) return;
    voiceSession = null;
    window.clearInterval(session.tickTimer);
    window.clearTimeout(session.maxTimer);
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
        host.showToast("录音太短，至少说 1 秒再试", "info");
        return;
      }
      if (normalized.rms < VOICE_SILENCE_RMS) {
        setVoiceStatus(session.tabId, "没有检测到声音，未上传");
        host.showToast("没有检测到声音，请检查麦克风后重试", "info");
        return;
      }
      lastVoice = { blob: normalized.wav, tabId: session.tabId };
      await runAsr(session.tabId, normalized.wav, autoTruncated);
    } catch (error) {
      setVoiceStatus(session.tabId, "音频处理失败");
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
      const panel = host.getPanel(tabId);
      if (panel) syncPanel(tab, panel);
      host.showToast("语音已转成文字，可修改后再发送", "success");
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return;
      const reason = error instanceof AsrError ? error.reason : "network";
      setVoiceStatus(tabId, "转写失败，可重试");
      const tab = host.getTabs().find((item) => item.id === tabId);
      if (tab) {
        const panel = host.getPanel(tabId);
        if (panel) syncPanel(tab, panel);
      }
      host.showToast(asrErrorText(reason), "error");
    }
  }

  function cancelVoice(reason: string): void {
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
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        void send(host.getActiveTab().id);
      }
      host.getActiveTab().inputDraft = (target as HTMLTextAreaElement).value;
    });

    root.addEventListener("input", (event) => {
      const target = event.target as HTMLElement;
      if (!target.matches("[data-composer]")) return;
      const tab = host.getActiveTab();
      tab.inputDraft = (target as HTMLTextAreaElement).value;
    });

    root.addEventListener("click", (event) => {
      const element = (event.target as HTMLElement).closest<HTMLElement>("[data-action]");
      const action = element?.dataset.action;
      if (!action) return;
      const tab = host.getActiveTab();
      const section = host.getPanel(tab.id);
      if (!section) return;
      const menu = section.querySelector<HTMLElement>("[data-attach-menu]");
      const toggle = section.querySelector<HTMLElement>('[data-action="toggle-attach"]');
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
        const file = target.files?.[0];
        target.value = "";
        if (!file) return;
        const isText = /\.(txt|md|markdown|json|csv|log|yaml|yml)$/i.test(file.name) || file.type.startsWith("text/");
        if (isText) void addTextFile(file, tab, section);
        else void addDocumentFile(file, tab, section);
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

  async function summarizeHistory(conversation: UniversalConversation, signal?: AbortSignal): Promise<string> {
    const text = conversation.messages
      .map((message) => `${message.role === "user" ? "用户" : "助手"}：${message.content}`)
      .join("\n\n")
      .slice(-30_000);
    return completeOnce(
      host.activeApiConfig(),
      [
        {
          role: "system",
          content:
            "你是对话记忆压缩器。请把下面的历史对话压缩成一段高信息密度摘要，保留用户目标、关键事实、已做决定、未完成事项和重要实体。不要编造。只输出摘要正文。",
        },
        { role: "user", content: text },
      ],
      signal,
    );
  }

  function isAbortError(error: unknown): boolean {
    if ((error as { name?: string } | null)?.name === "AbortError") return true;
    const text = error instanceof Error ? error.message : String(error);
    return /user aborted|signal is aborted|aborted a request/i.test(text);
  }

  async function send(tabId: string): Promise<void> {
    const tab = host.getTabs().find((item) => item.id === tabId);
    if (!tab || host.streamingTabId()) return;
    const provider = host.activeProvider();
    if (!provider?.apiKey.trim()) {
      host.showToast("请先在设置中添加并配置模型提供商", "error");
      host.openSettings();
      return;
    }
    const apiConfig = host.activeApiConfig();
    const section = host.getPanel(tabId);
    const input = section?.querySelector<HTMLTextAreaElement>("[data-composer]");
    const text = (input?.value ?? tab.inputDraft ?? "").trim();
    const pendingImages = [...(tab.pendingImages ?? [])];
    if (!text && pendingImages.length === 0) return;
    host.stopSpeech?.();
    const promptText = text || "请描述这张图片";

    let conversation = host.getConversation(tab);
    const isNew = !conversation;
    if (!conversation) {
      const now = Date.now();
      conversation = {
        id: host.uid("api"),
        title: text.slice(0, 34) || "新对话",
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

    const prior = [...conversation.messages];
    const priorUpdatedAt = conversation.updatedAt;
    const priorTitle = conversation.title;
    const chars = prior.reduce((sum, message) => sum + message.content.length, 0);
    const useSummary = chars > 8000 && host.summaryMode.has(tabId);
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
      content: text,
      createdAt: now,
      source: "api",
      model: provider.model,
      attachments: attachments.length ? attachments : undefined,
    };
    conversation.messages.push(userMessage);
    conversation.updatedAt = now;
    if (isNew) conversation.title = text.slice(0, 34) || (pendingImages.length ? "图片对话" : "新对话");

    host.clearApiError(tabId);
    if (input) {
      input.value = "";
      autoGrow(input);
    }
    tab.inputDraft = "";
    host.renderTabs();
    host.refreshConversationPanel(tab);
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
    let tokenUsage: TokenUsage | undefined;
    let webSources: WebSource[] = [];
    let toolSteps: ToolStep[] = [];
    // 联网只对官方地址生效；关着就与旧版本请求体完全一致。
    const webSearch = host.supportsWebSearch() && tab.webSearch === true;
    // 思考默认开启；用户显式关掉才下发 disabled。
    const thinking = host.supportsDeepThink() ? tab.thinking !== false : undefined;
    // 中断控制器必须在「提炼摘要」之前就绪，否则摘要阶段点停止是空操作。
    const controller = new AbortController();
    host.setAbortController(controller);
    host.setStreamingTabId(tabId);
    try {
      if (useSummary) {
        updateStreamingUi(tabId, true, "正在提炼历史摘要…");
        const summary = await summarizeHistory({ ...conversation, messages: prior }, controller.signal);
        contextMessages = [
          {
            role: "system",
            content: `以下是当前长对话的历史摘要，请基于它保持连续性，不要向用户复述摘要：\n\n${summary}`,
          },
          { role: "user", content: userContent },
        ];
      } else {
        contextMessages = [...contextMessages, { role: "user", content: userContent }];
      }
      if (memoryRefs.length > 0) {
        contextMessages = [{ role: "system", content: buildMemorySystemPrompt(memoryRefs) }, ...contextMessages];
      }
      // 上下文预算按 token 估算；0 表示不限制。压缩只影响本次请求，不改动本地会话。
      const compaction = compactMessagesToContext(contextMessages, apiConfig.contextTokens ?? 0);
      contextMessages = compaction.messages;
      if (compaction.digestApplied) {
        host.showToast(`已压缩 ${compaction.dropped} 条较早消息以适配上下文预算`, "info");
      }
      // 导入会话可能把回答拆成多条 assistant；请求前必须合并成交替序列。
      contextMessages = normalizeMessageRoles(contextMessages);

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
      assistantMessage.content = answer || latest || "（模型没有返回内容）";
      assistantMessage.thinking = result.thinking?.trim() || undefined;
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
      host.summaryMode.delete(tabId);
      host.clearApiError(tabId);
      await host.reloadConversations(false);
      host.refreshConversationPanel(tab);
      host.refreshDashboard();
      updateStreamingUi(tabId, false);
      host.renderSidebar();
      host.renderTabs();
      host.scrollToBottom(tabId);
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
        host.summaryMode.delete(tabId);
        host.clearApiError(tabId);
        host.refreshConversationPanel(tab);
        updateStreamingUi(tabId, false);
        host.renderSidebar();
        host.renderTabs();
        host.refreshDashboard();
        host.scrollToBottom(tabId);
        if (persisted) host.showToast(partial ? "已停止生成，已保留上面的内容" : "已停止生成", "info");
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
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
        } else {
          conversation.title = previousTitle;
        }
        tab.pendingImages = pendingImages;
        if (input) {
          input.value = text;
          autoGrow(input);
        }
        tab.inputDraft = text;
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
      if (!isNew) {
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
