# 还能学什么：第三批与增补清单

> 2026-11-20。基于当前工作区（第一批、第二批已落地）与仓库外两份源码：
> `E:\anzhuang\_study\dsh-Go-main`、`E:\anzhuang\_study\SillyTavern-release`。
> 只借鉴机制与参数，独立实现；两份上游均为 AGPL-3.0，本仓库暂无 LICENSE，不复制代码。

## 0. 先校正「还剩什么」

第三批原列四项，其中 **B7 截断续写已经存在**，不需要再做。2026-11-20 第三批已落地，状态如下：

| 第三批项 | 当前状态 | 证据 |
|---|---|---|
| B7 截断续写 | **已存在**：`finish_reason=length` 显示「输出达到上限」，末条回答出现「继续生成」，只追加不重复 | `src/web/v4/components/composer.ts` 的 `continueMessage`、`components/chat-area.ts` 的 `continue-message` |
| B1 记忆条目 | **已落地**：`MemoryEntry` + 设置页条目管理 + 关键词/常驻/位置/预算注入 | `src/web/v4/memory-entries.ts`、`types.ts`、`index.html` 的「长期记忆条目」 |
| B3 流式尾段修补 | **已落地**：只补最后一块的围栏、强调、行内代码、半截链接/图片 | `src/web/v4/stream-repair.ts`、`components/chat-area.ts` |
| B6 对话级参数 | **已落地**：`conversation.params` + `systemPrompt`，默认继承，可在对话头部改 | `types.ts`、`request-context.ts`、`main.ts` 的「本对话参数」 |

三个低成本修正也已落地：摘要/大纲码点截断、摘要冻结 + 上下文变化丢弃、输入区预算指示。详见 §7。

## 1. 低成本、先做的三个修正

这三项不是「新功能」，是当前实现里已知的边界问题，改动小、可验证。

### 1.1 摘要与大纲的 Unicode 截断

**对方怎么做**：dsh-Go 对摘要/回合预览明确约定按 UTF-16 预算截断，截断点落在代理对中间时退一单位，不输出半个 emoji；不改输入原文，只保护此后生成的预览（`docs/maintenance/context-summary-unicode-contract.md`、`docs/maintenance/turn-outline-unicode-contract.md`）。

**我们的问题**：`summary.ts` 用 `transcript.slice(0, 6000)`（UTF-16 代码单元），`outline.ts` 用 `fullText.slice(0, 15)`；两者都可能把 emoji / 罕见字切成半个。`compactSnippet` 已经用码点，属于例外。

**建议**：抽一个 `clipCodePoints(text, max)` 到 `text-boundary.ts`，摘要与大纲共用；补 emoji 用例。

**代价**：0.5 小时；风险为零。

### 1.2 摘要的「冻结」与「上下文变化丢弃」

**对方怎么做**：
- SillyTavern 摘要扩展有 `memoryFrozen` 开关，冻结后自动摘要不再覆盖；生成期间若 `chatId / characterId` 变了，直接丢弃本次摘要（`extensions/memory/index.js:108-139`、`:394-409`）。
- 摘要参数可调：目标字数、触发间隔、强制触发字数、注入深度与角色、单次最多送多少条消息（同文件 `defaultSettings`）。

**我们的问题**：摘要只有固定 12 条 / 6000 字阈值；自动摘要没有冻结开关；生成期间用户若继续发消息，摘要仍按旧区间保存。

**建议**：
- `ConversationSummary` 已有 `editedAt`，把「冻结」落在会话级 `summaryFrozen` 或设置开关；冻结时只允许手动。
- 生成前记下 `conversation.id + messages.length`，返回后不一致就丢弃并提示，不写库。
- 可选：把目标字数与触发阈值放进设置；不做注入角色/深度（我们的注入位置固定，改了会破坏前缀缓存）。

**代价**：半天；风险低。

### 1.3 输入区的上下文预算指示

**对方怎么做**：SillyTavern 的 token-counter 按分词器实时计数、可看分块（`public/scripts/extensions/token-counter/index.js`）；dsh-Go 也把预算写死成规则——可用上下文 = `openai_max_context - openai_max_tokens` 再留 3，固定的先放，放不下就明确报「必需的提示词超出上下文」（`docs/design/roleplay-compat.md:102`），长对话默认 32k 预算（`docs/design/roleplay-agent.md:166`）。目的不是精确计费，是让用户在发送前知道「这轮有多长、会不会触发压缩」。

**我们的问题**：只有发送后的 usage 统计；发送前看不到本轮预计 token，也不知道离 `contextTokens` 还有多少。

**建议**：复用 `estimateMessageTokens`，在输入区状态行加 `≈ 12.4k / 32k`，超过 70% 变黄并提示 `/compact`；只在有 `contextTokens` 时显示，避免误导。

**代价**：半天；风险低（只是展示）。

## 2. 第三批剩余三项

### 2.1 B3：流式尾段修补（优先）

**对方怎么做**：dsh-Go 的渲染管线只修「最后一块」：未闭合的 `**` / `*` / `~~` / `` ` `` 先替它闭合；半截链接先按链接显示但不打开；半截图片、半截 HTML、只有标记的行先不显示；表格等分隔行完整才出现（`docs/design/rendering.md:13-22`）。它为此单独写了 `stream_repair.dart`，并明确「公式不补，显示源码直到闭合」。

**我们的现状**：`stream-render.ts` 解决的是「每帧全量重排太贵」，在块边界或 150ms 才整段重排，其余帧直接追加纯文本。结果是：生成中会短暂看到 `**`、`` ``` ``、半个表格；长回答最后一块跳变明显。

**建议**：在「整段重排」前加一层 `repairStreamingMarkdown(text)`，只处理尾部未闭合标记；不要动已闭合内容。先做 `**` / `*` / `` ` `` / `~~` / 链接 / 代码围栏 / 仅标记行，公式与 Mermaid 不补。

**代价**：1–2 天；风险中低（渲染层纯函数，可单测）。

### 2.2 B1：记忆条目（不是向量库）

**对方怎么做**：SillyTavern 世界书的条目字段值得抄的是「激活与位置」，不是存储格式：
- 主键 / 次键 + 选择逻辑（`selectiveLogic`：任一 / 全部 / 都不 / 不全）、大小写、整词、扫描深度；
- `constant` 常驻、`sticky` / `cooldown` / `delay` 时效、`probability` 触发概率、同组只取一条；
- 插入位置（提示词前/后、作者注前/后、按深度并指定角色）、顺序；
- 预算与最少激活条数是**全局设置**，不是条目字段（`public/scripts/world-info.js:115-162`）。

**我们的现状**：`memory.ts` 每次提问用 TF-IDF 从历史消息里挑 4 条片段，优点是零维护，缺点是无法表达「这是长期设定」「这条只在提到某项目时出现」「这条永远放最前」。

**建议**（不引入向量检索）：
- 新存储 `MemoryEntry`：`{ id, title, content, keys[], secondaryKeys[], logic, constant, position, depth, budget, enabled, createdAt, updatedAt }`；
- 激活：关键词命中 + `constant` 直通；按 `position` 并入当轮 user 正文（仍不新增 system 消息，保护前缀缓存）；
- 预算：条目总字数上限，超出按优先级/最近使用丢弃；
- 管理 UI：设置或独立「记忆」页，支持新增/编辑/停用/导入导出；先不做 sticky/cooldown（对单人助手收益低）。
- 保留现有「检索片段」作为兜底，不替换。

**代价**：3–5 天；风险中（新增存储与 UI，但 schema 可选、不动旧对话）。

### 2.3 B6：对话级参数与「作者注」

**对方怎么做**：dsh-Go 的规则是「设置管以后，对话管现在」：默认值在设置里，当前对话的值在对话里改；模型是例外，上次选的模型即新对话默认（`docs/design/settings-ia.md:351`）。具体落地包括对话设置里的「省钱排序」开关（`roleplay-compat.md:131`）、绑定在对话上的世界书（`roleplay-compat.md:145`）；SillyTavern 的 `chat_metadata` 也是同一思路。

**我们的现状**：`ModelParameters` 全局一套；换用途要来回改设置。

**建议**：`UniversalConversation` 加可选 `params?: Partial<ModelParameters>` 与 `systemPrompt?: string`（或 `authorNote`）；对话头部显示「本对话参数已覆盖」，提供「恢复默认」。请求组装里只在**用户显式覆盖**时替换，默认完全继承全局。

**代价**：1–2 天；风险低（可选字段，旧对话不受影响）。

## 3. 报告里没写、但值得考虑的点

| 点 | 对方证据 | 我们现状 | 建议 | 代价 |
|---|---|---|---|---|
| 富文本渲染 | dsh `rendering.md`：公式、表格列宽与横向滚动、`<details>`、GitHub 五种提示块、代码换行开关、`diff` 着色、Mermaid 全屏预览 | `marked` + DOMPurify 基础 GFM，已有表格边框与移动端横向滚动；无公式、无提示块、无 `<details>` 样式、无 Mermaid | 先做提示块与 `<details>` 样式、补列宽/粘性表头；公式与 Mermaid 作为可选增强（Mermaid 预览需联网，注意离线承诺） | 2–4 天 |
| 摘要参数化 | ST `memory/index.js` 的 `promptWords / promptInterval / promptForceWords / depth / role` | 固定阈值与固定提示词 | 只开放「目标字数、触发阈值、冻结」，不开放角色/深度 | 半天 |
| 快捷回复 | ST `quick-reply`：按钮组执行提示词或命令 | 已有 `PromptTemplate` 存储与斜杠命令，但没有「一键套用模板」入口 | 输入区上方一排「常用提示词」按钮，点一下填入模板；不新增执行引擎 | 1 天 |
| 设置行显示当前值 | dsh `settings-ia.md`：首页每行右侧显示当前值 | 搜索已做，部分行只有标题，没有当前值 | 给模型、上下文预算、主题、存储目录、自动摘要加右侧值；值从同一状态读，避免两处不同步 | 半天 |
| 后台中断恢复 | dsh `background-execution.md`：保进程、后台额度、断线重连、恢复引擎、继续对话是五件事 | 已有 `markInterruptedStreams`（冷启动把 streaming 标 interrupted），但没有「继续生成」入口 | 冷启动后给被中断的回答一个「继续写」按钮（复用 B7 的 continue）；不承诺后台保活 | 1 天 |
| 自更新 / 增量更新 | dsh `self-update-installation.md`、`delta-update.md` | 当前发布靠手工安装包 | 若要走长期分发，再评估 Tauri updater 与差量包；与聊天质量无关 | 3–5 天 |
| 搜索快照指纹 | dsh `session-search-live-fingerprint-contract.md`：同一不可变快照复用 SHA256，省重复序列化 | 本地搜索是 12k 条量级线性扫描，索引已按 `updatedAt` 缓存 | 暂不做；规模上来再考虑 | — |

## 4. 明确不建议学

- **向量检索 / embedding**：维护成本高于收益；当前 TF-IDF + 关键词足够，记忆条目也不需要向量。
- **角色卡、群聊、Persona、酒馆兼容层**：产品边界不同。
- **插件市场、原生插件协议、MCP 式工具平台**：会把单人对话工具变成平台，超出范围。
- **STscript / QuickReply 的脚本引擎、正则后处理**：能力面太大，且用户自定义正则容易把安全转义与引用标记改坏。
- **云端分享 / 分享码**：已有局域网同步，云端分享涉及账号与合规。
- **会话搜索指纹**：当前数据量用不上。

## 5. 建议顺序

1. **P0（半天内）**：Unicode 截断修正、摘要冻结 + 上下文变化丢弃、输入区预算指示。
2. **P1（1–2 天）**：B3 流式尾段修补（只修尾段，不扩渲染器）。
3. **P2（3–5 天）**：B1 记忆条目（先做「常驻 + 关键词 + 位置 + 预算」，不做 sticky/cooldown）。
4. **P3（1–2 天）**：B6 对话级参数与作者注。
5. **可选**：表格/提示块样式、快捷提示词、设置行当前值、被中断回答的「继续写」。
6. **分发阶段再评估**：自更新/增量更新。

## 6. 验收口径（如果按上面做）

- Unicode：摘要与大纲在 emoji 边界不出现半个字符；补 3 个代理对用例。
- 摘要守卫：摘要期间新增消息 → 不落库，提示「对话已变化，本次摘要已丢弃」。
- 预算指示：有 `contextTokens` 时显示估算值；关闭预算时不显示；超 70% 变色。
- 尾段修补：流式生成中不出现未闭合 `**` / 反引号 / 半截链接；已闭合内容逐字不变。
- 记忆条目：常驻条目每轮都在；关键词条目只在命中时出现；条目总字数不超预算；旧对话不受影响。
- 对话参数：同一账号两段对话可用不同温度；关掉覆盖回到全局值；请求组装可单测。

## 7. 第三批落地记录（2026-11-20）

| 改动 | 文件 | 验证 |
|---|---|---|
| Unicode 截断接到摘要/大纲 | `v4/summary.ts`、`web/outline.ts`、`v4/text-boundary.ts` | `summary.test.ts` 16 条、`web-outline.test.ts` 5 条 |
| 摘要冻结 + 上下文变化守卫 | `v4/types.ts`（`summaryFrozen`）、`v4/summary.ts`（快照/`isSummaryContextStale`）、`components/composer.ts` | `summary.test.ts` 新增 2 条；只看消息条数与末条 id，不再看 `updatedAt`；发新消息时 abort 正在生成的摘要 |
| 输入区预算指示 | `v4/context-budget.ts`、`components/composer.ts`、`styles.css` | `context-budget.test.ts` 3 条；按 `composeRequestMessages` 最终消息估算，含记忆/摘要/系统提示，120ms 合并 |
| B3 流式尾段修补 | `v4/stream-repair.ts`、`components/chat-area.ts` | `stream-repair.test.ts` 5 条；整段重排用修补文本，追加帧去掉裸标记 |
| B1 长期记忆条目 | `v4/memory-entries.ts`、`v4/types.ts`、`components/composer.ts`、`main.ts`、`index.html`、`styles.css` | `memory-entries.test.ts` 8 条；设置页可增删改停用，桌面/手机共用弹窗 |
| B6 对话级参数与作者注 | `v4/types.ts`（`params`/`systemPrompt`/`resolveModelParameters`）、`v4/request-context.ts`、`components/composer.ts`、`main.ts`、`shells/desktop.ts`、`shells/mobile.ts`、`index.html` | `model-params.test.ts` 10 条、`request-context.test.ts` 10 条；continue 也带系统提示 |

全量验证：`npm test` 72 文件 / 491 条通过；`npm run typecheck`、`npm run lint:css`、`npm run build:web` 通过（7,824.18 kB，gzip 3,469.73 kB）。

已知限制：

- 记忆条目只做「主/次关键词 + 常驻 + 前后位置 + 总预算」，没做 sticky/cooldown/概率/递归触发。
- 系统提示固定放请求最前；改一次会失效一次前缀缓存，这是为了稳定性做的取舍。
- 预算指示是本地估算，不是计费口径；不含摘要/记忆注入部分的精确 token。

