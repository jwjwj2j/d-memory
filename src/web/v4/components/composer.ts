/**
 * 底部输入框（Composer）模块。
 *
 * 负责：输入框 HTML 渲染、高度自适应、发送/停止生成、记忆开关、提示词模板。
 * 所有应用状态都通过 host 访问，模块内不保存任何全局变量，便于后续独立测试。
 */
import { escapeHtml } from "../../html";
import { hardenCodeBlocks } from "../../markdown";
import { completeOnce, streamCompletion, type ChatMessage } from "../api";
import { listPromptTemplates, putConversation } from "../data";
import { buildMemorySystemPrompt, retrieveMemory } from "../memory";
import type {
  ApiConfig,
  MemoryReference,
  PromptTemplate,
  ProviderConfig,
  TabState,
  TokenUsage,
  UniversalConversation,
  UniversalMessage,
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
  messageHtml(message: UniversalMessage, index: number): string;
  beginStream(tabId: string, index: number, model?: string): void;
  appendStreamChunk(tabId: string, chunk: string): void;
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
  getTemplates(): PromptTemplate[];
  setTemplates(templates: PromptTemplate[]): void;
}

export interface ComposerApi {
  /** 生成一段对话面板里的输入框 HTML。 */
  renderMarkup(tabId: string): string;
  /** 同步输入框相关的 UI：模型切换器、记忆开关、草稿、高度、禁用态。 */
  syncPanel(tab: TabState, section: HTMLElement): void;
  /** 发送中/结束时的按钮与状态文字切换。 */
  updateStreamingUi(tabId: string, streaming: boolean, status?: string): void;
  /** 绑定输入框的输入与回车发送（在 panelsEl 上做一次委托）。 */
  bindPanelEvents(root: HTMLElement): void;
  send(tabId: string): Promise<void>;
  stop(): void;
  toggleMemory(tab: TabState): void;
  openTemplates(): Promise<void>;
  closeTemplates(): void;
  applyTemplate(templateId: string): void;
  autoGrow(input: HTMLTextAreaElement): void;
}

export function createComposer(host: ComposerHost): ComposerApi {
  const templateModal = document.getElementById("template-modal");
  const templateList = document.getElementById("template-list");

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
        <textarea class="composer-input" data-composer rows="1" placeholder="继续这段记忆，或直接问一个问题…"></textarea>
        <div class="composer-inline-hints">
          <span class="context-status" data-context-status hidden></span>
          <span class="inherit-warning" data-inherit-warning hidden>完整分支会发送全部历史，Token 成本可能显著增加</span>
        </div>
        <div class="composer-toolbar">
          <div class="composer-toolbar-left">
            <select class="provider-select" data-provider-select aria-label="切换模型提供商">${host.providerOptionsHtml()}</select>
            <button type="button" class="memory-toggle is-on" data-action="toggle-memory" role="switch" aria-checked="true" title="挂载历史记忆">
              <span class="memory-switch" aria-hidden="true"><span class="memory-thumb"></span></span>
              <span class="memory-label">记忆</span>
            </button>
            <button type="button" class="template-button" data-action="open-templates" title="调用提示词模板" aria-label="调用提示词模板">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/></svg>
            </button>
          </div>
          <div class="composer-toolbar-right">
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

    const memoryToggle = section.querySelector<HTMLButtonElement>('[data-action="toggle-memory"]');
    if (memoryToggle) {
      const mounted = tab.memoryMounted !== false;
      memoryToggle.classList.toggle("is-on", mounted);
      memoryToggle.setAttribute("aria-checked", String(mounted));
      memoryToggle.setAttribute("aria-pressed", String(mounted));
      memoryToggle.title = mounted ? "历史记忆已开启，点击关闭" : "历史记忆已关闭，点击开启";
      const label = memoryToggle.querySelector<HTMLElement>(".memory-label");
      if (label) label.textContent = "记忆";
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

  function bindPanelEvents(root: HTMLElement): void {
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
      host.getActiveTab().inputDraft = (target as HTMLTextAreaElement).value;
    });
  }

  /* ---------------- 提示词模板 ---------------- */

  function templateItemHtml(template: PromptTemplate): string {
    return `<button type="button" class="template-item" data-template-id="${escapeHtml(template.id)}">
      <span class="template-item-title">${escapeHtml(template.title)}</span>
      <span class="template-item-preview">${escapeHtml(template.content.slice(0, 140))}</span>
      <span class="template-item-meta">${host.formatDate(template.createdAt)} · 点击填入输入框</span>
    </button>`;
  }

  function renderTemplateList(): void {
    if (!templateList) return;
    const templates = host.getTemplates();
    templateList.innerHTML = templates.length
      ? templates.map(templateItemHtml).join("")
      : `<div class="template-empty"><span>还没有模板</span><span>在任意 AI 回答上悬停，点击「提取为模板」</span></div>`;
  }

  async function openTemplates(): Promise<void> {
    host.setTemplates(await listPromptTemplates());
    renderTemplateList();
    templateModal?.classList.remove("hidden");
  }

  function closeTemplates(): void {
    templateModal?.classList.add("hidden");
  }

  function applyTemplate(templateId: string): void {
    const template = host.getTemplates().find((item) => item.id === templateId);
    const active = host.getActiveTab();
    if (!template || active.kind !== "conversation") {
      if (template) host.showToast("请先打开一个对话，再调用模板");
      return;
    }
    const section = host.getPanel(active.id);
    const input = section?.querySelector<HTMLTextAreaElement>("[data-composer]");
    if (!input) return;
    input.value = template.content;
    active.inputDraft = template.content;
    autoGrow(input);
    input.focus();
    closeTemplates();
    host.showToast("模板已填入输入框，请替换 {{变量}}");
  }

  document.getElementById("template-close")?.addEventListener("click", closeTemplates);
  templateModal?.addEventListener("click", (event) => {
    if (event.target === templateModal) closeTemplates();
    const item = (event.target as HTMLElement).closest<HTMLElement>("[data-template-id]");
    if (item?.dataset.templateId) applyTemplate(item.dataset.templateId);
  });

  /* ---------------- 发送 / 停止 ---------------- */

  function toApiMessages(conversation: UniversalConversation): ChatMessage[] {
    const history = conversation.messages.filter((message) => message.role !== "system");
    const scoped = conversation.inheritMode === "all" ? history : history.slice(-10);
    return scoped.map((message) => ({
      role: message.role === "assistant" ? "assistant" : "user",
      content: message.content,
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
    if (!text) return;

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
    const chars = prior.reduce((sum, message) => sum + message.content.length, 0);
    const useSummary = chars > 8000 && host.summaryMode.has(tabId);
    const memoryRefs: MemoryReference[] =
      tab.memoryMounted !== false ? retrieveMemory(text, host.getConversations(), conversation.id, 6) : [];
    const now = Date.now();
    const userMessage: UniversalMessage = {
      id: host.uid("msg"),
      role: "user",
      content: text,
      createdAt: now,
      source: "api",
      model: provider.model,
    };
    conversation.messages.push(userMessage);
    conversation.updatedAt = now;
    if (isNew) conversation.title = text.slice(0, 34) || "新对话";

    host.clearApiError(tabId);
    if (input) {
      input.value = "";
      autoGrow(input);
    }
    tab.inputDraft = "";
    if (section) {
      const messagesEl = section.querySelector<HTMLElement>("[data-messages]");
      if (messagesEl) {
        const empty = messagesEl.querySelector(".conversation-empty");
        if (empty) messagesEl.innerHTML = "";
        messagesEl.insertAdjacentHTML("beforeend", host.messageHtml(userMessage, conversation.messages.length - 1));
        hardenCodeBlocks(messagesEl);
      }
    }
    host.renderTabs();
    host.refreshConversationPanel(tab);
    host.scrollToBottom(tabId);

    let contextMessages: ChatMessage[] = toApiMessages(conversation).slice(0, -1);
    let assistantMessage: UniversalMessage | null = null;
    let latest = "";
    let tokenUsage: TokenUsage | undefined;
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
          { role: "user", content: text },
        ];
      } else {
        contextMessages = [...contextMessages, { role: "user", content: text }];
      }
      if (memoryRefs.length > 0) {
        contextMessages = [{ role: "system", content: buildMemorySystemPrompt(memoryRefs) }, ...contextMessages];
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
      host.beginStream(tabId, assistantIndex, provider.model);

      updateStreamingUi(tabId, true, "正在生成…");
      host.renderTabs();

      const answer = await streamCompletion(
        apiConfig,
        contextMessages,
        {
          onUsage: (value) => {
            tokenUsage = value;
          },
          onDelta: (textNow) => {
            latest = textNow;
            host.appendStreamChunk(tabId, textNow);
          },
        },
        controller.signal,
      );
      host.finishStream(tabId);
      assistantMessage.content = answer || latest || "（模型没有返回内容）";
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
      host.summaryMode.delete(tabId);
      host.clearApiError(tabId);
      await host.reloadConversations(false);
      host.refreshConversationPanel(tab);
      host.refreshDashboard();
      updateStreamingUi(tabId, false);
      host.renderSidebar();
      host.renderTabs();
      host.scrollToBottom(tabId);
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
      if (assistantMessage && !assistantMessage.content.trim()) {
        conversation.messages = conversation.messages.filter((item) => item.id !== assistantMessage?.id);
      }
      conversation.updatedAt = Date.now();
      try {
        await putConversation(conversation);
      } catch (saveError) {
        host.showSaveFailure(saveError);
        host.refreshConversationPanel(tab);
        updateStreamingUi(tabId, false, `生成失败：${message}`);
        host.showApiError(tabId, error);
        return;
      }
      await host.reloadConversations(false);
      host.refreshConversationPanel(tab);
      updateStreamingUi(tabId, false, `生成失败：${message}`);
      host.showApiError(tabId, error);
    }
  }

  function stop(): void {
    host.abortController()?.abort();
  }

  function toggleMemory(tab: TabState): void {
    tab.memoryMounted = tab.memoryMounted === false;
    host.refreshConversationPanel(tab);
    host.showToast(tab.memoryMounted === false ? "已关闭历史记忆挂载" : "已开启历史记忆挂载");
  }

  return {
    renderMarkup,
    syncPanel,
    updateStreamingUi,
    bindPanelEvents,
    send,
    stop,
    toggleMemory,
    openTemplates,
    closeTemplates,
    applyTemplate,
    autoGrow,
  };
}
