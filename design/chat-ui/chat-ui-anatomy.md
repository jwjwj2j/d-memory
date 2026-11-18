# Chat 前端结构说明（改哪里、会撞上什么）

> 用途：改聊天界面前先读这一页。所有行号对应当前 master（`4f6f64a`，版本 4.1.6），
> 改代码后行号会漂移，按选择器名检索即可重新定位。
> 视觉口径以上级文档为准：`DESIGN.md` → `stitch/design-systems/*` + `IMPLEMENTATION.md`。

## 1. 一句话结论

聊天区是「组件只拼接 HTML、`main.ts` 持有状态、`styles.css` 承担全部样式」的结构：

- 消息卡的 HTML 在 `src/web/v4/components/chat-area.ts:258-377`（`messageHtml`）。
- 输入框的 HTML 在 `src/web/v4/components/composer.ts:98-134`（`renderMarkup`）。
- 样式在 `src/web/v4/styles.css`，对话区 `815-1010`，输入框 `1011-1077`，
  但**真正决定气泡外观的是 4891-4934 的「强制生效层」**；桌面（≥769px）又被
  `4962-5018` 的「桌面阅读态」整体改写，移动端（≤768px）再由 `5245-5312` 覆盖一次。

所以"改气泡"真正有意义的位置只有四个：变量（`1-86` / `1613-1672`）、强制生效层（`4898-4921`）、
**桌面阅读态（`4962-5018`）**、移动端终段（`5264-5277`）。
写在 815-1010 的历史规则会被前两者压掉；只改 4898-4921 在桌面上会被 4962 段压掉。

## 2. 真实 DOM（照渲染顺序抄的）

一条普通消息：

```html
<article class="message is-user | is-assistant | is-system" data-message-index data-message-id>
  <span class="message-pick">✓</span>                    <!-- 多选态勾选角标 -->
  <div class="message-avatar">你 | AI</div>
  <div class="message-body items-end | items-start">     <!-- Tailwind 工具类在 TS 里写死 -->
    <header class="message-meta">
      <span class="message-role">用户 | MEMORY AI | SYSTEM</span>
      <span class="message-model">…</span><span class="message-tokens">…</span><time>…</time>
    </header>
    <details class="message-thinking">…</details>        <!-- 可选：思考过程 -->
    <div class="message-content is-user-bubble | is-ai-bubble | is-system-bubble">…Markdown…</div>
    <div class="message-attachments">…</div>             <!-- 可选 -->
    <div class="message-variants">‹ 1/2 ›</div>           <!-- 可选：重生成候选 -->
    <div class="message-refs">[1] 来自《…》</div>          <!-- 可选：记忆引用 -->
    <div class="message-actions">复制/重生成/分支/多选/删除</div> <!-- 仅 AI -->
  </div>
</article>
```

流式消息是**另一条更短的模板**：`chat-area.ts:403-418`，只有 `message-body > meta + .message-content > .typing-dots`，
没有头像、没有操作栏。改气泡样式时别只改 `messageHtml`，否则"生成中"那条会掉样式。

头像节点始终在 HTML 里，但桌面 `4965` 与移动端 `4175` 都把它 `display:none`；
现在只有极少数状态（如非会话面板预览）还能看到它，改头像基本是白工。

输入框：

```html
<div class="composer-wrap">
  <div class="api-error" hidden></div>
  <div class="context-hint" hidden>内容较长…/提炼摘要</div>
  <div class="composer-shell">
    <div class="composer">
      <textarea class="composer-input" data-composer rows="1">
      <div class="composer-inline-hints">context-status / inherit-warning</div>
      <div class="composer-toolbar">
        <div class="composer-toolbar-left">provider-select / memory-toggle / template-button</div>
        <div class="composer-toolbar-right">composer-status / send-button / stop-button</div>
      </div>
    </div>
  </div>
</div>
```

发送键位、草稿、流式切换都由 `composer.ts` 接管：`syncPanel:136`、`updateStreamingUi:169`、
`bindPanelEvents:182`、`send:289`、`stop:497`。改布局可以，改 `data-*` 属性名会直接打断事件绑定。

## 3. 样式归属（谁在管什么）

| 目标 | 选择器 | 行号 | 备注 |
| --- | --- | --- | --- |
| 消息列宽度 / 间距 | `.messages` | 862（`gap:30`）→ **1498 覆盖为 22px** | 实际是 22px，别照着 862 改 |
| 消息行布局 | `.message` | 1499 `display:flex` | 头像 + body 横排 |
| 用户整行右置 | `.message.is-user` | 884 `flex-direction: row-reverse` | 注意顺序反转 |
| 气泡容器 | `.message-body` | 1500 | `align-items` 由 TS 的 `items-end/items-start` 决定 |
| 角色行 | `.message-meta` | 864-880 → **2924 覆盖为 10.5px / opacity .78** | 早期是 9px，别照 864 改 |
| 正文排版 | `.message-content` | 881、1504 → **2920 覆盖为 15px / 1.8** | 三处同属性，最终以 2920 为准 |
| 气泡宽度 | `.message.is-user/.is-assistant .message-content` | 2921-2922 `max-width:85%` | 改宽度改这里 |
| Markdown 细节 | `.message-content h1…code…table` | 985-1006 | 引用角标 `.citation` 在 1003 |
| **AI 气泡终态（强制层）** | `.message.is-assistant .message-content` | **4899-4907** | 面板底、1px 边框、`12 12 12 0`、padding 12/16 |
| **用户气泡终态（强制层）** | `.message.is-user .message-content` | **4910-4917** | 主色底、浅色字、`12 12 0 12`、padding 10/14 |
| **桌面终态：头像隐藏** | `#app .conversation-panel .message-avatar` | **4965** | ≥769px 全部隐藏（含用户） |
| **桌面终态：AI 卡片在 body** | `#app .conversation-panel .message.is-assistant .message-body` | **4998-5003** | 面板底 + 1px 边 + 10px 圆角 + padding 14/16；`message-content` 被清成透明无 padding（5004-5010） |
| **桌面终态：AI meta 变页眉** | `#app .conversation-panel .message.is-assistant .message-meta` | **5011-5015** | 下边框 + padding-bottom 10px，meta 不再悬空 |
| **桌面终态：用户改引言块** | `#app .conversation-panel .message.is-user .message-content` | **4979-4996** | 浅灰底（暗 `rgba(255,255,255,.07)` / 亮 `rgba(0,0,0,.045)`）+ 右侧 3px 主色线 + `10 0 0 10` + padding 10/14 + 右对齐 15px/600/1.7 |
| **桌面终态：消息间距** | `#app .conversation-panel .messages` | **5017** | `gap:28px`，不是 22px |
| 移动端用户气泡 | `#app[data-read-mode] .message.is-user .message-content` | **5265-5277** | ID 级优先级，≤768px 改浅底 18px 圆角 |
| 流式/系统消息 | `.message.is-streaming` `.message.is-system` | 977-978 | 系统消息只有文字色变化 |
| 操作栏 | `.message-actions` / `.msg-action` | 2719-2778 | 桌面 hover 淡入，移动长按显示 |
| 重生成切换 | `.message-variants` / `.variant-btn` | 3005-3031 | 只在候选 >1 时渲染 |
| 记忆引用 | `.message-refs` / `.message-ref-pill` | 2962-3005 | 单行横滑，移动端 5280-5291 |
| 头像 | `.message-avatar` | 2896 | 文案是"你"/"AI" |
| 多选角标 | `.message-pick` | 2781-2793 | |
| 输入框壳 | `.composer-shell` | 4867、**4933 圆角 24px** | 移动端 4943+ 抬层级 |
| 输入区 | `.composer` / `.composer-input` | 1035-1053、1527 | `min-height:100px` 在 1527 |
| 工具条 | `.composer-toolbar` | 2078-2121、**5026-5044 覆盖** | 桌面最终以 5026 段为准 |
| 发送/停止 | `.send-button` / `.stop-button` | 1055-1074、3071-3086 | 停止键深色底在 3078 |
| 引用角标 | `.cite-mark` | 5209-5240 | 与 `.citation` 是两套，改的时候都要看 |

## 4. Token（只改这里，别在规则里写色值）

暗色 `:root`：`styles.css:1-86`；亮色 `[data-theme="light"]`：`1613-1672`。
硬规则由 `stylelint.config.mjs` + `scripts/css-lint.mjs` 拦截：token 块外禁止 hex、禁止 `!important`、禁止 `linear-gradient`。

| 变量 | 暗色 | 亮色 | 用在哪 |
| --- | --- | --- | --- |
| `--bg` | `#0B0F19` | `#F7F8FA` | 页面底、`::selection` 之外的全局底 |
| `--panel` | `#161B22` | `#FFFFFF` | AI 气泡、卡片 |
| `--panel-soft` | `#1C212B` | `#F3F4F6` | 上下文提示、附件卡、停止键底 |
| `--border` | `#30363D` | `#E5E7EB` | AI 气泡 1px 边 |
| `--text` / `--text-dim` / `--text-muted` | `#E6EDF3` / `#8B949E` / `#6E7681` | `#111827` / `#4B5563` / `#6B7280` | 正文 / 次要 / 元信息 |
| `--accent` / `--accent-strong` | `#4D6BFE` / `#3F5BE8` | 同 | 主色、hover、角色标签 |
| `--bubble-user` / `--bubble-user-text` | `#4D6BFE` / `#EEF2FF` | 同 | 用户气泡 |
| `--bubble-ai` / `--bubble-ai-text` | `#161B22` / `#E6EDF3` | `#FFFFFF` / `#111827` | AI 气泡 |
| `--radius-sm` / `--radius` / `--radius-lg` | 8 / 12 / 24px | 同 | 按钮 / 卡片与气泡 / 输入壳 |
| `--shadow-overlay` | `0 4px 20px rgba(0,0,0,.25)` | `0 4px 16px rgba(0,0,0,.06)` | 只给浮层 |

原始设计系统里的 M3 色板、字号阶梯、间距已抄成机器可读格式：
`tokens/starry.tokens.json`、`tokens/winter.tokens.json`（含 `designVariables` 与 `appVariables` 两套映射）。

## 5. 改动的优先级链条（最容易踩的坑）

看气泡的层叠顺序，从低到高：

1. 815-1010 的历史规则（`gap:30`、早期气泡样式）——基本已被压掉。
2. 1471-1531 的 V4.1 段（`gap:22`、`display:flex`、`font-size`）。
3. **4891-4934 强制生效层**：气泡底色 / 边框 / 圆角 / padding 的来源（手机端看到的就是这套）。
4. **4962-5018 桌面阅读态**（`@media (min-width:769px)`）：头像全隐藏、AI 卡片搬到
   `.message-body`、用户气泡换成右侧主色线的引言块、`gap:28`。**桌面（≥769px）真正落地的是这一层，
   它把第 3 层的 AI / 用户气泡规则整体压掉。**
5. 5022-5090 第四轮与杂志式阅读段（输入框工具条、阅读三栏）。
6. **5245-5312 移动端终段**（`@media (max-width:768px)`）：用户气泡换浅底 18px 圆角。
   与第 4 层互斥，所以移动端 = 第 3 层 + 第 6 层。
7. `content-visibility:auto`（5202-5206）对 `.message` 生效——离屏消息不参与布局。

因此：

- 只改 1-86 的变量 → 颜色会变，但形状不变。
- 只改 4898-4921 → **手机端生效，桌面被 4962-5018 压掉**，表现为"改了没反应"。
- 只改 4979-4996 → 桌面生效，**手机端用户气泡仍被 5265 覆盖**。
- 想两端口径一致 → 4979-4996 与 5265-5277 都要动。
- 加风格包 → 追加到文件末尾（5313 之后），选择器至少要到
  `#app[data-chat-style] .conversation-panel .message.is-assistant .message-body` 这一级
  （id + 属性 + 4 个类），否则压不过 4962 段（见 `variants/chat-styles.css`）。

## 6. 可直接落地的六个配方

### R1 换气泡形状（圆角 / padding）

桌面：用户改 `4979-4996`，AI 的卡片容器改 `4998-5003`（不是 `message-content`）。
手机：用户改 `5265-5277`；AI 仍走 `4899-4907`。

```css
/* 例：桌面全圆角 + 更薄的 padding（仍需避免 hex、!important、渐变） */
@media (min-width: 769px) {
  #app .conversation-panel .message.is-assistant .message-body { border-radius: var(--radius); padding: 10px 14px; }
  #app .conversation-panel .message.is-user .message-content { border-radius: var(--radius); padding: 8px 12px; }
}
```

风险：`.message-body` 也被流式消息复用；`border-radius` 改成全圆角后，
"左下直角 / 右下直角"的方向感消失，需要在 meta 行上补回区分。

### R2 调气泡配色（不动结构）

只改 `--bubble-*` 与 `--text-*`（暗色 32-35，亮色 1644-1647）。
移动端用户气泡走 `--primary-soft` 与 `--accent`，不跟 `--bubble-user` 走，要一起看。

### R3 AI 回答去掉容器（"文档式"）

用 `variants/chat-styles.css` 的 `editorial` 包，别手改 4899 再回滚。挂载：

```js
document.getElementById("app")?.setAttribute("data-chat-style", "editorial");
```

### R4 调密度（间距 / 字号 / 行高）

- 间距：桌面 `5017` 的 `.messages { gap:28px }`；手机仍看 `1498` 的 22px（不是 862）。
- 字号行高：`2920`（15px / 1.8）；桌面用户气泡被 `4989-4991` 改成 15px/600/1.7。
- 宽度：`2921-2922` 的 `max-width:85%`；桌面用户气泡在 `4981` 复制了一份同样的 85%。
- meta：`2924`（10.5px / `.78`）；桌面 `5016` 把 opacity 拉回 1，并在 AI 卡片里变成页眉。

### R5 改输入框形态

- 外壳圆角：`4933`（24px）与 `4867`。
- 工具条：桌面最终以 `5026-5044` 为准（不是 2078）。
- 高度：`1527` 的 `min-height:100px` 与 `composer.ts:88-95` 的 autoGrow 联动；
  只改 CSS 不改 `composer.ts` 会出现"输入一行就 100px 高"的断层。
- 移动端：`4943` 抬层级、`5304` 发送键加深，`5304` 用的选择器是 `.composer-send`，
  而组件里是 `.send-button`——**这条移动端规则实际不生效**（现存口径不一致，见 §8）。

### R6 换图标

`src/web/icons.ts` 是内联 SVG + `IconName` 联合类型，没有外部图标包。新增图标两步：

1. 把 `icons/chat-icons.ts.fragment` 里的条目粘进 `ICONS` 映射，并把键名加进 `IconName`。
2. 组件里用 `ICONS.xxx`（`chat-area.ts:294-298` 是现成用法）。

不要引入图标字体或 `lucide` npm 包：单文件产物（`dist-web`）会把新依赖打进包，
与"无外部字体/图标包"的约束冲突。

## 7. 五个新风格候选（素材，未落地）

`variants/chat-styles.css` 提供四套 + 一个输入框密度开关，全部只依赖变量：

| 名字 | 一句话 | 代价 |
| --- | --- | --- |
| `（基线）` | 桌面阅读态原样：无头像、AI 卡片、用户右侧主色线引言块 | 现在就是默认，不是候选 |
| `editorial` | AI 去掉容器、正文 15px/1.9，用户引言块收窄到 78% | 长回答更像文档，但消息边界变弱 |
| `quiet` | AI 极浅底、用户改描边，压缩主色块 | 用户消息的"我说的话"存在感下降 |
| `trace` | 两侧全描边、零填充 | 极克制，但层次依赖边框，弱对比屏上偏平 |
| `compact` | 消息间距 22→18、行高 1.7、字号 14 | 一屏更多轮次，长文可读性下降 |
| `data-composer-density="tight"` | 输入壳 24→12px，字号 14 | 与四套风格正交，可单独开 |

## 8. 已知口径不一致（改之前先决定站哪边）

1. **默认主题**：`types.ts:189` 的 `DEFAULT_SETTINGS.theme = "dark"`，但 R10 要求默认 `system`；
   `index.html:2` 写死 `data-theme="dark"`、`:6` `color-scheme=dark`。改前端默认观感会先撞这一条。
2. **`system` 主题不监听系统变化**：`main.ts:256-260` 没有 `matchMedia` 监听，切到 system 后系统换肤不跟随。
3. **移动端发送键选择器错位**：`styles.css:5304` 写 `.composer-send`，组件实际是 `.send-button`（`composer.ts:125`）。
4. **两套引用角标**：`styles.css:1003` 的 `.citation` 与 `5209` 的 `.cite-mark` 同时存在，装饰逻辑在 `decorateCitations`。
5. **间距双写**：`862` 写 30px、`1498` 写 22px，后者生效。

## 9. 改完必须验

```powershell
npm run lint:css      # hex / !important / gradient 三条硬规则
npm run typecheck     # tsc --noEmit
npm run build:web     # dist-web 单文件链
npm run build:tauri-web  # dist-tauri 多 chunk 链
```

只验一条链不够：两条链的产物结构不同（`vite.web.config.ts` 开了 `inlineDynamicImports`）。
样式改动建议同时看 1440×900 与 390×844 两个尺寸，移动端终段（5245+）会改掉一半结论。

## 10. 还没读透的地方

- `styles.css:5022-5091` 的"第四轮 / 杂志式阅读"整段只读了选择器，没有逐条比对是否会与风格包冲突。
- `IMPLEMENTATION.md` 的「规范优先级与冲突裁决」没有逐条落到选择器上，只按 DESIGN.md 的三处事实源执行。
- `dist-web` / `dist-tauri` 里的 CSS 是否与源码一致，没有开包核对。
