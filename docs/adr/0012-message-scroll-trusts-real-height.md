# ADR 0012：消息气泡不开 content-visibility，滚动位置只信真实高度

- 状态：Accepted（2026-11-20）
- 范围：v4 会话滚动区（`.message`）与「跟随底部 / 恢复阅读位置」逻辑
- 相关：`styles.css`；`components/chat-area.ts`（`stickyBottom`、`pinNow`、`bindScrollIntent`）；`stream-render.ts`（`isPinnedToBottom`）

## 背景

长列表曾对 `.message` 与 `.history-entry` 一并开启 `content-visibility: auto` + `contain-intrinsic-size: auto 120px`，用来跳过视口外气泡的布局与绘制。

但滚动区里的位置全部建立在 `scrollHeight` 之上：

- 贴底是 `scrollTop = scrollHeight`；
- 非贴底重建时按 `previousTop` 复原阅读位置；
- 「还有没有贴底」由 `scrollHeight - scrollTop - clientHeight` 判断。

`content-visibility: auto` 下，被跳过的气泡回落到 120px 的估算高度，`scrollHeight` 变成估算值。实测（60 条消息的会话，`Emulation.setDeviceMetricsOverride` 1440×900）：一次发送后 `scrollHeight` 在一帧内从 16373 缩到 10186（-6187px），下一帧又涨回；130 条会话里同样出现 -6888px 的瞬时缩水。内容是估算值时，上面三处算法都会落到错位置——用户看到的就是「已经贴底了，却又停在老消息上」。

同时期还发现第二个入口问题：`bindScrollIntent` 只监听 `wheel` / `touchstart` / `keydown`，**拖动滚动条不会被视为「用户离开底部」**。生成中用户一上翻，`ResizeObserver` 就把人拽回底部（探针验证：`scrollTop = 2000` 后 300ms 被改回 20201，即底部）。

## 决策

- **`.message` 不再开 `content-visibility`**；只在侧栏历史列表 `.history-entry` 保留。会话窗口本身只有 60 条（`MESSAGE_WINDOW_SIZE`），实测开关 LayoutDuration 都是 ~15ms / 22 次布局，收益可忽略，代价是位置算法失效。
- **任何 `gap > STREAM_PIN_THRESHOLD_PX`（48px）的 `scroll` 事件都视为用户离开底部**。程序性贴底永远落在 gap≈0，所以这条规则不会误伤自己；这样拖滚动条、拖滑块、外部定位都能正确取消跟随。
- 判定继续复用 `stream-render.ts` 里的纯函数 `isPinnedToBottom`，不引入第二套阈值。

## 后果

- 滚动区高度与真实布局一致，贴底与阅读位置复原都可预期。
- 生成中用户上翻后不再被拽回底部；回到底部仍会自动恢复跟随。
- 侧栏历史列表仍保留跳过绘制；如果将来会话窗口放大到几百条，需要重新评估（也要先解决高度估算与位置算法的冲突）。
