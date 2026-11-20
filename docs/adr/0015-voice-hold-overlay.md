# ADR 0015：长按录音用 canvas 示波器浮层，不用等高柱状

- 状态：Accepted（2026-11-20）
- 范围：`src/web/v4/components/composer.ts`、`src/web/v4/styles.css`
- 相关：`docs/adr/0008-source-display-without-inline-marks.md`（来源展示不靠正文标记）、`src/web/v4/voice.ts`（WAV 归一）

## 背景

语音输入原本只把麦克风按钮染红 + 状态行显示「录音中 · N 秒」，按住说话时没有任何专门的反馈区。用户要的是「长按后出现波浪线，一个专门识别语音的界面」。

第一版做了 28 根等高柱状（按 512 点时域采样分窗取峰值）。实测截图里音频是稳态正弦，每窗峰值接近，渲染出来是等高条码，看不出「在听」。根因是**窗内峰值抹掉了波形形状**：语音的起伏在 10–20 ms 窗口内早被求峰压平。

## 决定

- **用 canvas 画示波器曲线**：`AnalyserNode`（fftSize 1024）的 `getByteTimeDomainData` 直接逐像素映射成一条左右延伸的波浪线，静音时是一条直线，说话时跟着振幅起伏。
- **浮层覆盖整个窗口**（`position: fixed; inset: 0` + 主题底色 62% + 6px 模糊），中间卡片给出秒表、提示和曲线；移动端卡片宽 330px、曲线高 84px。
- **状态机两段**：`recording`（曲线实时重绘，提示「松开发送，转成文字后可直接编辑」）→ `transcribing`（停止绘制，曲线走呼吸动画，提示「正在转写…」）。成功、失败、取消、录音太短/静音都在关闭浮层后由 toast 说明，不把结果页留在屏幕上。
- **松手监听挂到 window（capture）**：浮层盖住了面板，只监听面板的 pointerup 会在手指滑出按钮时收不到；同时接 `pointercancel` 与 `Escape` 取消录音，监听在会话结束时摘掉。
- **线条颜色取 `--accent` 实时值**，每次打开浮层重取一次，深浅主题切换不用重启。

## 代价与边界

- canvas 每帧全宽重绘，成本低于 1 ms 量级；曲线不做历史滚动（不是录音回放波形）。
- WebAudio 不可用时退化为一条静音直线，不伪造波形。
- 浮层只是反馈，不改变 ASR 请求与 WAV 归一逻辑。

## 验证

- e2e `.scratch/ui-refine-2026-11/voice-input.mjs` 扩到 13 条：浮层出现 / canvas 尺寸 / 两次 `toDataURL` 不同（真的在动）/ 松手切转写态 / 成功后隐藏 / 移动壳铺满视口且面板不溢出。
- 桌面与 390×844 移动壳截图：`shots/voice8-recording.png`、`shots/voice8-mobile.png`。
- 回归：`npx tsc --noEmit` 干净、`npx vitest run` 55 文件 / 364 用例、`npm run lint:css` 通过、`ui-sweep` 32/32。
