import React, { useEffect, useMemo, useState } from "react";
import { isTauriRuntime, tauriInvoke } from "../../../tauri";
import { testConnection } from "../../api";
import { BRANCH_RECENT_LIMIT } from "../../fork";
import {
  MODEL_PARAMETER_HINTS,
  MODEL_PARAMETER_INTRO,
  describeParameterValue,
  hintFor,
  rangeLabel,
} from "../../model-param-hints";
import { pickConversations } from "../../sync-format";
import {
  DEFAULT_MODEL_PARAMETERS,
  PROVIDER_PRESETS,
  normalizeModelParameters,
  resolveModelParameters,
  type MemoryEntry,
  type MemoryEntryLogic,
  type MemoryEntryPosition,
  type ModelParameters,
  type ProviderConfig,
  type ProviderPreset,
} from "../../types";
import { Icon } from "../components/Icon";
import { Modal } from "../components/Modal";
import {
  conversationTitle,
  useAppStore,
  type ModalState,
} from "../store/useAppStore";
import { copyToClipboard, formatFileSize, remainingTrashDays } from "./view-helpers";

/* ------------------------------------------------------------------ */
/* Provider Editor Modal                                               */
/* ------------------------------------------------------------------ */
function ProviderModal({ providerId }: { providerId?: string }) {
  const settings = useAppStore((s) => s.settings);
  const saveProvider = useAppStore((s) => s.saveProvider);
  const closeModal = useAppStore((s) => s.closeModal);

  const existing = useMemo(
    () => (providerId ? settings.providers.find((p) => p.id === providerId) : undefined),
    [settings.providers, providerId],
  );

  const [preset, setPreset] = useState<ProviderPreset>(existing?.preset ?? "deepseek");
  const [alias, setAlias] = useState(existing?.alias ?? "DeepSeek");
  const [baseUrl, setBaseUrl] = useState(
    existing?.baseUrl ?? PROVIDER_PRESETS.deepseek.baseUrl,
  );
  const [apiKey, setApiKey] = useState(existing?.apiKey ?? "");
  const [model, setModel] = useState(existing?.model ?? PROVIDER_PRESETS.deepseek.model);
  const [params, setParams] = useState<ModelParameters>(() =>
    normalizeModelParameters(existing ?? DEFAULT_MODEL_PARAMETERS),
  );
  const [testing, setTesting] = useState(false);
  const [testStatus, setTestStatus] = useState<{ tone: "ok" | "error" | "idle"; text: string }>({
    tone: "idle",
    text: "",
  });

  const handlePresetChange = (nextPreset: ProviderPreset) => {
    setPreset(nextPreset);
    const info = PROVIDER_PRESETS[nextPreset];
    if (nextPreset !== "custom") {
      setBaseUrl(info.baseUrl);
      setModel(info.model);
      if (!existing) setAlias(info.label);
    }
  };

  const handleTest = async () => {
    if (!baseUrl.trim() || !model.trim() || !apiKey.trim()) {
      setTestStatus({ tone: "error", text: "请先填写 Base URL、API Key 与模型名称" });
      return;
    }
    setTesting(true);
    setTestStatus({ tone: "idle", text: "正在测试连接…" });
    try {
      const reply = await testConnection({
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        model: model.trim(),
        ...normalizeModelParameters(params),
      });
      setTestStatus({ tone: "ok", text: `连接成功：${reply.slice(0, 48)}` });
    } catch (error) {
      setTestStatus({
        tone: "error",
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    const normalized = normalizeModelParameters(params);
    const provider: ProviderConfig = {
      id: existing?.id ?? `provider-${Date.now().toString(36)}`,
      preset,
      alias: alias.trim() || PROVIDER_PRESETS[preset].label,
      baseUrl: baseUrl.trim() || PROVIDER_PRESETS[preset].baseUrl,
      apiKey: apiKey.trim(),
      model: model.trim() || PROVIDER_PRESETS[preset].model,
      ...normalized,
      status:
        testStatus.tone === "ok"
          ? "ok"
          : testStatus.tone === "error"
            ? "error"
            : (existing?.status ?? "unknown"),
      lastTestedAt: testStatus.tone !== "idle" ? Date.now() : existing?.lastTestedAt,
      enabled: existing?.enabled ?? true,
    };
    await saveProvider(provider);
    closeModal();
  };

  const summaryText = [
    `温度 ${describeParameterValue("temperature", params.temperature)}`,
    `Top P ${describeParameterValue("topP", params.topP)}`,
    `输出 ${describeParameterValue("maxTokens", params.maxTokens)}`,
    `上下文 ${describeParameterValue("contextTokens", params.contextTokens)}`,
  ].join(" · ");

  return (
    <Modal
      open
      onClose={closeModal}
      size="lg"
      className="provider-modal-card"
      title={
        <>
          <span className="eyebrow" style={{ display: "block" }}>PROVIDER</span>
          <span>{existing ? "编辑模型提供商" : "添加模型提供商"}</span>
        </>
      }
      subtitle="配置 OpenAI 兼容连接。API Key 只保存在本机，不上传云端。"
      footer={
        <>
          <button className="button secondary" type="button" onClick={closeModal}>
            取消
          </button>
          <button className="button primary" type="button" onClick={() => void handleSave()}>
            保存
          </button>
        </>
      }
    >
      <div className="settings-body" style={{ maxHeight: "66vh", overflowY: "auto" }}>
        <div className="field-group">
          <label className="field-label" htmlFor="modal-provider-preset">
            服务商预设
          </label>
          <select
            id="modal-provider-preset"
            className="field-input"
            value={preset}
            onChange={(e) => handlePresetChange(e.target.value as ProviderPreset)}
          >
            <option value="deepseek">DeepSeek</option>
            <option value="kimi">Kimi</option>
            <option value="custom">自定义</option>
          </select>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="modal-provider-alias">
            别名
          </label>
          <input
            id="modal-provider-alias"
            className="field-input"
            type="text"
            value={alias}
            placeholder="例如：我的主力机"
            onChange={(e) => setAlias(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="modal-provider-base">
            Base URL
          </label>
          <input
            id="modal-provider-base"
            className="field-input"
            type="url"
            value={baseUrl}
            placeholder="https://api.deepseek.com"
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="modal-provider-key">
            API Key
          </label>
          <input
            id="modal-provider-key"
            className="field-input"
            type="password"
            value={apiKey}
            placeholder="sk-…"
            onChange={(e) => setApiKey(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="modal-provider-model">
            默认模型名
          </label>
          <input
            id="modal-provider-model"
            className="field-input"
            type="text"
            value={model}
            placeholder="deepseek-flash"
            onChange={(e) => setModel(e.target.value)}
          />
        </div>

        <details className="model-params" open>
          <summary className="model-params-head">
            <span className="field-label">模型参数</span>
            <span className="field-hint model-params-summary">{summaryText}</span>
          </summary>
          <p className="model-params-intro">{MODEL_PARAMETER_INTRO}</p>
          <div className="model-params-grid">
            <label className="model-param">
              <span className="model-param-label">
                温度<em className="model-param-range">{rangeLabel("temperature")}</em>
              </span>
              <input
                className="field-input"
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={params.temperature}
                onChange={(e) =>
                  setParams((p) => ({ ...p, temperature: Number(e.target.value) }))
                }
              />
              <em className="model-param-hint">{hintFor("temperature").summary}</em>
            </label>

            <label className="model-param">
              <span className="model-param-label">
                Top P<em className="model-param-range">{rangeLabel("topP")}</em>
              </span>
              <input
                className="field-input"
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={params.topP}
                onChange={(e) => setParams((p) => ({ ...p, topP: Number(e.target.value) }))}
              />
              <em className="model-param-hint">{hintFor("topP").summary}</em>
            </label>

            <label className="model-param">
              <span className="model-param-label">
                最大输出 tokens<em className="model-param-range">{rangeLabel("maxTokens")}</em>
              </span>
              <input
                className="field-input"
                type="number"
                min={0}
                max={8192}
                step={64}
                value={params.maxTokens}
                onChange={(e) =>
                  setParams((p) => ({ ...p, maxTokens: Number(e.target.value) }))
                }
              />
              <em className="model-param-hint">{hintFor("maxTokens").summary}</em>
            </label>

            <label className="model-param">
              <span className="model-param-label">
                上下文长度 tokens
                <em className="model-param-range">{rangeLabel("contextTokens")}</em>
              </span>
              <input
                className="field-input"
                type="number"
                min={0}
                max={131072}
                step={1024}
                value={params.contextTokens}
                onChange={(e) =>
                  setParams((p) => ({ ...p, contextTokens: Number(e.target.value) }))
                }
              />
              <em className="model-param-hint">{hintFor("contextTokens").summary}</em>
            </label>
          </div>

          <div className="model-params-actions">
            <button
              className="button ghost"
              type="button"
              onClick={() => setParams({ ...DEFAULT_MODEL_PARAMETERS })}
            >
              恢复默认
            </button>
            <span className="field-hint">推荐：温度 0.7 · Top P 1 · 输出与上下文 0</span>
          </div>

          <details className="model-params-more">
            <summary>详细说明</summary>
            <ul>
              {MODEL_PARAMETER_HINTS.map((h) => (
                <li key={h.key}>
                  <strong>{h.label}</strong>（推荐 {h.recommended}）：{h.detail}
                  {h.zeroMeaning ? `（${h.zeroMeaning}）` : ""}
                </li>
              ))}
            </ul>
          </details>
        </details>

        <div className="settings-row" style={{ marginTop: 12 }}>
          <button
            className="button secondary"
            type="button"
            disabled={testing}
            onClick={() => void handleTest()}
          >
            {testing ? "测试中…" : "测试连接"}
          </button>
          {testStatus.text ? (
            <span
              className={`settings-status${
                testStatus.tone === "ok"
                  ? " is-ok"
                  : testStatus.tone === "error"
                    ? " is-error"
                    : ""
              }`}
            >
              {testStatus.text}
            </span>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Conversation Params / System Prompt Modal                           */
/* ------------------------------------------------------------------ */
function ConversationParamsModal({ conversationId }: { conversationId: string }) {
  const conversation = useAppStore((s) =>
    s.conversations.find((c) => c.id === conversationId),
  );
  const activeProvider = useAppStore((s) => s.getActiveProvider());
  const updateConversationParams = useAppStore((s) => s.updateConversationParams);
  const closeModal = useAppStore((s) => s.closeModal);

  const resolved = useMemo(
    () => resolveModelParameters(activeProvider, conversation?.params),
    [activeProvider, conversation?.params],
  );

  const [override, setOverride] = useState(Boolean(conversation?.params));
  const [params, setParams] = useState<ModelParameters>(resolved);
  const [systemPrompt, setSystemPrompt] = useState(conversation?.systemPrompt ?? "");

  if (!conversation) return null;

  const handleSave = async () => {
    await updateConversationParams(conversation.id, {
      params: override ? normalizeModelParameters(params) : undefined,
      systemPrompt: systemPrompt.trim() || undefined,
    });
    closeModal();
  };

  return (
    <Modal
      open
      onClose={closeModal}
      className="conversation-modal-card"
      title={
        <>
          <span className="eyebrow" style={{ display: "block" }}>THIS CONVERSATION</span>
          <span>本对话参数</span>
        </>
      }
      subtitle="默认继承当前提供商；这里只覆盖这一段对话。"
      footer={
        <>
          <button
            className="button ghost"
            type="button"
            onClick={() => {
              setOverride(false);
              setParams(normalizeModelParameters(activeProvider ?? DEFAULT_MODEL_PARAMETERS));
              setSystemPrompt("");
            }}
          >
            恢复继承默认
          </button>
          <button className="button ghost" type="button" onClick={closeModal}>
            取消
          </button>
          <button className="button primary" type="button" onClick={() => void handleSave()}>
            保存
          </button>
        </>
      }
    >
      <div className="conversation-form">
        <label className="memory-check">
          <input
            type="checkbox"
            checked={override}
            onChange={(e) => setOverride(e.target.checked)}
          />
          启用本对话参数覆盖
        </label>

        <div className="memory-form-row">
          <label className="field-label" htmlFor="conv-temp">
            温度
          </label>
          <label className="field-label" htmlFor="conv-top-p">
            Top P
          </label>
        </div>
        <div className="memory-form-row">
          <input
            id="conv-temp"
            className="field-input"
            type="number"
            min={0}
            max={2}
            step={0.1}
            disabled={!override}
            value={params.temperature}
            onChange={(e) => setParams((p) => ({ ...p, temperature: Number(e.target.value) }))}
          />
          <input
            id="conv-top-p"
            className="field-input"
            type="number"
            min={0}
            max={1}
            step={0.05}
            disabled={!override}
            value={params.topP}
            onChange={(e) => setParams((p) => ({ ...p, topP: Number(e.target.value) }))}
          />
        </div>

        <div className="memory-form-row">
          <label className="field-label" htmlFor="conv-max-tokens">
            最大输出 tokens
          </label>
          <label className="field-label" htmlFor="conv-ctx-tokens">
            上下文 tokens
          </label>
        </div>
        <div className="memory-form-row">
          <input
            id="conv-max-tokens"
            className="field-input"
            type="number"
            min={0}
            max={8192}
            step={128}
            disabled={!override}
            value={params.maxTokens}
            onChange={(e) => setParams((p) => ({ ...p, maxTokens: Number(e.target.value) }))}
          />
          <input
            id="conv-ctx-tokens"
            className="field-input"
            type="number"
            min={0}
            max={131072}
            step={1024}
            disabled={!override}
            value={params.contextTokens}
            onChange={(e) => setParams((p) => ({ ...p, contextTokens: Number(e.target.value) }))}
          />
        </div>

        <label className="field-label" htmlFor="conv-sys-prompt">
          本对话系统提示 / 作者注（可选）
        </label>
        <textarea
          id="conv-sys-prompt"
          className="field-input memory-content-input"
          rows={5}
          placeholder="例如：本对话只讨论项目实现，回答尽量给可执行步骤。"
          value={systemPrompt}
          onChange={(e) => setSystemPrompt(e.target.value)}
        />
        <p className="field-hint">
          系统提示固定放在请求最前；改动后会失效一次前缀缓存。0 表示交给服务端或不裁剪。
        </p>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Long-Term Memory Entry Modal                                        */
/* ------------------------------------------------------------------ */
function MemoryEntryModal({ entryId }: { entryId?: string }) {
  const entries = useAppStore((s) => s.settings.memoryEntries);
  const saveMemoryEntry = useAppStore((s) => s.saveMemoryEntry);
  const showToast = useAppStore((s) => s.showToast);
  const closeModal = useAppStore((s) => s.closeModal);

  const existing = useMemo(
    () => (entryId ? entries.find((m) => m.id === entryId) : undefined),
    [entries, entryId],
  );

  const [title, setTitle] = useState(existing?.title ?? "");
  const [keysText, setKeysText] = useState((existing?.keys ?? []).join(", "));
  const [secondaryText, setSecondaryText] = useState(
    (existing?.secondaryKeys ?? []).join(", "),
  );
  const [logic, setLogic] = useState<MemoryEntryLogic>(existing?.logic ?? "any");
  const [position, setPosition] = useState<MemoryEntryPosition>(
    existing?.position ?? "before",
  );
  const [constant, setConstant] = useState(existing?.constant ?? false);
  const [content, setContent] = useState(existing?.content ?? "");

  const splitKeys = (raw: string) =>
    raw
      .split(/[,，、\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSave = async () => {
    const cleanTitle = title.trim();
    const cleanContent = content.trim();
    if (!cleanTitle || !cleanContent) {
      showToast("请填写记忆条目的标题和正文", "error");
      return;
    }
    const now = Date.now();
    const entry: MemoryEntry = {
      id: existing?.id ?? `mem-${now.toString(36)}`,
      title: cleanTitle,
      content: cleanContent,
      keys: splitKeys(keysText),
      secondaryKeys: splitKeys(secondaryText),
      logic,
      constant,
      position,
      enabled: existing?.enabled ?? true,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await saveMemoryEntry(entry);
    closeModal();
  };

  return (
    <Modal
      open
      onClose={closeModal}
      size="lg"
      className="memory-modal-card"
      title={
        <>
          <span className="eyebrow" style={{ display: "block" }}>LONG-TERM MEMORY</span>
          <span>{existing ? "编辑长期记忆条目" : "新增长期记忆条目"}</span>
        </>
      }
      subtitle="常驻条目每轮都注入；关键词条目只在命中时出现。"
      footer={
        <>
          <button className="button ghost" type="button" onClick={closeModal}>
            取消
          </button>
          <button className="button primary" type="button" onClick={() => void handleSave()}>
            保存条目
          </button>
        </>
      }
    >
      <div className="memory-form" style={{ padding: "0 22px 12px" }}>
        <label className="field-label" htmlFor="modal-mem-title">
          标题
        </label>
        <input
          id="modal-mem-title"
          className="field-input"
          type="text"
          maxLength={80}
          placeholder="例如：项目约定"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />

        <label className="field-label" htmlFor="modal-mem-keys">
          主关键词（逗号分隔，任一命中）
        </label>
        <input
          id="modal-mem-keys"
          className="field-input"
          type="text"
          placeholder="例如：项目, 写作"
          value={keysText}
          onChange={(e) => setKeysText(e.target.value)}
        />

        <label className="field-label" htmlFor="modal-mem-secondary">
          次关键词（可选，逗号分隔）
        </label>
        <input
          id="modal-mem-secondary"
          className="field-input"
          type="text"
          placeholder="例如：长篇, 连载"
          value={secondaryText}
          onChange={(e) => setSecondaryText(e.target.value)}
        />

        <div className="memory-form-row">
          <label className="field-label" htmlFor="modal-mem-logic">
            次关键词逻辑
          </label>
          <select
            id="modal-mem-logic"
            className="field-input"
            value={logic}
            onChange={(e) => setLogic(e.target.value as MemoryEntryLogic)}
          >
            <option value="any">任一命中</option>
            <option value="all">全部命中</option>
          </select>

          <label className="field-label" htmlFor="modal-mem-pos">
            插入位置
          </label>
          <select
            id="modal-mem-pos"
            className="field-input"
            value={position}
            onChange={(e) => setPosition(e.target.value as MemoryEntryPosition)}
          >
            <option value="before">提问前</option>
            <option value="after">提问后</option>
          </select>
        </div>

        <label className="memory-check">
          <input
            type="checkbox"
            checked={constant}
            onChange={(e) => setConstant(e.target.checked)}
          />
          常驻：不依赖关键词，每轮都注入
        </label>

        <label className="field-label" htmlFor="modal-mem-content">
          正文
        </label>
        <textarea
          id="modal-mem-content"
          className="field-input memory-content-input"
          rows={6}
          maxLength={4000}
          placeholder="写成可直接给模型看的事实或约定，不要写指令性咒语。"
          value={content}
          onChange={(e) => setContent(e.target.value)}
        />
        <p className="field-hint">
          单轮所有条目共享 2000 字预算；常驻条目优先，超出预算会截断或丢弃。
        </p>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Fork Branch Selector Modal                                          */
/* ------------------------------------------------------------------ */
function ForkModal({
  conversationId,
  messageIndex,
}: {
  conversationId: string;
  messageIndex: number;
}) {
  const conversation = useAppStore((s) =>
    s.conversations.find((c) => c.id === conversationId),
  );
  const forkConversation = useAppStore((s) => s.forkConversation);
  const closeModal = useAppStore((s) => s.closeModal);

  if (!conversation) return null;
  const totalUpToHere = Math.min(messageIndex + 1, conversation.messages.length);
  const recentCount = Math.min(BRANCH_RECENT_LIMIT, totalUpToHere);

  const handlePick = async (mode: "recent10" | "all") => {
    await forkConversation(conversation.id, messageIndex, mode);
    closeModal();
  };

  return (
    <Modal
      open
      onClose={closeModal}
      className="inherit-modal-card"
      title={
        <>
          <span className="eyebrow" style={{ display: "block" }}>CONTEXT BRANCH</span>
          <span>从此处创建分支</span>
        </>
      }
      subtitle={
        <>
          从第 {totalUpToHere} 条消息分叉出一个新对话继续聊，<strong>原来的对话保持不动</strong>。
        </>
      }
    >
      <div className="inherit-explain" style={{ padding: "0 22px 12px" }}>
        <p>选择新分支要携带的上下文范围：</p>
      </div>
      <div className="inherit-options" style={{ padding: "0 22px 22px", display: "grid", gap: 10 }}>
        <button
          type="button"
          className="inherit-option"
          onClick={() => void handlePick("recent10")}
        >
          <strong>最近 {recentCount} 条消息（推荐 · 省 Token）</strong>
          <span>保留最近的问答脉络，适合日常换方向继续追问。</span>
        </button>
        <button
          type="button"
          className="inherit-option"
          onClick={() => void handlePick("all")}
        >
          <strong>
            全部历史（共 {totalUpToHere} 条）
            {totalUpToHere > 24 ? <em className="inherit-danger">Token 消耗较高</em> : null}
          </strong>
          <span>完整复制截至此处的每一条消息，适合长篇连载或深度上下文分析。</span>
        </button>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Trash Recycle Bin Modal                                             */
/* ------------------------------------------------------------------ */
function TrashModal() {
  const deleted = useAppStore((s) => s.deletedConversations);
  const restoreFromTrash = useAppStore((s) => s.restoreFromTrash);
  const purgeFromTrash = useAppStore((s) => s.purgeFromTrash);
  const emptyTrash = useAppStore((s) => s.emptyTrash);
  const openModal = useAppStore((s) => s.openModal);
  const closeModal = useAppStore((s) => s.closeModal);

  return (
    <Modal
      open
      onClose={closeModal}
      title={
        <>
          <span className="eyebrow" style={{ display: "block" }}>RECYCLE BIN</span>
          <span>回收站</span>
        </>
      }
      subtitle="已删除的对话在此保留 3 天，之后自动永久清理。"
      footer={
        <>
          <button
            className="button danger-ghost"
            type="button"
            disabled={deleted.length === 0}
            onClick={() =>
              openModal({
                kind: "confirm",
                title: "清空回收站",
                message: `确定永久清空回收站中的 ${deleted.length} 条对话吗？此操作无法撤销。`,
                confirmLabel: "永久清空",
                danger: true,
                onConfirm: () => emptyTrash(),
              })
            }
          >
            清空回收站
          </button>
          <button className="button primary" type="button" onClick={closeModal}>
            完成
          </button>
        </>
      }
    >
      <div className="trash-list" style={{ padding: "0 22px 16px", maxHeight: "56vh", overflowY: "auto" }}>
        {deleted.length === 0 ? (
          <p className="trash-empty">回收站是空的</p>
        ) : (
          deleted.map((conv) => (
            <div key={conv.id} className="trash-item">
              <div className="trash-item-info">
                <div className="trash-item-title">{conversationTitle(conv)}</div>
                <div className="trash-item-meta">
                  {conv.messages.length} 条消息 · 剩余 {remainingTrashDays(conv.deletedAt)} 天
                </div>
              </div>
              <div className="trash-item-actions">
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => void restoreFromTrash(conv.id)}
                >
                  恢复
                </button>
                <button
                  type="button"
                  className="button danger-ghost"
                  onClick={() => void purgeFromTrash(conv.id)}
                >
                  彻底删除
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* LAN Sync QR Modal (Two-way Incremental Sync)                        */
/* ------------------------------------------------------------------ */
interface LanSyncStartResult {
  token: string;
  ip: string;
  port: number;
  url: string;
  bytes: number;
  compressedBytes: number;
}

function LanSyncModal() {
  const showToast = useAppStore((s) => s.showToast);
  const closeModal = useAppStore((s) => s.closeModal);

  const [info, setInfo] = useState<LanSyncStartResult | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [status, setStatus] = useState<{ tone: "info" | "success" | "error"; text: string }>({
    tone: "info",
    text: isTauriRuntime() ? "正在启动局域网双向增量同步服务…" : "仅桌面端支持开启局域网同步服务",
  });
  const [diffText, setDiffText] = useState<string>("");

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    const unlisteners: Array<() => void> = [];

    const start = async () => {
      try {
        const snapshot = useAppStore.getState().conversations;
        const payload = JSON.stringify({
          version: 4,
          conversations: snapshot,
        });
        const res = await tauriInvoke<LanSyncStartResult>("start_lan_sync", { payload });
        if (!active) {
          void tauriInvoke("stop_lan_sync").catch(() => undefined);
          return;
        }
        setInfo(res);
        setStatus({
          tone: "info",
          text: `等待手机扫码 · 局域网地址 ${res.ip}:${res.port}（gzip ${formatFileSize(res.compressedBytes)}）`,
        });

        const QRCode = await import("qrcode");
        const url = await QRCode.toDataURL(res.url, { width: 260, margin: 1 });
        if (active) setQrDataUrl(url);

        const { listen } = await import("@tauri-apps/api/event");
        const un1 = await listen<{ phase?: string; message?: string }>("lan-sync-status", (ev) => {
          if (!active) return;
          const phase = ev.payload?.phase ?? "";
          const msg = ev.payload?.message ?? "";
          if (phase === "received" || phase === "completed") {
            setStatus({ tone: "success", text: msg || "双向增量同步已完成" });
          } else if (phase === "error") {
            setStatus({ tone: "error", text: msg || "同步出现异常" });
          } else if (msg) {
            setStatus({ tone: "info", text: msg });
          }
        });
        unlisteners.push(un1);

        // Note: App.tsx globally listens to "lan-sync-incoming" and calls mergeIncomingLanSync;
        // here we only surface live two-way incremental status inside the modal without duplicating writes.
        const un2 = await listen<{ client?: string; payload?: unknown }>(
          "lan-sync-incoming",
          (ev) => {
            if (!active) return;
            const rawPayload = ev.payload?.payload ?? ev.payload;
            let count = 0;
            try {
              count = pickConversations(rawPayload).length;
            } catch {
              count = 0;
            }
            const clientLabel = ev.payload?.client ? `（来自 ${ev.payload.client}）` : "";
            setDiffText(`收到手机端回推 ${count} 条增量对话${clientLabel}，已自动安全合并。`);
            setStatus({ tone: "success", text: "双向增量同步完成，已安全合并至本地 SQLite" });
          },
        );
        unlisteners.push(un2);
      } catch (error) {
        if (!active) return;
        setStatus({
          tone: "error",
          text: error instanceof Error ? error.message : String(error),
        });
      }
    };

    void start();
    return () => {
      active = false;
      for (const un of unlisteners) un();
      void tauriInvoke("stop_lan_sync").catch(() => undefined);
    };
  }, []);

  return (
    <Modal
      open
      onClose={closeModal}
      className="lan-sync-card"
      title={
        <>
          <span className="eyebrow" style={{ display: "block" }}>LAN TWO-WAY SYNC</span>
          <span>手机扫码同步</span>
        </>
      }
      subtitle="局域网内点对点双向增量传输，不经过云端；关闭弹窗后服务立即停止。"
      footer={
        <button className="button primary" type="button" onClick={closeModal}>
          关闭并停止服务
        </button>
      }
    >
      <div className="lan-sync-body">
        {qrDataUrl ? (
          <div className="lan-qr-wrap">
            <img src={qrDataUrl} alt="局域网同步二维码" />
          </div>
        ) : null}

        <p className="lan-sync-status" data-tone={status.tone}>
          {status.text}
        </p>

        {diffText ? <div className="lan-sync-diff-preview">{diffText}</div> : null}

        {info?.url ? (
          <button
            type="button"
            className="button ghost"
            onClick={async () => {
              const ok = await copyToClipboard(info.url);
              showToast(ok ? "已复制同步链接" : "复制失败", ok ? "success" : "error");
            }}
          >
            复制同步链接
          </button>
        ) : null}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Confirm Modal                                                       */
/* ------------------------------------------------------------------ */
function ConfirmModal({
  modal,
}: {
  modal: Extract<ModalState, { kind: "confirm" }>;
}) {
  const closeModal = useAppStore((s) => s.closeModal);
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await modal.onConfirm();
      closeModal();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={closeModal}
      size="sm"
      showCloseButton={false}
      className="confirm-card"
      title={
        <>
          <span className="eyebrow" style={{ display: "block" }}>CONFIRM</span>
          <span>{modal.title}</span>
        </>
      }
      footer={
        <>
          <button className="button ghost" type="button" disabled={busy} onClick={closeModal}>
            取消
          </button>
          <button
            className={`button ${modal.danger ? "danger-ghost" : "primary"}`}
            type="button"
            disabled={busy}
            onClick={() => void handleConfirm()}
          >
            {busy ? "处理中…" : (modal.confirmLabel ?? "确定")}
          </button>
        </>
      }
    >
      <div className="settings-body">
        <p className="confirm-message">{modal.message}</p>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Root Modals Switcher                                                */
/* ------------------------------------------------------------------ */
export function Modals() {
  const activeModal = useAppStore((s) => s.activeModal);
  const closeModal = useAppStore((s) => s.closeModal);

  useEffect(() => {
    if (!activeModal || activeModal.kind !== "image-lightbox") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeModal();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeModal, closeModal]);

  if (!activeModal) return null;

  if (activeModal.kind === "image-lightbox") {
    return (
      <div
        className="attachment-lightbox"
        role="dialog"
        aria-modal="true"
        aria-label={activeModal.name ?? "图片预览"}
        onClick={(e) => {
          if (e.target === e.currentTarget) closeModal();
        }}
      >
        <button
          className="attachment-lightbox-close"
          type="button"
          aria-label="关闭"
          onClick={closeModal}
        >
          <Icon name="x" size={18} />
        </button>
        <img src={activeModal.src} alt={activeModal.name ?? "图片预览"} />
      </div>
    );
  }

  return (
    <>
      {activeModal.kind === "provider" ? (
        <ProviderModal providerId={activeModal.providerId} />
      ) : activeModal.kind === "conversation-params" ? (
        <ConversationParamsModal conversationId={activeModal.conversationId} />
      ) : activeModal.kind === "memory-entry" ? (
        <MemoryEntryModal entryId={activeModal.entryId} />
      ) : activeModal.kind === "fork" ? (
        <ForkModal
          conversationId={activeModal.conversationId}
          messageIndex={activeModal.messageIndex}
        />
      ) : activeModal.kind === "trash" ? (
        <TrashModal />
      ) : activeModal.kind === "lan-sync" ? (
        <LanSyncModal />
      ) : activeModal.kind === "confirm" ? (
        <ConfirmModal modal={activeModal} />
      ) : null}
    </>
  );
}
