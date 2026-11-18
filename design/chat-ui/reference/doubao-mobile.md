# 豆包移动端对话界面拆解

参考素材：4 张 1080×2400 截图（约 360×800dp @3x），同一会话的滚动位置 + 长按菜单。
用途：给 `deepseek-organizer` 的手机端对话改版定版式与按钮分布，不照搬功能。

## 1. 版式骨架

| 区域 | 参考图实测（1080px 宽） | 折算 360dp | 结论 |
| --- | --- | --- | --- |
| 页面背景 | `#0F0F0F` | — | 近黑，不用纯黑 |
| 正文左/右留白 | 50 / 50px | 16.7dp | 统一 16dp |
| 正文行距 | 约 70px | 23.3dp | 17dp / 1.6 左右 |
| 顶栏 | 130–230px | 33dp（不含状态栏） | 单行，无副标题 |
| 输入框外框 | x 50–1030，y 1658–1948 | 327×97dp | 左右 16dp，圆角 24 |
| 提示条 | 同宽，y 1470–1645 | 58dp | 在输入框上方，独立一块 |
| 底部免责 | y 约 2200 | 12dp | 居中，弱色 |

正文没有卡片、没有头像、没有「模型 / token / 时间」页眉。AI 回答就是页面上的文字，
只有代码块、附件、引用这类内容才自带容器。

## 1.1 安全区（2026-11-18 真机验证）

`--safe-bottom` 由 `src-tauri/gen/android/.../MainActivity.kt` 的 `systemBars` insets 写入，
值为 `bars.bottom / density`；浏览器或纯 WebView 下为 `0` 属正常。

验收口径：CSS 值应等于 `bars.bottom / density`（允许 0px），不是「必须非 0」。
禁止在 CSS 里加固定假值兜底。

真机读数（Redmi 23117RK66C / Android 16 / SDK 36；override 1080×2400、density 2.625；release 4.1.6）：

| 导航模式 | `navigationBars` frame | `bars.bottom` | 期望 CSS | 冷启动实测 | 布局结果 |
| --- | --- | --- | --- | --- | --- |
| 手势（`navigation_mode=2`） | `[0,2358][1080,2400]` | 42px | 16.00px | 16.00px | tabbar 189px = 56 + 16 |
| 三键（`navigation_mode=0`） | `[0,2276][1080,2400]` | 124px | 47.24px | 47.24px | tabbar 271px = 56 + 47.24 |

读数方式：release 包的 WebView 调试关闭，改用截图逐像素定位底部 tab 栏上边框，
按 `高度 / density - 56px` 反算 `--safe-bottom`（tabbar 高度 = `56px + max(env, --safe-bottom)`）。

**2026-11-18 修掉的时机缺陷**：inset 回调可能在页面加载完成前触发，那次写入随文档替换丢失，
冷启动时 `--safe-bottom` 停在 0，tab 栏直接压在手势条/三键导航上（实测 tabbar 147 / 146px）。
修复：`MainActivity.kt` 增加 `getNavigationBarHeight()` 桥方法，Web 端启动时主动拉一次
（与 `--safe-top` 同一条路径）；inset 回调仍负责后续变化，结果一致。

**同日修掉的顶部重复安全区**：阅读模式顶栏自己又写了一次
`padding-top: calc(max(env(safe-area-inset-top), var(--safe-top)) + 8px)`，而 `#app` 已经让开状态栏，
状态栏下因此多出 104px 空白；改为 `padding: 8px 12px`，顶栏回到状态栏正下方。

## 1.2 结构开关

结构由 `data-shell="mobile|desktop"` 决定（见 `src/web/v4/platform.ts`）；
`data-mobile-chat="doubao"` 仅保留为豆包式排版规则的迁移开关。

## 2. 按钮分布（这轮重点）

### 2.1 顶栏：三块，左右各一个 40–44 的命中区

```
[☰ 40]  [标题，左对齐，占满剩余]  [＋ 40]
```

- 图标 24，按钮视觉 40，命中区 44；无边框、无底色。
- 标题 17dp / 600，单行省略；不带 eyebrow、不带会话 meta、不带 token 徽标。
- 参考图右侧还有一个静音键，但它属于豆包的语音播报功能，本项目没有，不画。

对应我们的 DOM：`.conversation-head` → `.drawer-open-btn` / `.conversation-title-wrap` / `.conversation-head-actions`。
手机端要隐藏 `.eyebrow`、`.conversation-meta`、`[data-context-badge]`、`.export-menu-wrap`。

### 2.2 消息操作带：左侧一组，刷新单独推到最右

参考顺序（从左到右）：

```
复制  赞  踩  朗读  分享  ·····························  重新生成
```

- 视觉图标 20–22，命中区 40–44，间距约 12–14dp；没有外框、没有底色。
- 刷新键单独靠右，和左侧功能组拉开，表达「再来一版」而不是「又一个操作」。
- 豆包是常驻显示；我们暂时保留长按展开，原因见 §4。

对应我们的 DOM：`.message-actions` 里现有 5 个 `.msg-action`：
`copy-message` / `regenerate-message` / `fork-message` / `select-message` / `delete-message`。
用 `order` 把 `regenerate-message` 排到最右，其余留在左侧。

不抄：赞 / 踩 / 朗读 / 分享。这四个功能当前没有数据与接口，画出来就是死按钮。

### 2.3 输入框：两行，左胶囊、右圆钮

```
┌──────────────────────────────────────┐
│ 发消息或按住说话                      │   ← 第一行：输入 / 占位
│                                      │
│ (深度思考) (智能搜索)        (＋) (◉) │   ← 第二行：左功能胶囊、右圆钮
└──────────────────────────────────────┘
```

- 外框：左右 16dp，圆角 24，填充比页面亮一档，1px 弱边；没有蓝色 focus 光圈。
- 左胶囊：高 26–32，圆角 999，1px 边；图标 20 + 文字 14，胶囊间距 4–6。
- 右圆钮：视觉 26–30，命中区 40–44，两个之间 8；没有文字按钮。
- 有文字时右侧圆钮变成蓝色发送；没文字时是语音 / 加号。参考图是「空输入」态。

对应我们的 DOM：`.composer-toolbar-left` 已有 `provider-select`、`memory-toggle`，
右侧有 `.send-button`。本项目没有附件 / 语音入口，**不补加号和麦克风**；
只把「记忆」做成左胶囊、发送做成右圆钮，保持同样的左右分区。

### 2.4 提示条与底部

- 提示条：和输入框同宽，圆角 14，中性深灰底，12–13dp 文字，左侧一个 info 图标；
  不是黄色警告条。
- 底部免责：输入框下方居中，12dp，弱色；我们暂时不加，避免多一行无信息文案。

## 3. 内容容器

- 代码块：`#2A2A2A` 左右、圆角 14；页眉 34dp 放语言标签和「复制」，正文 13dp / 1.7。
  参考图长代码默认折叠，右下角一个圆形展开键；我们没有折叠能力，移动端改为换行，
  复制按钮保证原文可完整取走。
- 用户消息：参考图里长提问是一块左对齐的深灰整宽块，不是右上小气泡。
  这一点与我们现有「右侧浅紫气泡」冲突，暂不动，避免把消息辨识也一起改掉。
- 列表：长列表左侧一条 2px 竖线，属于 Markdown 列表样式，不是按钮。

## 4. 照搬与不照搬

| 项 | 处理 | 原因 |
| --- | --- | --- |
| 顶栏三块、隐藏副标题 | 照搬 | 纯样式，信息更少但更清楚 |
| AI 去卡片、去 meta 页眉 | 照搬 | 与现有 `plain` 方向一致，阅读密度最好 |
| 输入框 24 圆角、左胶囊右圆钮 | 照搬 | 与现有 DOM 对得上 |
| 操作带刷新靠右 | 照搬 | `order` 即可，无功能改动 |
| 操作带常驻 | 暂不 | 我们的删除键是即时删除（有 undo），常驻会提高误触；保留长按展开 |
| 赞 / 踩 / 朗读 / 分享 | 不画 | 没有对应功能，死按钮比没有更糟 |
| 加号 / 麦克风 | 不画 | 没有附件与语音入口 |
| 用户消息改整宽灰块 | 暂不 | 会连带改变对话的辨识方式，先只改按钮与容器 |
| 长代码折叠 | 暂不 | 需要新交互与状态；先换行 + 复制 |

## 5. 落地选择器

```css
@media (max-width: 768px) {
  #app[data-mobile-chat="doubao"] .conversation-head { align-items: center; padding: 8px 14px; }
  #app[data-mobile-chat="doubao"] .conversation-title-wrap .eyebrow,
  #app[data-mobile-chat="doubao"] .conversation-meta,
  #app[data-mobile-chat="doubao"] [data-context-badge],
  #app[data-mobile-chat="doubao"] .export-menu-wrap { display: none; }
  #app[data-mobile-chat="doubao"] .message.is-assistant .message-meta { display: none; }
  #app[data-mobile-chat="doubao"] .msg-action[data-action="regenerate-message"] { order: 2; }
  #app[data-mobile-chat="doubao"] .composer { border-radius: 24px; }
  #app[data-mobile-chat="doubao"] .send-button { width: 38px; height: 38px; border-radius: 999px; }
}
```

完整草案见 `design/chat-ui/variants/mobile-chat.css` 的「方向 C」。

> 状态：2026-11-17 已落地到 `src/web/v4/styles.css` 末尾（242 行新增、23 行旧侧栏清理，`@media (max-width:768px)`），
> 并在 `src/web/index.html` 的 `#app` 上挂 `data-mobile-chat="doubao"`。桌面端不受影响。
> 2026-11-18 修正：阅读模式入口从正文右侧的悬浮胶囊收进顶栏（＋ 左侧 40px 按钮）；
> `.conversation-body` / `.conv-scroll` / `.messages` 三层横向内边距合并为单层 16px，正文恢复 358px 可用宽度。

## 6. 验证口径

- 视口 390×844 @3x，`mobile,touch`，iPhone UA。
- 顶栏：标题基线与 ☰ / ＋ 垂直居中；标题最多一行，超出省略。
- 输入框：外框左右各 16，圆角 24；左胶囊不少于 28 高，右圆钮 38。
- 操作带：5 个按钮总宽不超过消息宽；刷新键贴右，左组不散开。
- 代码块：语言标签与复制键同一行，正文不少于 12.5dp，不能出现右侧裁切。
