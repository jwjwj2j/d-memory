# dsh-Go 与 SillyTavern 第二轮调研：还没学到的部分

> 日期：2026-11-20 ｜ 对象：`dsh-Go-main`、`SillyTavern-release`
> 目的：在第一轮报告之后，补查「DeepSeek 的结束与错误语义、模型能力、搜索一致性、Unicode 预算、附件生命周期、输入队列、长回合可靠性」。
> 方法：只读两个项目的文档与源码，对照本仓库 `src/web/v4/` 当前实现；每条结论带证据。两个项目都是 AGPL-3.0，本报告只记做法与参数，不复制代码。
>
> **落地状态（2026-11-20 15:50）**：第一批 5 项、第二批「流式草稿恢复 + 截断续写」已落到代码。第 2 项（模型能力矩阵与思考来源）留待下一批；第 7 项的完整后台执行仍不做，只做了本地草稿恢复。

---

## 0. 一句话结论

第一轮最值钱的三件事 **已经在本仓库落地**，第二轮不该重复做；真正还缺的是「失败与结束要可解释、长对话要可续、输入不能被生成锁死」这三类基础能力。

- 已落地：缓存字段与命中率、记忆并入最后一条 user、设置搜索、240 码点片段。
- 新发现（按收益排序）：
  1. **DeepSeek 的 `refusal` / `content_filter` / `length` / 无名 SSE error / 空答复** 目前都没有分支；空答复还会被写成「（模型没有返回内容）」并当成成功回合落库。
  2. **模型能力仍是全局一套**，没有 per-model 的上下文、最大输出、识图、思考档位；ST 的推理来源与手动编辑也没有对应物。
  3. **搜索摘要缓存没有数据版本**：新增/导入消息后，同一 query 仍复用旧摘要。
  4. **摘要与引用的截断边界**：dsh 已把 UTF-16 代理对、码点、精确字节写成合同；我们仍有若干 `slice` 直接截断。
  5. **附件只报条数，不报类别与字节**；清理前没有可导出的清单。
  6. **生成时输入框被 `disabled`**；没有排队/插话，也没有「引用追问」。
  7. **流式回答只在结束时落库**；应用被杀会丢当前回答，恢复语义没有定义。

---

## 1. 现状复核：第一轮报告已过期的部分

第一轮报告写于本轮改动之前，下面三项现在已经不是待办：

| 第一轮项 | 当前证据 | 结论 |
|---|---|---|
| A1 缓存字段 + 记忆尾部注入 | `types.ts:19-27` 有 `cacheHitTokens/cacheMissTokens`；`api.ts:284-311` 解析 `prompt_cache_hit_tokens`；`usage.ts:15-66` 算命中率与等价节省；`request-context.ts:59-68` 把记忆并入本次 user；`main.ts:3429` 设置页显示命中率 | 已落地，剩余只缺「低命中率解释」与「digest 位置是否打碎前缀」的复核 |
| A4 设置搜索 | `settings-index.ts` 有索引与 `searchSettings`；`main.ts:108` 导入、`:3353` 键盘处理 | 已落地 |
| B2 240 码点片段 | `memory.ts:97` `CARD_SNIPPET_CODE_POINTS = 240`；`:103-134` `compactSnippet`；`types.ts:10` `cardSnippet`；`main.ts:1442` 优先用 `cardSnippet` | 已落地 |

第一轮仍未做、且本轮确认仍有价值的：

| 项 | 现状证据 | 本轮判断 |
|---|---|---|
| A2 滚动摘要 | **已落地**：`summary.ts` 的 `SUMMARY_KEEP_RECENT=6`、`planSummary`、`applySummary`；`types.ts:223` 有 `summaries`；`composer.ts:1436-1452` 触发与落库，`:1643` 注入 | 复核即可，不重做 |
| A3 排队/插话 | **已落地**：`queue.ts` 的 `enqueueSend/dequeueSend/promoteQueuedSend`；`TabState.queue`；`composer.ts:1323` `sendOrQueue`、`:1356` `interruptWithMessage`；`main.ts:5112` 接线 | 复核即可，不重做 |
| B1 记忆条目 | `memory.ts:166-247` 文档级 top-N；无条目、无预算、无时效 | 做，第三批 |
| B3 流式尾段修补 | `stream-render.ts:26-53` 只决定「尾段纯文本 / 整段重排」，不修补未闭合标记 | 做，第三批 |
| B4 斜杠命令 | **已落地**：`slash-commands.ts` 白名单；`composer.ts:1483` 解析与执行 | 复核即可，不重做 |
| B5 附件清理 | `main.ts` 已有「清理未引用图片」，但只报条数、不报字节/类别 | 降级为增强，第一批只读盘点 |
| B6 对话级参数 | `types.ts:212-221` 全局 `ModelParameters`；对话只有 `thinking/webSearch` | 做，第三批 |
| B7 截断续写 | `api.ts` 已能读 `finishReason`（本轮新增）；还没有「继续生成」入口 | 先显示截断，后续再接 continue |

---

## 2. R1：DeepSeek 的「结束」不是只有 stop

### 对方怎么做

- `dsh-Go/docs/maintenance/deepseek-refusal-contract.md:5-11`：Anthropic 兼容接口会在 `message_delta.stop_reason` 合法返回 `refusal`；正确做法是把它当「结束」，错误码 `REFUSAL`，先发最终 usage 再发 finish；已流出文字不撤回，也不当成功；默认重试码不含 `REFUSAL`。
- `dsh-Go/docs/maintenance/deepseek-unnamed-stream-error-contract.md:5-11`：HTTP 200 的 SSE 里可能出现「无 event 名、无顶层 `type`、只带 `error.message`」的 data 帧（等生成开始超时）；要在 type 校验前交给 `providerError`，默认 `SERVER`，保留原始文字，仍然抛错、不产生成功块。
- `dsh-Go/docs/maintenance/web-empty-reply-notice-contract.md:11-25`：回合 completed、`answerAnchorSeq=null`、`messageCount=0` 时，必须显示「本轮已结束，但没有可显示的答复」；只返回 reasoning、空白 text 不算答复；已有正文/媒体、运行中、错误、中止、达上限的呈现不变。
- `dsh-Go/docs/design/roleplay-roadmap.md:38`：402 与 400 分开报；`finish_reason` 为 `length` 或 `content_filter` 要带给 App；还没收到内容前可自动重试；截断时给「接着写」。

### 我们的现状

- `api.ts:579-618` 的 `parseStreamEvent` 只读 `choices[0].delta` 与 `finish_reason`，`finished` 只认 `stop/length`；`refusal`、`content_filter` 没有任何分支。
- `api.ts:793-837` 的流循环只处理 `data:` 行；无 `choices` 的帧被 `try/catch` 静默忽略，服务端 `error.message` 会丢。
- `composer.ts:1426-1432` 在空回答时写入「（模型没有返回内容）」，并照常落库、刷新、清错误，等于把「没有答复」伪装成成功。
- `main.ts:2548-2549` 的「重说」遇到空回答直接抛「模型没有返回内容」，还原旧版，不给「本轮已结束」提示。

### 建议

做一张终止状态表，先落到解析层与渲染层，不新增端点：

| 结束形态 | 解析 | 界面 | 是否落库 |
|---|---|---|---|
| `stop` + 有正文 | 正常结束 | 正常 | 是 |
| `stop` + 只有 reasoning/空白 | `empty` | 「本轮已结束，但没有可显示的答复」 | 保留思考，正文为空 |
| `length` | `length` | 「输出达到上限，回答可能不完整」；后续接「继续生成」 | 是 |
| `refusal` | `refusal` | 「服务方拒绝了本次请求；已生成的部分保留」 | 有正文才保留 |
| `content_filter` | `content_filter` | 「内容被安全过滤；已生成的部分保留」 | 有正文才保留 |
| 无名 `error.message` | 抛 `ApiError(0, message)` | 原样显示服务端文字 | 否 |
| 402 / 400 | 分别文案 | 402 余额不足、400 请求参数/模型不对 | 否 |

**验收**：用假 SSE 帧矩阵跑 7 种形态，各自进入正确状态；401/402/400 文案不串；空答复不再出现「（模型没有返回内容）」的成功消息。

---

## 3. R2：模型能力矩阵与思考来源

### 对方怎么做

- `dsh-Go/docs/guide/zh/02-models.md:43-60`：自定义渠道按模型配置上下文（默认 256K，可选 32K–1M）、最大输出（默认 32K）、输入类型（文本 / 文本+图片）、思考开关与档位；`02-models.md:19-25` 还规定「新对话默认=上次选择」「设置页编辑不切换当前对话」。
- `SillyTavern/public/scripts/reasoning.js:57-62`：`ReasoningType = model/parsed/manual/edited`；`:112-168` 按来源抽 `reasoning_content` / `reasoning` / Gemini thought parts / Claude thinking；`:179-215` 处理加密 thought signature，供多轮回传。
- `SillyTavern/public/scripts/openai.js:3249-3302`：DeepSeek 只累积 `delta.reasoning_content` 到消息里，不额外做能力判断。

### 我们的现状

- `types.ts:212-221` 的 `ModelParameters` 是全局一套；`api.ts:731-751` 只按官方地址决定是否发 `thinking: {type:"enabled"}`，没有 per-model 的上下文/输出/识图/档位。
- `api.ts:611` 读 `reasoning_content`，`chat-area.ts:379-384` 只做展示；没有「手动编辑思考」「是否把思考回传」。
- 我们现在没有能力矩阵，所以「模型能不能看图」「上下文多大」只能靠设置里手动填，容易配错。

### 建议

不急着做完整模型库，先做一个**最小 ModelProfile**（只为预算和能力判断服务）：

```
{ contextTokens, maxOutputTokens, supportsVision, thinkingLevels?: string[] }
```

- 来源：官方 DeepSeek 用内置默认；自定义渠道允许手填，留空回退全局。
- 用途：`contextTokens` 用于压缩预算；`supportsVision` 用于附件按钮是否允许发图；`thinkingLevels` 只做下拉，不改变请求结构。
- 不做「按模型自动拉取能力」的远程调用，避免多一个网络依赖。

**验收**：同一账号两段对话可分别用不同上下文预算；关闭识图的模型不出现发图入口；思考档位切换后请求体差异可断言。

---

## 4. R3：搜索摘要的数据一致性

### 对方怎么做

- `dsh-Go/docs/maintenance/session-search-live-fingerprint-contract.md:9-13`：以完整快照数组为 WeakMap 弱 key，缓存 SHA256 指纹；append / 新 Session / 恢复得到不同快照必然重算；指纹相同才复用搜索文档；权限、删除、代际检查不能跳过。
- `SillyTavern/public/scripts/setting-search.js` 只是对已渲染设置块做 `highlighted` class，没有索引；我们的 `settings-index.ts` 已走「每页声明可索引项」的结构化路线，这一点不用再学 ST。

### 我们的现状

- `main.ts:1431` 摘要缓存键是 `${query}|${searchFilterSignature}`；`:1495-1509` 命中旧键直接复用。
- `searchSummaryDirty` 只在筛选变化/重置时置位（`main.ts:1383`、`:1395`），**新增、导入、删除对话不会让它变脏**。
- 结果是：同一 query 下，数据变了仍显示旧摘要，且没有任何「可能过期」提示。

### 建议

给缓存键加一个轻量数据版本：`conversations.length + max(updatedAt)`（不需要 hash 全库），并在数据变化时打「摘要可能已过期」标记，用户点「重新总结」才付费。不要每次数据变化都自动重算，避免后台烧 token。

**验收**：新增一条消息后，同一 query 的旧摘要显示过期提示；点刷新后摘要包含新消息；切标签不重复请求。

---

## 5. R4：摘要、引用与截断的 Unicode / 字节边界

### 对方怎么做

- `dsh-Go/docs/maintenance/context-summary-unicode-contract.md:5`：120 个 UTF-16 单元预算；截断点落在 high/low surrogate pair 中间时向前退一单位，不输出半个字符；短于预算逐字返回，超过才加省略号。
- `dsh-Go/docs/maintenance/tool-result-codepoint-count-contract.md:5-7`：码点计数从 UTF-16 长度减去相邻代理对数；组合字符与 ZWJ 仍按多个码点，不做字素计数，不归一化。
- `dsh-Go/docs/maintenance/reference-retention-size-contract.md:7-9`：引用裁剪用精确 renderedBytes（TagSafe JSON 的 UTF-8 字节数），每删一项扣其 JSON 字节与逗号；newest 必留、删除前至少两项。

### 我们的现状

- `api.ts:65-70` `clipTextToTokens` 用 `text.slice(0, size)`，可能切在代理对中间；`:88` 的 digest 行截断同样是 `slice`。
- `attached-files.ts:21` 文档超限时 `normalized.slice(0, limit)`；`source-card.ts:24` 标题 `source.slice(0, max)`；`export.ts:446` 消息预览 `slice(0, limit)`；`fetch-page.ts:46` 网页正文 `slice(0, max)`。
- `memory.ts:120-131` 已经按码点处理，说明仓库里已有正确范式，只是没有共享。

### 建议

抽一个 `text-boundary.ts`：

- `safeCutIndex(text, index)`：如果 `index-1` 是 high surrogate 且 `index` 是 low surrogate，退一；
- `truncateByCodePoints(text, max)`：按码点裁，超限加 `…`；
- `codePointLength(text)`：UTF-16 长度减相邻代理对数，不建中间数组。

先替换 `api.ts`、`attached-files.ts`、`source-card.ts`、`export.ts`、`fetch-page.ts`；`memory.ts` 已有逻辑改为复用同一 helper，避免两套口径。

**验收**：中文、emoji、组合字符、恰好边界、全 emoji 五组单测；截断结果与「按码点完整截断」逐字一致，不出现半个字符。

---

## 6. R5：附件生命周期与错误归属

### 对方怎么做

- `dsh-Go/docs/maintenance/attachment-staging-error-contract.md:3-7`：目录准备、临时路径生成、open/write 失败都归到同一个 `AttachmentError`；临时路径尚未生成时不执行清理，避免掩盖目录失败；保留真实 cause，不新增错误码。
- `SillyTavern/public/scripts/data-maid.js:15-50`：按类别列出未关联消息/数据库的文件、未关联消息的图片、已删除角色的聊天文件、缺失角色的头像缩略图等；每类写清后果，再让用户确认。

### 我们的现状

- `types.ts:54-58` 附件以 `key` 挂在消息上，blob 在独立 IndexedDB；`main.ts` 已有「清理未引用图片」的基础版，确认框只写条数，不写字节与类别。
- 导入覆盖、删对话、删除单条消息后可能留下未被引用的 key；回收站对话仍引用的附件不应被清。

### 建议

第一批只做**只读盘点**：设置 → 数据 → 「扫描未引用附件」，列出三类：

1. 未被任何对话引用；
2. 只被回收站对话引用（默认不清）；
3. 记录存在但 blob 缺失（只报，不删）。

每类给条数、字节、可复制清单；删除仍走现有确认，且只清第 1 类。

**验收**：清理前后引用完整性校验通过；回收站引用不被删；确认框能看到条数与字节。

---

## 7. R6：输入队列、插话与引用追问

### 对方怎么做

- `dsh-Go/docs/official-parity.md:16`：输入框支持**排队发送、插话**，长按发送键选择「排队 / 插话」。
- `dsh-Go/docs/official-parity.md:117-118`：App 自有「重新回答（在新对话中重新生成，原对话不变）」与「引用追问」；引用追问把引文放在输入框上方，以引用块发出，支持长按回复引用、选中文字引用。
- `dsh-Go/docs/design/roleplay-roadmap.md:43`：离开对话页后回合继续，回来能接上；`:53-60` 还提到「思考计时、超过 20 秒可跳过思考」「往上翻时回复写完不跳到底部」。

### 我们的现状

- `composer.ts:388-402`：`input.disabled = streaming`，发送键被替换成停止；没有队列。
- 没有「引用追问」：消息操作条只有朗读/复制/重说/分支/多选/删除（`chat-area.ts:418-427`）。
- 切标签不会中止（`main.ts` 未在 `setActiveTab` 里 abort），但关闭标签会（`:1594`）；应用被杀会丢当前回答。

### 建议

先做「引用追问」（低风险、不改状态机）：选中正文 → 输入框上方出现引用块 → 发送时作为 `> 引文` 前缀连同问题一起写入用户消息；记忆来源仍按原消息的 `memoryRefs` 保留。再做队列（`TabState.queue`，草稿级），停止后自动续跑。

**验收**：引用块发送后原文不被改写；队列三条不产生两条 assistant；停止后队列自动开始下一轮。

---

## 8. R7：长回合可靠性

### 对方怎么做

- `dsh-Go/docs/design/background-execution.md`：保活、后台执行、断线重连、恢复引擎、继续对话是五件事；不能拿通知/Live Activity 证明任务仍在跑。
- `dsh-Go/docs/design/roleplay-roadmap.md:42`：流式时只写正文、间隔 500ms 落盘，检视数据和全文索引等结束再写。
- `dsh-Go/docs/official-parity.md:43`、`:54`：后台任务可停止/查看；会话有归档/未读。

### 我们的现状

- `composer.ts:1437-1438` 只在流结束后 `putConversation`；流式期间不落库。
- 切标签不 abort，但应用被杀/刷新会丢当前回答；没有「未完成回答」的恢复语义。
- 我们没有后台任务/保活概念，这一项的收益主要在「手机切后台/杀进程」场景。

### 建议

先做「流式草稿」而不是完整后台执行：

- 流式开始写一条 `draft`（对话 id + assistant message id + 已生成正文 + 更新时间），每 1s 或每 200 字节流落盘；
- 正常结束删除 draft；
- 启动时若发现 draft 超过 30s 未更新，标为「已中断」，提供「重试 / 丢弃」，不冒充成功。

**验收**：生成中杀进程，重开能看到「上次生成已中断」与已有正文；正常结束不残留 draft。

---

## 9. 明确不学

| 项 | 证据 | 原因 |
|---|---|---|
| 向量 / embeddings | ST `extensions/vectors/index.js:82-114`；dsh `roleplay-agent.md:189` 也只作为可选 | 我们的产品边界是本地 TF-IDF；引入向量要新服务与新存储 |
| 角色卡 / 世界书全量 / 群聊 / 正则渲染 / JS 沙箱 | ST 生态底座；dsh `roleplay-compat.md` | 会把单文件产物变成插件宿主 |
| 插件市场 / 原生插件协议 | dsh `official-parity.md:87-92` | 破坏「单文件、不引第三方 UI、不加 Rust command」 |
| 云端分享链接 / 端到端加密 | dsh `share-links.md` | 需要云端中转，违反本地优先 |
| 完整 STscript | `public/scripts/slash-commands.js` 288 KB | 只需要动作快捷方式，不需要脚本语言 |
| 服务端请求压缩 | ST `request-compression.js` | 是 gzip 请求体，与上下文压缩不是同一件事 |

---

## 10. 许可

- dsh-Go 与 SillyTavern 都是 **AGPL-3.0**；本仓库当前没有 `LICENSE` 文件。
- 本报告的所有条目只写「做法、参数、交互」，实现必须独立编写；不把 AGPL 源码片段并入本仓库。
- 若将来要复用某个模块，先补 LICENSE 决策与第三方声明，再动代码。

---

## 11. 建议的三批落地

| 批次 | 内容 | 是否动存储 | 验收重点 |
|---|---|---|---|
| 第一批 | DeepSeek 终止/错误状态机；搜索摘要数据版本；引用追问；只读附件盘点；Unicode 截断 helper | 只加可选字段/不加主结构 | 7 种结束形态矩阵；摘要过期提示；引用块发送；emoji 边界 |
| 第二批 | **A2/A3/B4 已在仓库，只做复核与补缺**；补「插话」入口（若确认需要）；未引用附件清理 | 不加主结构 | 25 轮回忆；队列停止续跑；命令命中既有动作 |
| 第三批 | 记忆条目；截断续写；流式尾段修补；长回合草稿恢复；对话级参数 | 新独立库/新端点/可选对话字段 | 条目命中可解释；length 续写不重复；杀进程可恢复 |

第一批的目标不是「功能更多」，而是**让失败、结束、空答复都能被解释**；这是当前最影响信任的缺口。
