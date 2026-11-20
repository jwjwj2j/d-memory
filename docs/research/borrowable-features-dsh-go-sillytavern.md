# dsh-Go 与 SillyTavern 可借鉴功能调研

> 日期：2026-11-20 ｜ 对象：`dsh-Go-main`（DeepSeek Harness 手机客户端）、`SillyTavern-release`（LLM 角色扮演前端）
> 目的：找出「值得搬进 AI 记忆中枢」的功能、做法与参数，并给出落点、代价和不该搬的部分。
> 方法：读仓库文档 → 读源码 → 对照本项目 `src/web/v4/` 与 `REQUIREMENTS.md` / `GLOSSARY.md` / `docs/research/ai-search-and-performance.md`。凡结论都带证据（`文件:行` 或文档章节）。两个压缩包已解到仓库外的 `E:\anzhuang\_study\`，没有代码进入本仓库，也没有复制任何源码。

---

## 0. 一句话结论

- **dsh-Go 最值得抄的是「钱」和「流程」**：DeepSeek 前缀缓存的排序与可视化、生成中的插话/排队、滚动摘要的三层记忆、设置的信息架构。
- **SillyTavern 最值得抄的是「记忆的颗粒度」**：世界书式的关键词条目（预算 / 位置 / 粘滞 / 冷却）、按消息锚定的摘要、提示词分段与注入深度；它的角色卡、正则、JS 扩展不适合本产品。
- **两家的共同结论**：长对话的上下文不是「塞得越多越好」，而是「稳定前缀 + 可替换尾部 + 可检索的旧事实」三段式。我们现在的上下文是「每轮都变的第一条 system + 全量历史」，恰好把最贵的部分放在最不稳定的位置（见 §2、A1）。

---

## 1. 两个项目是什么

| | **dsh-Go** | **SillyTavern** | **本项目（基线）** |
|---|---|---|---|
| 定位 | DeepSeek Harness 的第三方手机客户端（Flutter），在手机上跑 `dsh web` 引擎，也能连电脑/服务器的 DSH | LLM 角色扮演前端（Express 服务端 + 原生 JS 前端），重提示词与角色卡生态 | 本地优先的 DeepSeek 对话归档/检索/直连对话（Tauri + 原生 TS） |
| 规模 | 压缩包 10,618 个条目；`app/` 6,033 个文件 / 368 MB；`docs/` 424 个文件（绝大多数为 md）；含纯 Dart 的 ST 兼容引擎 `packages/dsh_tavern`（其架构文档称 191 个测试文件） | 压缩包 1,098 个条目；`public/` 635 个文件；`src/` 122 个文件；15 个内置扩展 | `src/web/v4/` 56 个 TS 文件 / 737 KB；`tests/` 56 个文件；`main.ts` 单文件 260 KB |
| 技术栈 | Flutter 3.47 + Riverpod；Kotlin/Swift/ArkTS 宿主；Dart 客户端 `packages/dsh_client` | Node/Express；jQuery 风格的 vanilla 前端；服务端代理各家模型 | vanilla TS + 手写 DOM；Tauri v2（Rust）；ECharts；IndexedDB 只存附件 |
| 许可 | AGPL-3.0（`sdk/`、`examples/` 为 MIT） | AGPL-3.0 | **仓库内没有 LICENSE 文件**（`Test-Path LICENSE` 为 False） |
| 与本项目的关系 | 同赛道（DeepSeek 客户端）、同数据源（DeepSeek API）；它的酒馆兼容层正好把 ST 的规则翻译成了工程结论 | 提示词/记忆/分支的「上游事实标准」，dsh-Go 的 `packages/dsh_tavern` 就是照它做的 | — |

**读法建议**：dsh-Go 的 `docs/architecture.md` 是全局地图；`docs/design/roleplay*.md` 是对 ST 的逐条工程化拆解（含默认值、字段、组装顺序）。SillyTavern 侧直接看 `public/scripts/world-info.js`、`public/scripts/extensions/memory/index.js`、`public/scripts/PromptManager.js` 最有效。

---

## 2. 我们的基线（有证据的现状）

| 能力 | 现状 | 证据 |
|---|---|---|
| 对话模型 | 对话 = 消息数组；分支 = **复制前缀另存一个对话**，`parentSessionId` 指回父对话 | `src/web/v4/fork.ts:38-68`、`src/web/v4/types.ts:193` |
| 备选回答 | `alternatives[]` + `activeVariant`，气泡上 `< 1/2 >` 切换 | `src/web/v4/types.ts:159-161`、`src/web/v4/main.ts:2494-2503` |
| 本地记忆 | 中英混合 2/3-gram TF-IDF；**文档级** top-N；片段取命中消息 ±2 条、上限 3000 字 | `src/web/v4/memory.ts:10-29`、`:96-134`、`:166-247` |
| 记忆注入 | 作为**第一条 system** 拼在历史最前面 | `src/web/v4/components/composer.ts:1371-1374` |
| 上下文预算 | 估算 token（CJK 1.05/字、其他 3.6 字/token）；超预算时把较早消息压成一条本地 digest | `src/web/v4/api.ts:19-44`、`:98-175` |
| 用量统计 | 只解析 `prompt_tokens` / `completion_tokens` / `total_tokens` | `src/web/v4/api.ts:283-290` |
| 流式交互 | 生成中输入框禁用，只有「停止生成」，没有排队/插话 | `src/web/v4/components/composer.ts:388`、`:391-402` |
| 长对话渲染 | 消息窗口 60 条，向前/向后各翻 40 | `src/web/v4/components/chat-area.ts:182-188` |
| 删除与回收 | 删消息 10 秒撤销；删对话软删除 3 天 | `src/web/v4/main.ts:2093`、`:2162-2186` |
| 搜索 | 本地 TF-IDF + 可选模型摘要；摘要按 `query + 筛选签名` 缓存，筛选变化不自动重跑 | `src/web/v4/types.ts:436-446`、`src/web/v4/main.ts:1518` |
| 设置 | 桌面 4 组 / 移动 8 卡；**无设置搜索**，无「本对话参数」 | `REQUIREMENTS.md` §6、§11；`main.ts` 内无 `搜索设置` 相关代码 |
| 其它缺口 | 无归档/文件夹、无书签、无斜杠命令、无未引用附件清理、不读 `finish_reason`、无「继续生成」、无消息编辑后重发 | 全仓 grep：`bookmark|归档|folder` 无功能实现；`api.ts` 无 `finish_reason` |

---

## 3. 值得借鉴清单

分级口径：**A = 低成本、直接省钱或直接改善高频体验；B = 结构性增强，收益明确但要设计；C = 记录在案，本期不做**。

### A1. 把「易变内容」从提示词头部挪走，并显示缓存命中（省钱，最优先）

**对方怎么做**
- DeepSeek 的上下文缓存是**前缀完全匹配**：请求只在用户输入末尾、模型输出末尾、以及固定间隔处生成「缓存前缀单元」，后续请求必须**完整命中**某个单元才算命中（官方 Context Caching 文档）。
- dsh-Go 把这套规则写成了产品规则：默认顺序照 ST（世界书条目在角色设定前），但只要某回合命中的条目变了，**它后面的角色设定与整段聊天记录全部按未命中计费**；因此提供「省钱排序」开关，把非常驻条目挪到按深度插在末尾，并在检视页标出「这一段打碎了缓存」、算出多花了多少（`docs/design/roleplay-compat.md` §3.5、`docs/design/roleplay.md` §7）。
- 价格差是硬事实：`deepseek-flash` 缓存命中 $0.003（低谷）/$0.006（高峰）每百万输入 token，未命中 $0.15/$0.3——**50 倍**（官方 Models & Pricing）。

**我们的问题**
- 默认「挂载历史记忆」，`memoryRefs` 每轮都不同，却被放在 `[system(memory), ...history, user]` 的**第 0 位**（`composer.ts:1373`）。前缀第一段就变了，后面再稳定的历史也一个单元都对不上，整段输入按未命中计费。
- `normalizeUsage` 丢弃了 `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens`（`api.ts:283-290`），用户看不到自己有没有命中，也没有优化依据。

**建议落点**
1. 记忆改为插在**最后一条 user 之前**（`role: "system"` 或并入 user 文本并加分隔符），保持「历史前缀」原样不动；压缩 digest 同理，别放在 system 之后、历史之前（`api.ts:151` 现在的位置会打碎前缀）。
2. `TokenUsage` 增加 `cacheHitTokens` / `cacheMissTokens`（`types.ts:17-21`），`normalizeUsage` 读取两字段；用量页增加「缓存命中率 = hit/(hit+miss)」与「按命中价折算省下的输入 token」。
3. 本回合命中率低于阈值（例如 30%）且输入 > 4k token 时，在回答下方给一行可解释提示：「本轮缓存未命中，可能因记忆/摘要位置变动」——不弹窗、不收费。
4. 用量统计只存计数，不放金额（沿用 R27/C11 的口径）；「省下的 token」按官方价折算成 token 等价，不显示美元。

**验收（可测）**
- 同一会话第 3 轮起，`prompt_cache_hit_tokens / (hit+miss) ≥ 60%`（首轮不计）。
- 关掉记忆挂载时，纯多轮对话的命中率应接近上一轮 prompt 长度占比。
- 打开记忆挂载后，命中率不再因为记忆内容变化而归零。

**代价与风险**：改动集中在 `composer.ts` 的拼装顺序与 `api.ts` 的 usage 解析；风险是「记忆放到尾部后模型注意力下降」，需要 A/B 看引用准确率（用现有 `memoryRefs` 点击率即可验证）。

---

### A2. 滚动摘要：按消息锚定、最近 N 条永不摘要、可手改

**对方怎么做**
- SillyTavern 的摘要扩展：默认每 **10 条**消息触发、目标 **200 字**、注入 **depth 2 / role system**；摘要写回「最后一条被覆盖消息」的 `extra.memory`；生成期间若上下文变化则丢弃本次结果（`public/scripts/extensions/memory/index.js:108-138`、`:541-620`）。
- dsh-Go 把摘要升成「三层记忆」：最近原文按 token 预算取 → 超出的滚动摘要 → 记忆书条目；并规定**最近 6 个节点永远不摘要**（撤回/换回答不碰摘要）、每段摘要带 1–5 重要性、预算紧时先丢低重要性、置顶不丢、摘要跟着分支走、手改过的标「你改的」不再自动覆盖、成批做以减少缓存重建（`docs/design/roleplay-agent.md` §5.1–5.2）。

**我们的问题**
- 只有「超预算时压成 digest」，不落库、不跨轮复用、不跟分支（`api.ts:98-175`）。
- 8,000 字时弹「是否先提炼摘要」是一次性问答，摘要不锚定到具体消息，也没有「最近 N 条不动」的保护（`main.ts:2005`）。

**建议落点**
- 新增可选字段（不破坏 schema）：`UniversalMessage.summary?: { text, coveredThrough, importance?, editedAt? }`，或对话级 `summaries[]`；摘要按「覆盖到第几条」锚定，分支复制时只带覆盖范围内仍存在的摘要。
- 触发：距上次摘要 ≥ 12 条或 ≥ 6k 字；**最近 6 条不参与**；失败/上下文变化则丢弃（照 ST 的 `isContextChanged` 守卫）。
- 注入：放在最后一条 user 之前（与 A1 同一位置策略），不放在头部。
- 手动：`/compact`（见 B4）与「重新摘要」按钮；手改后加 `editedAt`，自动摘要不得覆盖。

**验收**：25 轮对话后，能答出第 3 轮定下的约定；摘要覆盖边界正确；切换分支后摘要不串台。

**代价**：一次额外模型调用（可用当前模型，非流式）；风险是「摘要漂移」，用「原文仍在、可展开」兜底。

---

### A3. 生成中插话 / 排队 / 中断并发送

**对方怎么做**
- dsh-Go 的三种发送方式：**插话**（不打断，AI 下一步看到）、**中断并发送**（停下当前任务先处理）、**排队**（本轮结束后发送）；排队消息在底部可「立即发送 / 改为插话 / 撤回」，停止后队列自动开始下一轮（`docs/guide/zh/01-chat.md` §「AI 工作时补充或停下」）。
- 它的状态归属很清楚：会话状态 `chat_state` 持有 inbox/队列，UI 只读；停止与重试都走同一状态机（`docs/architecture.md` §2.3）。

**我们的问题**
- 生成时输入框直接 `disabled`（`composer.ts:388`、`:400`），用户只有「停止」一个动作；停止后也没有「接着说」的入口。

**建议落点**
- `TabState` 增加 `queue: PendingSend[]`（草稿级，不落库）；`composer` 在 `streamingTabId === tab.id` 时允许输入，发送键变为「插话 / 排队」二选一（长按切换）。
- 队列项 UI 复用现有消息条样式，带「立即发送 / 撤回」；`stop` 后若队列非空，自动发起下一轮（复用现有 `send` 流程，避免新状态机）。
- 落库规则沿用 E4/E20：中断的那条回答按已生成内容保存，队列消息在真正发送时才写入。

**验收**：生成中点「排队」不丢字；停止后自动续跑；连发三条不会插入两条 assistant。

**代价**：中等，主要是 `composer` + `main.ts` 的并发与落库顺序；风险是「停止与队列同时触发」的竞态，建议用单一 `runId` 守卫。

---

### A4. 设置的信息架构：搜索、单一归属、首页显示当前值

**对方怎么做**
- dsh-Go 的 `docs/design/settings-ia.md` 先盘点「同一件事 5 个入口、4 种叫法」，再定七条规则：设置管以后、对话管现在；一项只有一个家（入口可多、名字必须相同）；按意图分组；**首页每行右侧显示当前值**；放宽保护/删除类控件不放首页；**找不到就搜，搜不到就问 AI**；低频项收进「高级」（§4.1）。
- 搜索是「每一页声明自己可被索引的项」的索引表，标题与页面单一来源（`settings/index/spots.dart`；该文档在 §3 的表格里把机制指向 §4.5），并用测试防遗漏。

**我们的问题**
- 设置是 4 组静态页，没有搜索；「本对话」只有 `thinking` / `webSearch` 两个会话级开关（`types.ts:426-429`），模型参数仍是全局一套（`types.ts:212-221`）。

**建议落点**
- 建一张 `settings-index.ts`：`{ id, 标题, 同义词, 页面, 当前值() }`，设置页顶部放搜索框；结果点进去高亮目标行（照 dsh 的「入口同名、同一页」）。
- 每组入口右侧显示当前值（主题、模型、存储路径、回收站条数），不点进去也知道状态。
- 「本对话」增加一节（模型 / 参数 / 记忆挂载 / 能力开关），默认值仍来自设置——即 dsh 的「设置管以后，对话管现在」。

**验收**：输入「深色」「缓存」「Key」三次按键内命中；同名入口打开同一页且高亮一致。

**代价**：低（纯前端索引 + 搜索框）；风险是索引与页面漂移，用一条测试断言「索引里的每个 id 都能打开」。

---

### B1. 记忆条目化：关键词触发 + 预算 + 位置/深度（ST 世界书的「可用子集」）

**对方怎么做**
- 世界书条目字段：主/次关键词与四种逻辑（任一 / 不全 / 都不 / 全）、常驻、扫描深度、大小写、整词、插入位置（角色前/后、示例前后、按深度）、顺序、触发概率、分组权重、粘滞/冷却/延迟、递归（可禁止被递归/只在递归时触发）、关键词可写正则（`public/scripts/world-info.js:131-149`、dsh `docs/design/roleplay-compat.md` §4）。
- 全局预算：默认占上下文 **25%**（`world_info_budget = 25`），可设上限、最少激活条数、递归开关、组评分、角色书优先（`world-info.js:70-81`）。
- dsh-Go 的「记忆书」把它产品化：摘要/导演跑完时**提议**几条值得记的事实（关键词、置顶、过期），用户确认后入库，导出仍是标准世界书（`docs/design/roleplay-agent.md` §5.3）。

**我们的问题**
- 记忆是「整篇对话 top-N」，没有条目、没有预算、没有位置、没有时效；命中两篇长对话就可能吃掉几千 token，且无法解释「为什么引用了它」。

**建议落点**
- 新增独立存储 `memory-entries`（C19 允许：独立库、不改 `db.ts` / `database.json`）：`{ id, keywords[], content, pinned, expiresAt?, priority, depth, order }`。
- 命中规则先做最小集：任一关键词命中 + 常驻条目 + 置顶；预算上限（例如上下文的 15%），按优先级截断；注入 depth 1–2，与 A1 的「尾部策略」一致。
- 条目来源两条：用户手写；摘要/回答后由模型**提议**、用户确认（默认不自动收，避免污染）。

**验收**：命中条目在「记忆来源条」可解释（点开看到条目与关键词）；预算超限时按优先级截断且不静默。

**代价**：中；风险是「条目越攒越脏」，必须有编辑/删除/过期与「只记事实、不记猜测」的写入约束。

---

### B2. 检索片段窗：命中居中、约 240 字、Unicode 安全

**对方怎么做**
- dsh-Go 的 snippet 合同：`snippetChars` 默认 **240**，按 **Unicode 码点**计长；前导空白丢弃、中间空白折叠为一个空格、尾部单空格删除；窗口以第一处命中为中心，`min(matchStart, N−1)` 夹紧；全文 ≤ 上限时直接返回全文，不提前加省略号（`docs/maintenance/search-snippet-window-contract.md`）。
- 测试覆盖：短文本/恰好/超长、cap 1/2/3、命中在首/中/尾、tab/换行/Unicode 空白、中文与 emoji、marker 泄漏。

**我们的问题**
- `excerptFor` 返回「命中消息 + 前后各 2 条」最多 3000 字（`memory.ts:96-134`），卡片里是一大段，扫读成本高，也不保证命中词在可视区。

**建议落点**
- 卡片层用 240 字紧凑窗（命中居中），点开再展开现有的 3000 字上下文；两者共用同一个 `messageIndex` 跳转。
- 长度按码点算（`Array.from` 或 `Intl.Segmenter`），避免 emoji/代理对被截成半个。

**验收**：同样的查询，卡片首屏能看到命中词；emoji 与中文混排不出现乱码或半字。

**代价**：低，纯函数 + 单测。

---

### B3. 流式尾段修补：未闭合标记先闭合，半截结构先不显示

**对方怎么做**
- dsh-Go 的渲染管线：只修补**最后一块**——没闭合的 `**` `*` `~~` `` ` `` 先替它闭合（字从第一个起就是最终样式，不会先露标记再跳）；半截链接先按链接显示但不打开；半截图片/HTML 标签/只有标记的行先不显示；表格等分隔行完整了才出现；流式光标跟在最后一行（`docs/design/rendering.md` §管线与参考表，明确采纳 Vercel Streamdown 的 `remend` 思路）。
- 它明确不采纳「把没闭合的 `$$` 补成公式」，改为显示源码直到闭合——因为半截矩阵会反复跳。

**我们的问题**
- 现行口径是「尾段只追加纯文本，块边界/150ms 才整段重排」（R36/C23）。这是性能取舍，但用户会在两个重排点之间看到 `**`、半截链接、半截表格。

**建议落点**
- 在现有尾段渲染前加一个 `repairStreamingMarkdown(text)`：只处理最后一块的未闭合强调/代码围栏/行内代码；半截链接先输出文本、半截表格等到分隔行再渲染；不改协议、不改存储。
- 与 R36 的节流共存：修补只作用于「尾段纯文本」，整段重排仍按块边界/150ms 执行。
- 可选：流式光标（一个 CSS 伪元素，不新增节点）。

**验收**：生成过程中不出现裸露的 `**`；代码块半截时不会整段变灰；最终态与不加修补时逐字一致。

**代价**：中低；风险是与「半截代码块」的既有裁决 C23 表述冲突，需要在 ADR 里改成「尾段允许无结构，但必须先修补未闭合标记」。

---

### B4. 斜杠命令（/compact /export /model /new /search）

**对方怎么做**
- dsh-Go：输入 `/` 打开指令列表，`/compact` 压缩以上对话、`/export` 打包 ZIP、`/model` 换模型、`/new` 新对话、`/goal` 长期目标（`docs/guide/zh/01-chat.md` §指令）。
- SillyTavern 有一套完整 STscript（`public/scripts/slash-commands.js`，288 KB），能力面太大；对我们只需要「动作快捷方式」，不需要脚本语言。

**我们的问题**：所有动作都要点按钮/进弹层，键盘用户效率低；也没有「手动压缩」入口。

**建议落点**：`composer` 内识别 `/` 开头且命中白名单的输入，执行既有动作（不新增业务逻辑）；未知命令提示「可用命令」列表，不发送给模型。

**验收**：`/compact` 触发 A2 的摘要；`/export` 走现有导出；`/model` 打开现有切换器。

**代价**：低。

---

### B5. 未引用附件/缩略图清理（Data Maid 式）

**对方怎么做**
- SillyTavern 的 Data Maid 按类别列出可清理项：未关联消息/数据库的文件、未关联消息的图片、已删除角色的聊天文件、已删除群组的聊天文件、缺失角色的头像缩略图、缺失背景的缩略图；每类都写清后果（「会删除手动上传的文件！」），再由用户确认（`public/scripts/data-maid.js:15-50`）。

**我们的问题**
- **2026-11-20 校正**：此前本节误写为「缺失」。实际已有基础版：设置「数据与安全」的「清理未引用图片」会先算出未被任何对话引用的 key 数量，弹确认框写明条数与不可恢复，再执行删除（`src/web/v4/main.ts:4074-4097`，`confirmAction` + `purgeUnreferencedAttachments`）。缺口不在「有没有」，而在「粒度」：只报条数，不报占用字节；只有图片一类，不区分附件文件/缩略图；清理前不留可导出的清单。
- 附件以 `key` 存在 `UniversalAttachment`（`types.ts:40-58`），图片 blob 在独立 IndexedDB（`db.ts`）；删对话/导入覆盖后可能留下不再被引用的 blob，长期只增不减。

**建议落点（降级为增强，不是新建）**：在现有清理入口上补三类信息——每类条数、合计占用字节、可复制的清单；仍遵守「先列清单再确认」的硬规则，只清「未被任何对话引用」的 key，不碰回收站对话所引用者。

**验收**：清理前后引用完整性校验通过；被回收站对话引用的附件不被删；确认框里能看到条数与字节数。

**代价**：低；风险低（可先只读盘点，不做删除）。

---

### B6. 对话级参数快照（「设置管以后，对话管现在」）

**对方怎么做**
- dsh-Go 规则 1：默认值在设置，当前对话的值在对话里改；模型是例外（上次选的模型即新对话默认），但要在设置里写明（`settings-ia.md` §4.1）。
- SillyTavern 的 `chat_metadata` 允许每个对话覆盖 scenario / system prompt / 作者注释 / 绑定的世界书（`docs/design/roleplay-compat.md` §7），即「同一套预设，按对话微调」。

**我们的问题**：模型参数（温度/Top P/最大输出/上下文）是全局一套（`types.ts:212-221`），换一个用途的对话要来回改设置。

**建议落点**：`UniversalConversation` 增加可选 `params?: ModelParameters` 与 `providerId?: string`；「本对话」弹层可改，默认继承设置；列表不显示，只在对话头部显示一行「本对话参数已覆盖」。

**验收**：同一账号两段对话可用不同温度；关掉覆盖后回到全局值。

**代价**：中低；风险是用户不理解「继承 vs 覆盖」，用一行说明 + 「恢复默认」。

---

### B7. 截断续写（finish_reason=length → 继续生成）

**对方怎么做**
- SillyTavern 的 DeepSeek 源固定走 `https://api.deepseek.com/beta`，无工具且最后一条是 assistant 时加 `prefix: true` 做前缀续写，「接着写」就用这条路径（`src/endpoints/backends/chat-completions.js:86`、`:1119`；`docs/design/roleplay-compat.md` §3.4）。
- dsh-Go 的 `/compact`、`continue_prefill` 是可配置行为，默认不伪造续写（`roleplay-compat.md` §3.3 第 11 条）。

**我们的问题**：流式解析不读 `finish_reason`（`api.ts` 全文无该字段），长回答被截断时用户只看到「突然结束」，没有继续按钮。

**建议落点**：解析 `finish_reason`；为 `length` 时在消息下方显示「继续生成」，点击后用 beta 端点 + 最后一条 assistant 带 `prefix: true` 续写（仅 DeepSeek 官方地址）；非官方提供商退化为「请接着上文继续」的普通请求，并在 UI 注明差异。

**验收**：截断可见、继续后拼接无重复；停止/失败不误触发。

**代价**：中；风险是新端点（beta）与现有 `baseUrl` 拼接规则，需在 provider 层做能力判断。

---

### C 级：记录在案，本期不做

| 项 | 对方证据 | 为什么不做 |
|---|---|---|
| 消息树（nodes + 兄弟节点 + leaf 指针 + 节点级状态增量） | dsh `docs/design/roleplay.md` §5.2；`nodes` / `node_states` 表 | 我们的存储是「整份 `database.json` + 全量内存」（`docs/research/ai-search-and-performance.md` §1.1），改成树要动存储与所有分支/导出的语义，收益（换回答/切分支状态回退）目前用 `alternatives + parentSessionId` 已覆盖大半 |
| 会话归档 / 文件夹 / 「全部功能」目录 | dsh `docs/guide/zh/01-chat.md`、`docs/guide/zh/14-all-features.md` | 我们的列表已有置顶/分类/回收站；归档与文件夹是增量便利，不解决核心问题 |
| 分享卡 / 端到端加密分享链接 | dsh `docs/design/share-links.md` | 需要云端 Worker 与中转，直接违反 §6「不做云端中转、Key 只在本机」 |
| 双语 i18n 流水线 | dsh `docs/i18n-*.md`、`l10n/parts/*.arb` | 我们是中文单语产品；引入 ARB + 生成器会拖慢单文件构建 |
| 精确 tokenizer 计数 | ST `src/tokenizers/*.model`、`public/scripts/tokenizers.js` | DeepSeek 未公开分词器；我们的估算是为预算服务，真实用量以 API 返回为准（A1 落地后更准） |
| 完整提示词分段管理器（顺序/角色/深度/触发条件） | ST `public/scripts/PromptManager.js:32-193`（默认 depth 4、order 100） | 我们的「提示词模板」是单段 System Prompt；完整分段器是给角色卡生态用的，学习成本高于收益。可等 B1 记忆条目稳定后再评估 |

---

## 4. 明确不采纳（与产品边界冲突，写清楚免得反复讨论）

1. **向量检索 / embeddings**：ST 的 vectors 扩展默认 `message_chunk_size 400`、`score_threshold 0.25`、文件块 5000/2 条（`public/scripts/extensions/vectors/index.js:82-114`），效果确实好；但 R30/C18 与 §6 明确「不做向量检索、不做语义记忆」，且 DeepSeek 不提供 embeddings。**只借「分块 + 阈值 + 取几条」的思想，不引入模型。**
2. **角色卡 / 世界书全量 / 群聊 / 正则显示流水线 / JS 扩展沙箱**：这些是 ST 的生态底座（`docs/design/roleplay-compat.md` 全篇），与「本地对话档案」定位无关；搬进来会把单文件产物变成插件宿主。
3. **插件市场 / 原生插件协议**：dsh-Go 的 `native-plugins*.md`、`sdk/plugin-kit` 很完整，但我们的约束是「单文件产物、不引第三方 UI 框架、不加 Rust command」，托管插件会破坏这三条。
4. **云端分享链接**：同上，违反「不经过任何中转服务」。
5. **直接复制 AGPL 代码**：见 §5。

---

## 5. 许可提醒（必须先处理，再谈复用）

- dsh-Go 与 SillyTavern **都是 AGPL-3.0**（dsh 的 `sdk/`、`examples/` 为 MIT）。dsh-Go 能大量复用 ST 实现，是因为它自己也选了 AGPL，属于同许可兼容；**这不构成我们可以照抄的先例**。
- 本仓库当前**没有 LICENSE 文件**。在这个状态下把任何 AGPL 源码片段并进来，分发时的许可义务会变得不可控。
- 建议：本报告列的都是「做法、参数、交互」，实现全部独立写；若将来确要复用 ST 的某个模块（例如显示流水线），先补 LICENSE 决策与第三方声明（对齐 `docs/third-party-assets.md` 的现有做法），再动代码。

---

## 6. 建议的落地顺序（三批，按「先省钱、再省事、最后加能力」）

| 批次 | 内容 | 改动面 | 预估 | 验收指标 |
|---|---|---|---|---|
| **第 1 批（1–2 天）** | A1 缓存字段 + 记忆注入位置；A4 设置搜索索引；B2 卡片 240 字片段 | `api.ts` / `types.ts` / `composer.ts` / `memory.ts` / 设置页 | 小 | 同会话第 3 轮起缓存命中 ≥ 60%；设置搜索三键命中；片段命中词可见 |

> **第 1 批状态（2026-11-20）：已落地，未提交。** A1 的记忆改为并入当轮 user 正文（不是插在末尾的 system，否则下一轮前缀仍错位）；A1/A2 的缓存字段解析、设置页命中率与等价节省、消息脚注已接上；A4 的 15 条设置索引 + 搜索框已接上；B2 的 240 码点卡片片段已接上。测试 `request-context` / `usage-cache` / `memory-snippet` / `settings-index` 共 38 条，全量 402 条通过；`lint:css`、`build:web` 通过。
| **第 2 批（3–5 天）** | A2 滚动摘要 + `/compact`；A3 队列/插话；B5 附件盘点（先只读）；B4 斜杠命令 | 新 `summary.ts`；`composer.ts` 队列；`settings` 数据页 | 中 | 25 轮后仍能答出早期约定；队列不丢消息；盘点清单准确 |

> **第 2 批状态（2026-11-20）：已落地，未提交。** 03 滚动摘要（对话级 `summaries`、锚点消息 id、最近 6 条不动、自动开关 + 手动 `/compact`、分支映射）；06 斜杠命令（`/compact /export /model /new /search`，未知命令只提示）；07 生成中排队（Enter 排队、Ctrl+Enter 插话、停止后续跑、8 条纯函数测试）；08 附件盘点（图片/文档分类、合计字节、可复制清单）。测试 33 条，全量 457 条通过。
| **第 3 批（1–2 周）** | B1 记忆条目 + 预算/位置；B3 流式尾段修补；B6 对话级参数；B7 截断续写 | 新独立存储；渲染尾段；对话头部 | 中大 | 条目命中可解释；尾段无裸露标记；截断可继续 |

**不建议并进第 1 批的**：任何存储 schema 变更（B1/B6）、任何新端点（B7）——先把「不改结构的省钱项」做完并量化，再决定是否值得为记忆条目动存储。

---

## 7. 争议点与反例（写给自己看的）

| 判断 | 反例 / 代价 | 处理 |
|---|---|---|
| 记忆放尾部更省缓存 | 模型对「最近的 system」注意力更强，可能比以前更爱引用记忆，也可能过度引用 | 用 `memoryRefs` 点击率与「无关引用」抽样对比；不行就退回「稳定 system + 只把变化的摘要放尾部」 |
| 摘要能代替长历史 | 摘要会丢细节，尤其是数字、约定、否定句 | 保留原文可展开；摘要只作「导航」，回答需要细节时仍能点回原消息 |
| 插话/排队是标配 | 状态机与落库顺序复杂，容易出「停止后多发一条」 | 用单一 `runId` + 队列项状态（待发/已发/撤回）收敛；先只做「排队 + 停止后续跑」，插话第二步 |
| ST 世界书参数很成熟 | 参数太多，用户不会调 | 只暴露「预算 %、是否常驻、插入深度」三个；其余用默认 |
| 流式修补提升观感 | 与 R36「尾段纯文本」的既有裁决冲突，且修补本身耗 CPU | 只修最后一块，单测保证「修补前后最终文本一致」；性能回归用现有 150ms 节流观测 |

---

## 8. 来源清单

**dsh-Go（解压目录 `E:\anzhuang\_study\dsh-Go-main`）**
- `README.md`、`AGENTS.md`、`docs/architecture.md`（仓库地图、状态所有权、聊天流式性能契约）
- `docs/design/roleplay.md` §5.2（消息树 / 节点状态 / 摘要 / FTS）、§7（价格与缓存）
- `docs/design/roleplay-compat.md` §3.3–3.5（提示词组装、DeepSeek 后处理、缓存排序）、§4（世界书）、§7（聊天记录/分支）
- `docs/design/roleplay-agent.md` §5（三层记忆）
- `docs/design/settings-ia.md` §3、§4.1、§4.5（设置信息架构与搜索）
- `docs/design/rendering.md`（流式尾段修补）
- `docs/maintenance/search-snippet-window-contract.md`（240 字片段窗、码点计数）
- `docs/guide/zh/01-chat.md`（插话/排队/停止、`/compact` 等指令）
- 代码：`docs/` 为文档；文中引用的 dsh 代码路径均来自其 `docs/architecture.md` 的目录表，未逐行核对实现（本轮以文档为准）。

**SillyTavern（解压目录 `E:\anzhuang\_study\SillyTavern-release`）**
- `public/scripts/world-info.js:70-81`（世界书全局默认：budget 25%、min activations、recursive、case/whole-word、group scoring）、`:131-149`（条目字段）、`:251-290`（扫描深度上限）
- `public/scripts/extensions/memory/index.js:108-138`（摘要默认：interval 10、200 words、depth 2、system）、`:541-620`（触发条件与上下文变化守卫）
- `public/scripts/extensions/vectors/index.js:82-114`（分块与阈值默认）
- `public/scripts/PromptManager.js:32-33`（DEFAULT_DEPTH 4 / DEFAULT_ORDER 100）、`:127-193`（注入位置/深度/顺序字段）
- `public/scripts/power-user.js:82`（默认上下文 8192）、`:119`（token padding 64）
- `public/scripts/bookmarks.js:187-248`（`createBranch`：复制前缀 + `main_chat` + `extra.branches`）、`:452`（`branchChat`）
- `public/scripts/data-maid.js:15-50`（未引用文件/图片/缩略图清理类别）
- `src/endpoints/backends/chat-completions.js:86`、`:1119`（DeepSeek beta 端点与 `prefix: true`）

**一手外部来源**
- DeepSeek Context Caching：https://api-docs.deepseek.com/guides/kv_cache （前缀单元、`prompt_cache_hit_tokens` / `prompt_cache_miss_tokens`）
- DeepSeek Models & Pricing：https://api-docs.deepseek.com/quick_start/pricing （flash 命中 $0.006 / 未命中 $0.30，高峰；低谷减半）

**本项目基线**
- `REQUIREMENTS.md` R26–R37、C16–C24；`GLOSSARY.md`（流式尾段/整段重排/记忆来源条/消息窗口）
- `docs/research/ai-search-and-performance.md` §1.1（整份 JSON + 全量内存）
- `src/web/v4/`：`api.ts`、`memory.ts`、`composer.ts`、`fork.ts`、`types.ts`、`chat-area.ts`、`main.ts`（行号见正文）
