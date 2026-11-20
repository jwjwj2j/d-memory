# ADR 0018：「重说」改用流式原地重绘

- 状态：已采纳
- 日期：2026-11-20

## 背景

「重说」原来调 `completeOnce`，等整段 JSON 回来才一次性替换气泡：几十秒里界面没有任何变化，回来后整段文字瞬间出现，和首次发送的逐字流出不一致。双端用户都直接指出了这一点。

## 决策

1. `chat-area` 新增 `beginStreamAt(tabId, index, model)`：按 `data-message-index` 找到原气泡，用 `outerHTML` 换成流式骨架（`is-streaming` + typing-dots + `[data-stream-steps]`），编号保持不变；找不到才退回 `beforeend`。
2. `beginStream` 与 `beginStreamAt` 共用 `prepareStreamState()` 与 `streamArticleHtml()`，避免两套骨架漂移。
3. `regenerateMessage` 改用 `streamChat`：`onDelta` → `appendStreamChunk`（节流整段重排）、`onSteps` → `updateStreamSteps`，收尾 `finishStream` 后再 `updateMessage` 落版本与来源。
4. 期间写 `streamingTabId` / `activeAbort`，复用发送流程的并发锁；失败或中断时 `finishStream` + `updateMessage` 还原上一版，不留半截气泡。

## 代价

- 重说期间发送按钮被全局流式锁挡住（与发送时一致），没有独立停止按钮；中途切标签会按现有规则中止并还原。
- 版本切换（`2/2`）仍在收尾后出现，不会边流边变。

## 验证

- `.scratch/ui-refine-2026-11/regen-stream.mjs`：16 次采样里 9 次长度增长、`is-streaming` 为真、同一编号只有 1 个气泡、最终文本完整、版本显示 `2/2`；截图 `shots/regen1-final.png`。
- 桌面巡检 `regenerate-replaces` 通过；`npx vitest run` 55/364 通过。
