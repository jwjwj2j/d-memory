import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  isDeepSeekEndpoint,
  modelSupportsThinking,
  modelSupportsVision,
  type ChatMessage,
} from "../../api";
import { pendingFileMeta } from "../../attached-files";
import { buildBudgetView } from "../../context-budget";
import { classifyFile } from "../../file-extract";
import { imageGateReason, imageGateText } from "../../image-gating";
import {
  buildMemoryEntriesAfter,
  buildMemoryEntriesBefore,
  selectMemoryEntries,
} from "../../memory-entries";
import { composeRequestMessages } from "../../request-context";
import {
  filterSlashCommands,
  parseSlashCommand,
  slashHelpText,
  type SlashCommandInfo,
} from "../../slash-commands";
import { buildSummaryInsertion } from "../../summary";
import {
  resolveModelParameters,
  type PromptTemplate,
  type TabState,
} from "../../types";
import { Icon } from "../components/Icon";
import { Popover } from "../components/Popover";
import { useAppStore } from "../store/useAppStore";
import { VoiceOverlay } from "./VoiceOverlay";
import { providerDisplayLabel } from "./view-helpers";
import "../../styles/composer-polish.css";

const FILE_ACCEPT =
  ".txt,.text,.md,.markdown,.mdx,.csv,.tsv,.json,.jsonl,.xml,.yaml,.yml,.toml,.ini,.cfg,.conf,.log,.srt,.vtt,.tex,.sql,.sh,.ps1,.py,.js,.ts,.tsx,.jsx,.java,.kt,.go,.rs,.c,.h,.cpp,.hpp,.cs,.php,.rb,.swift,.lua,.dart,.vue,.html,.htm,.svg,.rtf,.eml,.ics,.vcf,.docx,.xlsx,.pptx,.odt,.ods,.odp,.pdf,.epub";

const MAX_QUICK_TEMPLATES = 4;

export interface DropRouteResult<T extends { name: string; type?: string }> {
  images: T[];
  files: T[];
  ocrFiles: T[];
  unsupported: Array<{ file: T; reason: string }>;
}

/** 按类型与当前能力把拖入文件分流到图片、文档、OCR 或不支持列表。 */
export function routeDroppedFiles<T extends { name: string; type?: string }>(
  files: readonly T[],
  options: { imageGateOk: boolean; ocrSupported: boolean },
): DropRouteResult<T> {
  const images: T[] = [];
  const docFiles: T[] = [];
  const ocrFiles: T[] = [];
  const unsupported: Array<{ file: T; reason: string }> = [];

  for (const file of files) {
    const kind = classifyFile(file);
    if (kind === "image") {
      if (options.imageGateOk) {
        images.push(file);
      } else if (options.ocrSupported) {
        ocrFiles.push(file);
      } else {
        unsupported.push({ file, reason: "当前模型不支持图片附件，且未开启文档 OCR" });
      }
      continue;
    }
    if (kind === "pdf") {
      if (options.ocrSupported) ocrFiles.push(file);
      else docFiles.push(file);
      continue;
    }
    if (
      kind === "text" ||
      kind === "html" ||
      kind === "rtf" ||
      kind === "ooxml" ||
      kind === "odf" ||
      kind === "epub"
    ) {
      docFiles.push(file);
      continue;
    }
    if (kind === "legacy") {
      unsupported.push({ file, reason: "暂不支持 Office 97-2003 / WPS 老格式，请另存为新格式" });
      continue;
    }
    unsupported.push({ file, reason: "不支持的文件格式" });
  }

  return { images, files: docFiles, ocrFiles, unsupported };
}

/** 按标题或正文筛选提示词模板，支持可选条数上限。 */
export function filterTemplates(
  templates: readonly PromptTemplate[],
  query: string,
  limit?: number,
): PromptTemplate[] {
  const needle = query.trim().toLowerCase();
  const matched = needle
    ? templates.filter(
        (tpl) =>
          tpl.title.toLowerCase().includes(needle) ||
          tpl.content.toLowerCase().includes(needle),
      )
    : [...templates];
  return typeof limit === "number" && limit >= 0 ? matched.slice(0, limit) : matched;
}

/** 解析 /tpl 或 /tpl <关键词> 快捷输入。 */
export function parseTplSlashQuery(input: string): string | null {
  const trimmed = input.trimStart();
  if (!trimmed.startsWith("/tpl") || trimmed.includes("\n")) return null;
  if (trimmed === "/tpl") return "";
  if (trimmed.startsWith("/tpl ")) return trimmed.slice(5).trim();
  return null;
}

export interface ComposerProps {
  tab: TabState;
  onSent?: () => void;
}

export function Composer({ tab, onSent }: ComposerProps) {
  const settings = useAppStore((s) => s.settings);
  const shell = useAppStore((s) => s.shell);
  const streamingTabId = useAppStore((s) => s.streamingTabId);
  const conversations = useAppStore((s) => s.conversations);
  const templates = useAppStore((s) => s.templates);

  const updateTab = useAppStore((s) => s.updateTab);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const stopStreaming = useAppStore((s) => s.stopStreaming);
  const setTabQuote = useAppStore((s) => s.setTabQuote);
  const addPendingImages = useAppStore((s) => s.addPendingImages);
  const removePendingImage = useAppStore((s) => s.removePendingImage);
  const addPendingFiles = useAppStore((s) => s.addPendingFiles);
  const removePendingFile = useAppStore((s) => s.removePendingFile);
  const runOcrOnFile = useAppStore((s) => s.runOcrOnFile);
  const transcribeVoiceBlob = useAppStore((s) => s.transcribeVoiceBlob);
  const organizeTranscript = useAppStore((s) => s.organizeTranscript);
  const savePromptTemplateFromText = useAppStore((s) => s.savePromptTemplateFromText);
  const removeQueuedMessage = useAppStore((s) => s.removeQueuedMessage);
  const promoteQueuedMessage = useAppStore((s) => s.promoteQueuedMessage);
  const setActiveProvider = useAppStore((s) => s.setActiveProvider);
  const summarizeConversationNow = useAppStore((s) => s.summarizeConversationNow);
  const exportSingleConversation = useAppStore((s) => s.exportSingleConversation);
  const createDraftTab = useAppStore((s) => s.createDraftTab);
  const openSearchTab = useAppStore((s) => s.openSearchTab);
  const showToast = useAppStore((s) => s.showToast);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const providerSelectRef = useRef<HTMLSelectElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const ocrInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);
  const failedVoiceBlobRef = useRef<Blob | null>(null);

  const [attachOpen, setAttachOpen] = useState(false);
  const [tplOpen, setTplOpen] = useState(false);
  const [tplQuery, setTplQuery] = useState("");
  const [slashIndex, setSlashIndex] = useState(0);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voiceTranscribing, setVoiceTranscribing] = useState(false);
  const [voiceRetryError, setVoiceRetryError] = useState<string | null>(null);
  const [organizing, setOrganizing] = useState(false);

  const draft = tab.inputDraft ?? "";
  const isStreaming = streamingTabId === tab.id;
  const isMobile = shell === "mobile";

  const enabledProviders = useMemo(
    () => settings.providers.filter((p) => p.enabled),
    [settings.providers],
  );
  const activeProvider = useMemo(
    () =>
      enabledProviders.find((p) => p.id === settings.activeProviderId) ??
      enabledProviders[0] ??
      null,
    [enabledProviders, settings.activeProviderId],
  );

  const conversation = useMemo(
    () =>
      tab.conversationId
        ? conversations.find((c) => c.id === tab.conversationId)
        : undefined,
    [conversations, tab.conversationId],
  );

  const isOfficialDeepSeek = Boolean(
    activeProvider && isDeepSeekEndpoint(activeProvider.baseUrl),
  );
  const supportsThinking = Boolean(
    isOfficialDeepSeek && activeProvider && modelSupportsThinking(activeProvider.model),
  );
  const thinkingOn = supportsThinking && tab.thinking !== false;
  const webOn =
    isOfficialDeepSeek && (tab.webSearch ?? settings.capabilities.webSearch);
  const memoryMounted = tab.memoryMounted !== false;
  const enabledMemoryCount = useMemo(
    () => settings.memoryEntries.filter((entry) => entry.enabled).length,
    [settings.memoryEntries],
  );

  const imgGate = imageGateReason({
    providerSupports: isOfficialDeepSeek,
    modelSupports: Boolean(activeProvider && modelSupportsVision(activeProvider.model)),
  });
  const ocrSupported = isOfficialDeepSeek && settings.capabilities.ocr;
  const asrSupported = isOfficialDeepSeek && settings.capabilities.asr;
  const asrDisabledTip = !isOfficialDeepSeek
    ? "仅 DeepSeek 官方地址支持语音转写"
    : "请在设置 → 能力开关中开启「语音转写」";

  const tplSlashQuery = useMemo(() => parseTplSlashQuery(draft), [draft]);
  const slashCandidates = useMemo(
    () => (tplSlashQuery !== null ? [] : filterSlashCommands(draft)),
    [draft, tplSlashQuery],
  );
  const tplSlashCandidates = useMemo(
    () => (tplSlashQuery !== null ? filterTemplates(templates, tplSlashQuery, 6) : []),
    [templates, tplSlashQuery],
  );
  const quickTemplates = useMemo(
    () => filterTemplates(templates, "", MAX_QUICK_TEMPLATES),
    [templates],
  );
  const filteredPopoverTemplates = useMemo(
    () => filterTemplates(templates, tplQuery),
    [templates, tplQuery],
  );

  const safeSlashIndex =
    slashCandidates.length > 0 ? Math.min(slashIndex, slashCandidates.length - 1) : 0;

  useEffect(() => {
    setSlashIndex(0);
  }, [slashCandidates.length]);

  // Reset drag overlay if draft tab changes
  useEffect(() => {
    dragCounterRef.current = 0;
    setIsDraggingOver(false);
  }, [tab.id]);

  // Auto-grow textarea height whenever draft changes
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    if (isMobile) {
      const max = Math.round(window.innerHeight * 0.22);
      el.style.height = `${Math.min(Math.max(el.scrollHeight, 44), max)}px`;
    } else {
      const max = Math.round(window.innerHeight * 0.38);
      el.style.height = `${Math.min(Math.max(el.scrollHeight, 76), max)}px`;
    }
  }, [draft, isMobile]);

  // Context token budget meter
  const budgetView = useMemo(() => {
    if (!activeProvider) return null;
    const effective = resolveModelParameters(activeProvider, conversation?.params);
    const limit = effective.contextTokens ?? 0;
    if (limit <= 0) return null;
    const trimmed = draft.trim();
    const history: ChatMessage[] = (conversation?.messages ?? [])
      .filter((m) => (m.role === "user" || m.role === "assistant") && m.content.trim().length > 0)
      .map((m) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      }));
    if (!trimmed && history.length === 0) return null;
    const entrySelection = memoryMounted
      ? selectMemoryEntries(settings.memoryEntries, trimmed)
      : { before: [], after: [], usedCodePoints: 0 };
    const composed = composeRequestMessages({
      history,
      userContent: trimmed,
      memoryPrompt: buildMemoryEntriesBefore(entrySelection.before),
      memoryAfterPrompt: buildMemoryEntriesAfter(entrySelection.after),
      systemPrompt: conversation?.systemPrompt,
      summaryPrompt: conversation
        ? buildSummaryInsertion(conversation.messages, conversation.summaries)
        : "",
      contextTokens: limit,
    });
    return buildBudgetView(composed.messages, limit);
  }, [activeProvider, conversation, draft, memoryMounted, settings.memoryEntries]);

  const applyTemplate = (tpl: PromptTemplate, replaceAll = false) => {
    const nextDraft =
      replaceAll || !draft.trim() ? tpl.content : `${draft.trimEnd()}\n\n${tpl.content}`;
    updateTab(tab.id, { inputDraft: nextDraft });
    setTplOpen(false);
    setTplQuery("");
    textareaRef.current?.focus();
  };

  const handleSaveCurrentAsTemplate = async () => {
    const clean = draft.trim();
    if (!clean) {
      showToast("先在输入框写点内容再保存为模板", "info");
      return;
    }
    const autoTitle = clean.replace(/\s+/g, " ").slice(0, 20);
    await savePromptTemplateFromText(autoTitle, clean);
    setTplOpen(false);
  };

  const applySlashCandidate = (cmd: SlashCommandInfo) => {
    const needsArgs = Boolean(cmd.argsHint && !cmd.argsHint.startsWith("["));
    const nextValue = needsArgs ? `/${cmd.name} ` : `/${cmd.name}`;
    updateTab(tab.id, { inputDraft: nextValue });
    textareaRef.current?.focus();
  };

  const executeSlashIfPresent = (value: string): boolean => {
    if (parseTplSlashQuery(value) !== null) {
      updateTab(tab.id, { inputDraft: "" });
      setTplQuery(parseTplSlashQuery(value) ?? "");
      setTplOpen(true);
      return true;
    }
    const parsed = parseSlashCommand(value);
    if (parsed.kind === "none") return false;
    updateTab(tab.id, { inputDraft: "" });
    if (parsed.kind === "unknown") {
      showToast(`未知命令 /${parsed.name}。可用命令：\n${slashHelpText()}\n/tpl [关键词] — 打开提示词模板`, "info");
      return true;
    }
    switch (parsed.command.name) {
      case "compact":
        if (tab.conversationId) {
          void summarizeConversationNow(tab.conversationId);
        } else {
          showToast("当前还没有对话内容可摘要", "info");
        }
        return true;
      case "export": {
        if (!tab.conversationId) {
          showToast("当前没有可导出的对话", "info");
          return true;
        }
        const arg = parsed.args.toLowerCase();
        const fmt = arg === "json" ? "json" : arg === "word" || arg === "docx" ? "word" : "markdown";
        void exportSingleConversation(tab.conversationId, fmt);
        return true;
      }
      case "model":
        if (enabledProviders.length <= 1) {
          showToast("当前仅启用了 1 个模型，可在设置中添加更多模型提供商", "info");
        } else {
          providerSelectRef.current?.focus();
        }
        return true;
      case "new":
        createDraftTab();
        return true;
      case "search":
        openSearchTab(parsed.args, Boolean(parsed.args));
        return true;
      default:
        return false;
    }
  };

  const handleSend = () => {
    const trimmed = draft.trim();
    const hasAttachments =
      (tab.pendingImages?.length ?? 0) > 0 || (tab.pendingFiles?.length ?? 0) > 0;
    if (!trimmed && !hasAttachments) return;
    if (trimmed && !hasAttachments && executeSlashIfPresent(trimmed)) return;
    onSent?.();
    void sendMessage(tab.id);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashCandidates.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSlashIndex((prev) => (prev + 1) % slashCandidates.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSlashIndex((prev) => (prev - 1 + slashCandidates.length) % slashCandidates.length);
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        applySlashCandidate(slashCandidates[safeSlashIndex]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        updateTab(tab.id, { inputDraft: "" });
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
        const chosen = slashCandidates[safeSlashIndex];
        const parsed = parseSlashCommand(draft);
        if (parsed.kind !== "command" && chosen) {
          e.preventDefault();
          applySlashCandidate(chosen);
          return;
        }
      }
    }

    if (tplSlashQuery !== null && e.key === "Escape") {
      e.preventDefault();
      updateTab(tab.id, { inputDraft: "" });
      return;
    }

    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imageFiles = items
      .filter((item) => item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((f): f is File => Boolean(f));
    if (imageFiles.length > 0) {
      e.preventDefault();
      void addPendingImages(tab.id, imageFiles);
    }
  };

  // Drag & Drop handlers on Composer
  const hasFilePayload = (e: React.DragEvent) =>
    Array.from(e.dataTransfer?.types ?? []).includes("Files");

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasFilePayload(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    setIsDraggingOver(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasFilePayload(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    if (!isDraggingOver) setIsDraggingOver(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasFilePayload(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasFilePayload(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDraggingOver(false);

    const dropped = Array.from(e.dataTransfer?.files ?? []);
    if (dropped.length === 0) return;

    const routed = routeDroppedFiles(dropped, {
      imageGateOk: imgGate === "ok",
      ocrSupported,
    });

    if (routed.images.length > 0) {
      void addPendingImages(tab.id, routed.images);
    }
    if (routed.files.length > 0) {
      void addPendingFiles(tab.id, routed.files);
    }
    for (const ocrFile of routed.ocrFiles) {
      void runOcrOnFile(tab.id, ocrFile);
    }
    if (routed.unsupported.length > 0) {
      const first = routed.unsupported[0];
      const suffix =
        routed.unsupported.length > 1 ? `（共 ${routed.unsupported.length} 个文件被跳过）` : "";
      showToast(`无法添加 ${first.file.name}：${first.reason}${suffix}`, "info");
    }
  };

  // Voice / ASR recording flow
  const runTranscription = async (wav: Blob) => {
    setVoiceTranscribing(true);
    setVoiceRetryError(null);
    const res = await transcribeVoiceBlob(tab.id, wav);
    setVoiceTranscribing(false);
    setVoiceOpen(false);
    if (res.ok) {
      failedVoiceBlobRef.current = null;
      textareaRef.current?.focus();
    } else {
      failedVoiceBlobRef.current = wav;
      setVoiceRetryError(res.error ?? "转写失败，录音已保留，可直接重试");
    }
  };

  const handleRetryTranscription = () => {
    const wav = failedVoiceBlobRef.current;
    if (!wav || voiceTranscribing) return;
    setVoiceOpen(true);
    void runTranscription(wav);
  };

  const handleDismissVoiceRetry = () => {
    failedVoiceBlobRef.current = null;
    setVoiceRetryError(null);
  };

  const handleOrganizeTranscript = async () => {
    const clean = draft.trim();
    if (!clean || organizing) return;
    setOrganizing(true);
    try {
      await organizeTranscript(tab.id, clean);
    } finally {
      setOrganizing(false);
    }
  };

  const pendingImages = tab.pendingImages ?? [];
  const pendingFiles = tab.pendingFiles ?? [];
  const queue = tab.queue ?? [];
  const showQuickTemplates =
    !draft.trim() &&
    !voiceOpen &&
    !isDraggingOver &&
    pendingImages.length === 0 &&
    pendingFiles.length === 0 &&
    quickTemplates.length > 0;
  const showOrganizeButton =
    Boolean(draft.trim()) && !draft.trimStart().startsWith("/") && !voiceOpen;

  return (
    <div
      className="composer-wrap"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDraggingOver ? (
        <div className="composer-drop-overlay" role="status" aria-live="polite">
          <span className="composer-drop-icon" aria-hidden="true">
            <Icon name="paperclip" size={20} />
          </span>
          <span className="composer-drop-title">松开添加图片或文档</span>
          <span className="composer-drop-hint">
            {ocrSupported
              ? "图片直传多模态 · PDF / 扫描件自动走 OCR · 文档本地解析"
              : "支持常见图片、Markdown、代码、Office 文档与 PDF"}
          </span>
        </div>
      ) : null}

      {queue.length > 0 ? (
        <div className="composer-queue" aria-label="排队消息">
          {queue.map((item, idx) => {
            const preview = item.text.length > 60 ? `${item.text.slice(0, 60)}…` : item.text;
            return (
              <div key={item.id} className="composer-queue-item">
                <span className="composer-queue-index">{idx + 1}</span>
                <span className="composer-queue-text" title={item.text}>
                  {preview}
                </span>
                <button
                  type="button"
                  className="composer-queue-action"
                  onClick={() => promoteQueuedMessage(tab.id, item.id)}
                >
                  置顶
                </button>
                <button
                  type="button"
                  className="composer-queue-action"
                  onClick={() => removeQueuedMessage(tab.id, item.id)}
                >
                  撤回
                </button>
              </div>
            );
          })}
        </div>
      ) : null}

      {voiceRetryError && !voiceOpen ? (
        <div className="composer-voice-retry" role="alert">
          <Icon name="mic" size={14} />
          <span className="composer-voice-retry-text" title={voiceRetryError}>
            {voiceRetryError}
          </span>
          <button
            type="button"
            className="composer-voice-retry-btn"
            disabled={voiceTranscribing}
            onClick={handleRetryTranscription}
          >
            <Icon name="refresh-cw" size={12} />
            <span>重试转写</span>
          </button>
          <button
            type="button"
            className="composer-voice-dismiss"
            aria-label="丢弃失败录音"
            title="丢弃失败录音"
            onClick={handleDismissVoiceRetry}
          >
            <Icon name="x" size={13} />
          </button>
        </div>
      ) : null}

      {showQuickTemplates ? (
        <div className="composer-tpl-chips" aria-label="常用提示词模板">
          {quickTemplates.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              className="composer-tpl-chip"
              title={tpl.content}
              onClick={() => applyTemplate(tpl, true)}
            >
              <Icon name="sparkles" size={12} />
              <span className="composer-tpl-chip-label">{tpl.title}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="composer-shell">
        {slashCandidates.length > 0 && !voiceOpen ? (
          <div className="slash-popover" role="listbox" aria-label="斜杠命令补全">
            {slashCandidates.map((cmd, idx) => {
              const selected = idx === safeSlashIndex;
              const hint = cmd.argsHint ? ` ${cmd.argsHint}` : "";
              return (
                <button
                  key={cmd.name}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`slash-popover-item${selected ? " is-selected" : ""}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySlashCandidate(cmd);
                  }}
                >
                  <span className="slash-popover-cmd">
                    /{cmd.name}
                    {hint}
                  </span>
                  <span className="slash-popover-desc">{cmd.description}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {tplSlashQuery !== null && !voiceOpen ? (
          <div className="slash-popover" role="listbox" aria-label="提示词模板补全">
            {tplSlashCandidates.length > 0 ? (
              tplSlashCandidates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  role="option"
                  aria-selected={false}
                  className="slash-popover-item"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyTemplate(tpl, true);
                  }}
                >
                  <span className="slash-popover-cmd">{tpl.title}</span>
                  <span className="slash-popover-desc">
                    {tpl.content.replace(/\s+/g, " ").slice(0, 40)}
                  </span>
                </button>
              ))
            ) : (
              <div className="composer-tpl-empty">
                {templates.length === 0 ? "尚未保存提示词模板" : "没有匹配的模板"}
              </div>
            )}
          </div>
        ) : null}

        {voiceOpen ? (
          <VoiceOverlay
            open={voiceOpen}
            isTranscribing={voiceTranscribing}
            onCancel={() => {
              setVoiceOpen(false);
              textareaRef.current?.focus();
            }}
            onRecorded={(wav) => {
              void runTranscription(wav);
            }}
            onError={(message) => {
              setVoiceOpen(false);
              showToast(message, "error");
            }}
          />
        ) : (
          <div className="composer">
            {tab.quote ? (
              <div className="composer-quote">
                <div className="composer-quote-head">
                  <span>引用{tab.quote.title ? ` · 《${tab.quote.title}》` : ""}</span>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setTabQuote(tab.id, undefined)}
                  >
                    移除
                  </button>
                </div>
                <div className="composer-quote-text">{tab.quote.text}</div>
              </div>
            ) : null}

            {pendingImages.length > 0 || pendingFiles.length > 0 ? (
              <div className="composer-attachments">
                {pendingImages.map((img) => (
                  <div key={img.key} className="composer-attachment">
                    <img src={img.dataUrl} alt={img.name} />
                    <button
                      type="button"
                      className="composer-attachment-remove"
                      title="移除这张图片"
                      aria-label="移除这张图片"
                      onClick={() => removePendingImage(tab.id, img.key)}
                    >
                      <Icon name="x" size={12} />
                    </button>
                  </div>
                ))}
                {pendingFiles.map((file) => (
                  <div key={file.key} className="composer-file" title={file.name}>
                    <span className="composer-file-icon" aria-hidden="true">
                      <Icon name="file-text" size={15} />
                    </span>
                    <span className="composer-file-body">
                      <span className="composer-file-name">{file.name}</span>
                      <span className="composer-file-meta">{pendingFileMeta(file)}</span>
                    </span>
                    <button
                      type="button"
                      className="composer-file-remove"
                      title="移除这个文件"
                      aria-label={`移除 ${file.name}`}
                      onClick={() => removePendingFile(tab.id, file.key)}
                    >
                      <Icon name="x" size={12} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            <textarea
              ref={textareaRef}
              className="composer-input"
              rows={1}
              value={draft}
              placeholder="继续这段记忆，拖入图片/文档，或输入 / 与 /tpl 快捷调用…"
              onChange={(e) => updateTab(tab.id, { inputDraft: e.target.value })}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
            />

            <div className="composer-toolbar">
              <div className="composer-toolbar-left">
                {enabledProviders.length > 1 ? (
                  <select
                    ref={providerSelectRef}
                    className="provider-select"
                    aria-label="切换模型提供商"
                    value={activeProvider?.id ?? ""}
                    onChange={(e) => void setActiveProvider(e.target.value)}
                  >
                    {enabledProviders.map((p) => (
                      <option key={p.id} value={p.id}>
                        {providerDisplayLabel(p)} · {p.model}
                      </option>
                    ))}
                  </select>
                ) : null}

                <button
                  type="button"
                  className={`think-toggle${thinkingOn ? " is-on" : ""}`}
                  role="switch"
                  aria-checked={thinkingOn}
                  disabled={!supportsThinking}
                  title={
                    supportsThinking
                      ? thinkingOn
                        ? "深度思考已开启，点击关闭"
                        : "深度思考已关闭，点击开启"
                      : "仅 DeepSeek 官方地址支持深度思考"
                  }
                  onClick={() => updateTab(tab.id, { thinking: !thinkingOn })}
                >
                  <Icon name="lightbulb" size={14} />
                  <span className="think-label">深度思考</span>
                </button>

                <button
                  type="button"
                  className={`web-toggle${webOn ? " is-on" : ""}`}
                  role="switch"
                  aria-checked={webOn}
                  disabled={!isOfficialDeepSeek}
                  title={
                    isOfficialDeepSeek
                      ? webOn
                        ? "联网已开启：本次提问会搜索网页并标注来源"
                        : "联网已关闭：模型只凭已有上下文作答"
                      : "仅 DeepSeek 官方地址支持联网搜索"
                  }
                  onClick={() => updateTab(tab.id, { webSearch: !webOn })}
                >
                  <Icon name="globe" size={14} />
                  <span className="web-label">联网</span>
                </button>

                <button
                  type="button"
                  className={`memory-toggle${memoryMounted ? " is-on" : ""}`}
                  role="switch"
                  aria-checked={memoryMounted}
                  title={
                    memoryMounted
                      ? `已挂载记忆：自动检索相关本地历史对话，并注入已启用的长期记忆条目（当前 ${enabledMemoryCount} 条）`
                      : "已暂停记忆挂载：本次提问不附带本地历史对话与长期记忆条目，点击开启"
                  }
                  onClick={() => updateTab(tab.id, { memoryMounted: !memoryMounted })}
                >
                  <Icon name="database" size={13} />
                  <span className="memory-label">记忆</span>
                </button>

                <Popover
                  open={attachOpen}
                  onOpenChange={setAttachOpen}
                  placement="top-start"
                  className="composer-popover-anchor"
                  contentClassName="composer-popover-menu"
                  ariaLabel="添加附件菜单"
                  trigger={
                    <button
                      type="button"
                      className="attach-toggle"
                      title="添加图片、文件或 OCR 识别"
                      aria-label="添加图片或文件"
                      aria-expanded={attachOpen}
                      onClick={() => {
                        setTplOpen(false);
                        setAttachOpen((v) => !v);
                      }}
                    >
                      <Icon name="plus" size={14} strokeWidth={1.9} />
                    </button>
                  }
                >
                  <button
                    type="button"
                    className="attach-menu-item"
                    role="menuitem"
                    disabled={imgGate !== "ok"}
                    title={imageGateText(imgGate)}
                    onClick={() => {
                      setAttachOpen(false);
                      imageInputRef.current?.click();
                    }}
                  >
                    <Icon name="image" size={14} />
                    <span>图片</span>
                  </button>
                  <button
                    type="button"
                    className="attach-menu-item"
                    role="menuitem"
                    onClick={() => {
                      setAttachOpen(false);
                      fileInputRef.current?.click();
                    }}
                  >
                    <Icon name="file-text" size={14} />
                    <span>文件</span>
                  </button>
                  <button
                    type="button"
                    className="attach-menu-item"
                    role="menuitem"
                    disabled={!ocrSupported}
                    title={
                      ocrSupported
                        ? "识别 PDF 或扫描图片中的文字"
                        : "需要 DeepSeek 官方地址并在设置中开启「文档 OCR」"
                    }
                    onClick={() => {
                      setAttachOpen(false);
                      ocrInputRef.current?.click();
                    }}
                  >
                    <Icon name="scan" size={14} />
                    <span>文档 OCR</span>
                  </button>
                </Popover>

                <Popover
                  open={tplOpen}
                  onOpenChange={setTplOpen}
                  placement="top-start"
                  className="composer-popover-anchor"
                  contentClassName="composer-popover-menu is-tpl"
                  ariaLabel="提示词模板菜单"
                  trigger={
                    <button
                      type="button"
                      className="template-toggle"
                      title="插入或保存提示词模板（也可输入 /tpl）"
                      aria-label="提示词模板"
                      aria-expanded={tplOpen}
                      onClick={() => {
                        setAttachOpen(false);
                        setTplOpen((v) => !v);
                      }}
                    >
                      <Icon name="list" size={14} />
                      <span className="tpl-label">模板</span>
                    </button>
                  }
                >
                  <div className="composer-tpl-search-wrap">
                    <Icon name="search" size={13} />
                    <input
                      type="text"
                      className="composer-tpl-search"
                      placeholder="筛选模板…"
                      value={tplQuery}
                      onChange={(e) => setTplQuery(e.target.value)}
                    />
                  </div>
                  <div className="composer-tpl-list">
                    {filteredPopoverTemplates.length > 0 ? (
                      filteredPopoverTemplates.map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          className="composer-tpl-option"
                          onClick={() => applyTemplate(tpl)}
                        >
                          <span className="composer-tpl-option-title">{tpl.title}</span>
                          <span className="composer-tpl-option-preview">
                            {tpl.content}
                          </span>
                        </button>
                      ))
                    ) : (
                      <div className="composer-tpl-empty">
                        {templates.length === 0 ? "暂无已保存模板" : "没有匹配项"}
                      </div>
                    )}
                  </div>
                  {draft.trim() && !draft.trimStart().startsWith("/") ? (
                    <button
                      type="button"
                      className="composer-tpl-save-btn"
                      onClick={() => void handleSaveCurrentAsTemplate()}
                    >
                      <Icon name="plus" size={13} />
                      <span>将当前草稿存为模板</span>
                    </button>
                  ) : null}
                </Popover>

                <button
                  type="button"
                  className="mic-toggle"
                  disabled={!asrSupported || voiceTranscribing}
                  title={
                    asrSupported
                      ? "语音输入：录音后自动转写填入输入框"
                      : asrDisabledTip
                  }
                  aria-label="语音输入"
                  onClick={() => {
                    setAttachOpen(false);
                    setTplOpen(false);
                    setVoiceRetryError(null);
                    setVoiceOpen(true);
                  }}
                >
                  <Icon name="mic" size={14} />
                  <span className="mic-label">语音</span>
                </button>

                {showOrganizeButton ? (
                  <button
                    type="button"
                    className="organize-toggle"
                    disabled={organizing}
                    title="将当前草稿 / 语音转写整理成结构化要点与待办"
                    onClick={() => void handleOrganizeTranscript()}
                  >
                    <Icon name="sparkles" size={13} />
                    <span className="organize-label">
                      {organizing ? "整理中…" : "整理成要点"}
                    </span>
                  </button>
                ) : null}

                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => {
                    if (e.target.files?.length) void addPendingImages(tab.id, e.target.files);
                    e.target.value = "";
                  }}
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={FILE_ACCEPT}
                  multiple
                  hidden
                  onChange={(e) => {
                    if (e.target.files?.length) void addPendingFiles(tab.id, e.target.files);
                    e.target.value = "";
                  }}
                />
                <input
                  ref={ocrInputRef}
                  type="file"
                  accept=".pdf,image/*"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void runOcrOnFile(tab.id, file);
                    e.target.value = "";
                  }}
                />
              </div>

              <div className="composer-toolbar-right">
                {budgetView ? (
                  <span
                    className={`composer-budget${
                      budgetView.level === "warn"
                        ? " is-warn"
                        : budgetView.level === "over"
                          ? " is-over"
                          : ""
                    }`}
                    title={
                      budgetView.level === "over"
                        ? `估算 ${budgetView.usedTokens} / ${budgetView.limitTokens} tokens，已超出预算；建议先 /compact`
                        : `估算 ${budgetView.usedTokens} / ${budgetView.limitTokens} tokens（${budgetView.percent}%）`
                    }
                  >
                    {budgetView.text}
                  </span>
                ) : null}

                <span className="composer-status">
                  {isStreaming
                    ? "正在生成 · Enter 可排队"
                    : "Enter 发送 · Shift+Enter 换行"}
                </span>

                <button
                  className="send-button"
                  type="button"
                  title={isStreaming ? "加入队列" : "发送"}
                  aria-label={isStreaming ? "加入队列" : "发送"}
                  disabled={
                    !draft.trim() && pendingImages.length === 0 && pendingFiles.length === 0
                  }
                  onClick={handleSend}
                >
                  <span className="send-key" aria-hidden="true">
                    <Icon name="arrow-up" size={16} strokeWidth={2} />
                  </span>
                </button>

                {isStreaming ? (
                  <button
                    className="stop-button"
                    type="button"
                    title="停止生成"
                    aria-label="停止生成"
                    onClick={stopStreaming}
                  >
                    <Icon name="square" size={12} filled />
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
