---
name: chat-ui-kit
description: "改这个仓库的 chat 聊天前端时用：定位 DOM/样式入口、套用现成风格包或图标、守住 CSS 三条硬规则与双产物验收。"
---

# Chat UI Kit

改 `src/web/v4` 的对话界面（消息气泡、操作栏、引用角标、输入框）之前，先读这一页。
素材与行号级细节在 `design/chat-ui/`，本技能只负责“按什么顺序、守什么线”。

## 先读什么

1. `design/chat-ui/chat-ui-anatomy.md` —— DOM 结构、样式归属表、优先级链条、6 个配方。
2. `design/chat-ui/README.md` —— 素材清单、三种用法、已知边界。
3. 视觉口径以 `DESIGN.md` 指出的三处为准：`stitch/design-systems/*`、`stitch/screens/`、`IMPLEMENTATION.md`。
   三者冲突时按 `IMPLEMENTATION.md` 的「规范优先级与冲突裁决」。

只改文案或调一个色值，可以只读 anatomy 的 §3 / §4，不必读全。

## 2026-11 shell 拆分后的口径（优先于下方旧行号）

结构由 `src/web/v4/platform.ts` 判定，`#app` 与 `<html>` 同时带 `data-shell="mobile|desktop"`：

- Tauri 统一 desktop；Tauri-Android 由 UA 判为 mobile；纯 Web 才按 768 断点切换。
- 布局规则写在 `:where(html[data-shell="mobile"])` / `:where(html[data-shell="desktop"])` 作用域内；
  新增规则先确认落在正确 shell，再谈行号。
- `data-mobile-chat="doubao"` 只是**样式迁移开关**，不再决定结构；结构只看 `data-shell`。
- 事件委托只在根节点一份，换壳不重新 `bindEvents`。

## 判断改哪一层（顺序敏感）

聊天气泡的最终外观来自 `src/web/v4/styles.css` 的**强制生效层**（4891-4934），
但桌面（≥769px）又被**桌面阅读态 4962-5018** 整体改写：头像隐藏、AI 卡片搬到 `.message-body`、
用户气泡换成右侧主色线的引言块。手机（≤768px）走强制层 + 移动端终段。

| 想改 | 改这里 | 会被谁覆盖 |
| --- | --- | --- |
| 颜色 | 变量 `:root` 1-86 / `[data-theme="light"]` 1613-1672 | 无 |
| 桌面：AI 卡片 / 用户引言块 | 4998-5003（AI body）、4979-4996（用户 content） | 无（这就是桌面终态） |
| 手机：用户气泡 | 5265-5277；AI 仍看 4899-4907 | 无 |
| 字号 / 行高 / 宽度 | 2920（15px/1.8）、2921-2922（85%）；桌面用户 4989-4991 | 桌面对用户另有 600/1.7 |
| 消息间距 | 桌面 5017（28px）；手机 1498（22px） | 无 |
| 输入框外壳 | 4870 / 4933（24px 圆角），工具条以 5026-5044 为准 | 移动端 4943+ |
| 图标 | `src/web/icons.ts` 映射 + `IconName` | 无 |

两条硬结论：

- 追加规则必须写在 **5313 行之后**（文件末尾），写在 4891 之前一定被压掉。
- 只改 4898-4921 在桌面上会被 4962-5018 压掉。风格包的选择器要到
  `#app[data-chat-style="…"] .conversation-panel .message.is-assistant .message-body` 这一级
  （id + 属性 + 4 个类）才压得住；用户气泡规则统一包在 `@media (min-width:769px)` 里，
  别覆盖移动端已调好的浅底大圆角。

## 现成素材

- 四套风格 + 输入框密度：`design/chat-ui/variants/chat-styles.css`（`editorial` / `quiet` / `trace` / `compact`）。先让用户在 `design/chat-ui/preview.html` 里选，再落代码。
- v4.2 方向稿：`design/chat-ui/concepts/index-v42/`（INDEX 索引馆，桌面/移动/组件墙，自包含 HTML）。**只是概念板，尚未接入 `styles.css`**；落地前先确认强调色与方向已拍板。
- 24 个 Lucide 图标 + TS 片段：`design/chat-ui/icons/chat-icons.ts.fragment`；重建用 `python design/chat-ui/icons/build-icons.py`。
- token 映射：`design/chat-ui/tokens/*.tokens.json`；不要在规则里凭空写十六进制。

## 硬约束

1. `npm run lint:css` 三条：token 块外禁止 hex、禁止 `!important`、禁止 `linear-gradient`。
2. 组件只负责拼 HTML，状态在 `src/web/v4/main.ts`；不要在 `chat-area.ts` / `composer.ts` 里加状态。
3. 不要改 `data-action` / `data-*` 属性名——事件委托靠它们分发（`main.ts:2969+`）。
4. 不加图标字体、不加 UI 框架、不引入 npm 图标包：`dist-web` 是单文件产物，`dist-tauri` 是多 chunk，两条链都要能过。
5. 流式消息是另一条模板（`chat-area.ts:403-418`）；只改 `messageHtml` 会让“生成中”掉样式。

## 验收

```powershell
npm run lint:css
npm run typecheck
npm run build:web
npm run build:tauri-web
```

样式改动同时看 1440×900 与 390×844：移动端终段（5245+）会改掉一半结论。
判断“改没生效”时，先用 DevTools 看命中规则来自哪一行，再决定是加优先级还是改强制生效层。

## 反模式

- 直接复制 shadcn / Tailwind 组件库：项目用 Tailwind utilities + 手写 CSS + 自有 token，圆角与配色会与 `--radius-*` / `--bubble-*` 打架。
- 用 `!important` 抢层级：lint 直接失败，且会压掉亮色主题。
- 只改桌面、不验证移动：用户气泡在手机上根本不是同一套样式。
- 把构建产物说成“最新”：需要证据时按 `docs/agents/project-memory.md` 的制品校验规则来。
