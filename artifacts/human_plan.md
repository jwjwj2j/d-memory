# 第二轮学习与功能落地（第一、二批）——执行说明

面向：工程师
章节：设计、测试

---

## 0. 适用机制（必读）

本文中的「问题机制」指的是：任务开始前若存在**只有用户能决定、且会实质影响范围、验收或交付**的信息缺口，执行方必须先提出明确问题并等待回答，不自行猜测或默认。

该机制**同时适用于普通对话与计划模式**：普通对话里可以直接用自然语言追问；计划模式下同样必须先问清再提交计划，不得因为「已经在计划模式」而跳过提问，也不得把未回答的问题当成默认同意。反过来，用户已经明确回答过的内容不重复问；可以直接从对话、附件和工作区查到的信息，也不拿来当问题拖延执行。

---

## 1. 批准范围

本轮只做第二批调研中「不改主存储结构、先改善信任与可解释性」的五项：

1. DeepSeek 终止与错误状态机。
2. 搜索摘要的数据版本。
3. 引用追问。
4. 未引用附件只读盘点。
5. Unicode 安全截断 helper。

非目标：滚动摘要、记忆条目、模型能力矩阵、向量检索、插件市场、云端中转；不复制 AGPL 源码；不打包、不改版本号。

---

## 2. 设计

### 2.1 DeepSeek 终止与错误状态机

**问题**：流式协议里 `finish_reason`、顶层 `error.message`、空答复原本都被压成同一种「成功」，界面只能显示「（模型没有返回内容）」，用户无法区分拒答、过滤、截断和网络错误。

**设计**：

- `api.ts` 增加 `normalizeFinishReason()`，把 `stop`、`length`、`refusal`、`content_filter` 归一；未知原因保留原字符串，不猜成 `stop`。
- `parseStreamEvent()` 同时读取 OpenAI 风格 `choices[0].finish_reason` 与 Anthropic 风格顶层 `stop_reason`；`end_turn` 映射为 `stop`，`max_tokens` 映射为 `length`。
- 顶层无名错误帧（只有 `error.message`、没有标准错误码）抛 `ApiError(0, 原始文字)`，保留服务方原文；内层 `try/catch` 不再吞掉它。
- `StreamChatResult` 返回 `finishReason`。`UniversalMessage` 增加可选 `terminal?: "length" | "refusal" | "content_filter" | "empty"`；旧记录没有这个字段，行为不变。
- 空正文不再写入「（模型没有返回内容）」；`content` 保留模型实际返回的空串，`terminal` 记录原因。有 `thinking` 时保留思考块。
- `chat-area.ts` 在正文下方渲染 `.message-terminal-notice`，四种文案分别对应空答复、拒答、内容过滤、输出截断。
- 重说路径也读取 `finishReason`：空正文不抛普通错误，保留上一版并提示；`length` 明确提示回答被截断。
- `apiErrorText` 把 400 与 402 分开报，400 不再误报成余额不足。

**边界**：`refusal` 与 `content_filter` 都表示本轮已终止，但文案不同；`length` 保留已生成内容，不丢半截回答。

### 2.2 搜索摘要的数据版本

**问题**：摘要缓存键原来只有 `query + 筛选条件`。对话新增、删除或编辑后，query 没变，旧摘要仍会命中，用户看到的是过期结论。

**设计**：

- `search-summary.ts` 增加 `conversationRevision()`，返回 `条数:max(updatedAt):消息总数`。
- `TabState` 增加 `searchCachedRevision`。缓存键改为 `query|筛选` + `revision`。
- 数据变了但 query/筛选没变时，不自动调用付费模型重算；只标记 `searchSummaryDirty`，界面提示「本地记忆已更新，旧摘要可能已经过期」，按钮改为「按当前记忆重新总结」。
- 手动重算前先 `invalidateSearchSummary()` 清 key 与 revision，再发起请求；成功回调写入新的 revision。若请求飞行期间数据又变，仍置 dirty，避免把旧结果盖上新状态。

**边界**：首次生成摘要仍走原流程；没有历史摘要时不显示过期提示。

### 2.3 引用追问

**问题**：用户想追问某句回答时，只能复制粘贴，长回答会把输入框撑满，也容易丢上下文。

**设计**：

- 新增 `quote.ts`：`clipQuoteText()` 按码点截到 500，超出加省略号；`buildQuoteBlock()` 逐行加 `>`，连续空行折叠成单个 `>`，首尾空白去掉。
- `TabState` 增加 `quote?: { text, messageId, title? }`；只存在页签内存里，不新增消息类型。
- `chat-area.ts` 消息操作条增加「引用」按钮，事件带消息下标；`main.ts` 的 `quoteMessageAt()` 优先取当前选区，选区必须落在该条消息的 `.message-content` 内；没有选区才退回整条正文，仍截到 500 码点。
- `composer.ts` 输入区上方渲染 `.composer-quote` 引用条，带「移除」；`syncPanel()` 统一刷新。发送时把引用块拼在正文前；发送后清空引用条。只有引用、没有打字也允许发送。
- 引用块只影响用户消息正文，模型看到的是普通 Markdown 引用；消息原文不被改写。

**边界**：选区跨消息时不采用选区，退回当前消息正文；空正文消息不建立引用。

### 2.4 未引用附件只读盘点

**问题**：原「清理未引用图片」只报条数，不区分「没人引用」「只在回收站里被引用」「对话引用了但 blob 丢了」；删除前也没有可核对清单。

**设计**：

- 新增纯函数 `attachment-audit.ts`：输入对话集合与附件库 key 集合，输出三类：
  - `orphan`：附件库有，但没有任何对话（含回收站）引用；
  - `trash-only`：只被回收站对话引用；
  - `missing`：对话引用了 key，但附件库没有对应记录。
- 同一附件同时被活跃对话与回收站引用时按活跃处理，不误报 `trash-only`。
- `data.ts` 的 `inspectAttachmentHealth()` 只读 `loadDatabase()` 与 `listAttachmentKeys()`，不删除、不改库。
- 设置 → 清理与回收新增「扫描引用」与「复制扫描清单」；结果行显示三类计数，清单只含类别、key、引用方标题，不含本地路径。
- 清理仍走原「清理未引用附件」确认流程，只清 `orphan`；`trash-only` 默认保护，避免用户恢复回收站对话后图片丢失。

**边界**：扫描失败保留具体错误文本，不只显示「失败」；没有异常时明确显示一致。

### 2.5 Unicode 安全截断

**问题**：多处用裸 `slice()` 截断用户可见文本，可能把代理对切成半个字符，emoji 变成乱码；按 `String.length` 计数也会把 emoji 算成 2。

**设计**：

- 新增 `text-boundary.ts`：`codePointLength()`、`safeCutIndex()`、`sliceByCodePoints()`、`truncateByCodePoints()`。统一按码点计数与裁断，代理对不会被切开。
- 替换 `api.ts` 的 `clipTextToTokens` 与 digest 行截断、`attached-files.ts` 文件预览、`source-card.ts` 来源片段、`export.ts` 导出预览、`fetch-page.ts` 页面摘要。
- 组合字符与 ZWJ emoji 仍按多个码点计算，不做字素簇归一化；这是有意的取舍：保证不产生半个代理对，不引入额外分段依赖。

**边界**：截断只保证码点完整，不保证视觉字素完整；需要按「用户感知字符」计数的地方不走这个 helper。

---

## 3. 测试

### 3.1 单元与类型

- `tests/stream-terminal.test.ts`：11 条，覆盖结束原因归一、未知原因保留、无名错误帧、空答复映射、402/400 文案分开。
- `tests/search-summary-revision.test.ts`：3 条，覆盖 revision 变化、key 失效、飞行期间再次变化置 dirty。
- `tests/text-boundary.test.ts`：8 条，覆盖代理对、emoji、边界 0/超长、按码点切片。
- `tests/quote.test.ts`：5 条，覆盖单行、多行、连续空行、500 码点截断、空引用。
- `tests/attachment-audit.test.ts`：3 条，覆盖三类分类、缺失 blob、活跃与回收站同时引用不误报。

命令与结果：

```text
npx tsc --noEmit        → 干净
npx vitest run          → 68 个文件 / 465 条用例全部通过
npm run lint:css        → 设计 Token 检查通过，未新增违规
```

### 3.2 真实界面巡检

用本地假 SSE 服务 + Chrome CDP 跑桌面/移动壳，不注入假 body，验证真实交互：

```text
node .scratch/ui-refine-2026-11/ui-sweep.mjs --label round2-selection2
→ 39/39 通过
```

与本轮直接相关的检查：

- `quote-bar-appears`：点「引用」后输入框上方出现引用条，正文非空。
- `quote-uses-selection`：先在回答里选中一段文字，再点引用；引用条只含选中文字，不是整条回答。
- `quote-sends-as-blockquote`：发送后用户气泡里出现 `blockquote`，引用块随消息发出。
- `quote-clears-after-send`：发送后引用条隐藏，不会带给下一条消息。
- `terminal-empty-notice`：空答复消息尾部出现「没有可显示的答复」，不再伪装成正常回答。
- `terminal-length-notice`：`finish_reason=length` 时保留已生成正文，并在尾部提示「输出达到上限」。
- `attachment-audit-readonly`：设置里点「扫描引用」能出三类计数，不弹删除确认，不改附件库。
- 其余 32 条回归覆盖发送、流式跟随、停止生成、排队、文件条、来源卡、重说、删除撤销、主题与移动壳。

### 3.3 交付边界

- 版本仍是 `4.2.1`；没有启动打包，没有生成安装包。
- 未改主存储结构；新增字段全部可选，旧对话可直接读。
- 调研依据在 `docs/research/borrowable-features-round2.md`；终止语义的决策记录在 `docs/adr/0020-turn-terminal-notice.md`。

---

## 4. 第二批：长回合可靠性

### 4.1 设计：流式草稿与冷启动恢复

**问题**：回答只在流结束后落库。应用被杀、刷新或手机后台被回收时，用户消息和半截回答一起消失；重新打开后无法判断上一轮到底有没有生成过。

**设计**：

- 助手占位一创建，先把「用户消息 + 空回答」落库；回答带 `streamState: "streaming"`。
- `onDelta` 收到正文时最多每 1 秒写一次当前内容，避免每个 token 都打一次数据库。
- 正常结束、用户停止、请求失败都清掉 `streamState`；失败按原逻辑保留可恢复正文或回滚。
- 冷启动扫描所有对话，把仍是 `streaming` 的回答改成 `interrupted`，不改正文、不自动重发。
- 消息尾部显示「上次生成已中断，已保留写出的部分。可点‘重说’重新生成」；启动时再提示一次涉及多少条回答。
- `streamState` 与 `terminal` 分开：前者只表示持久化进度，后者只表示模型结束原因；旧记录没有该字段时行为不变。

**边界**：恢复的是“已经写出来的部分”，不承诺后台继续生成；不引入保活、通知或 Live Activity。

### 4.2 设计：截断续写

**问题**：`length` 终止已经有提示，但只能「重说」；重说会从头生成，既重复已写内容，也多花一次完整请求。

**设计**：

- 只有最后一条、且 `terminal === "length"` 的回答显示「继续生成」按钮。
- 请求上下文复用当前对话（包含已写的半截回答），末尾追加一条用户指令：「从断点接着写，只写后续，不重复」。
- 续写结果拼回原回答的 `content`，不新增用户消息，也不新增助手气泡。
- 续写期间同样每秒落草稿；再次触顶仍标 `length`，按钮保留；正常结束清掉 `terminal`。
- 点击前若已有回答在生成，直接提示先停止；保存失败或请求失败时恢复续写前的正文，不清空原回答。

**边界**：只允许最后一条回答续写；历史回答后面已有新消息时不提供入口，避免上下文错位。

### 4.3 测试

- `tests/stream-recovery.test.ts`：3 条，覆盖只改 `streaming`、不重复改 `interrupted`、按回答条数统计。
- `tests/stream-terminal.test.ts`：11 条继续通过，确认 `length` 语义未被续写改坏。
- 全量：`npx vitest run` → 69 个文件 / 468 条用例通过；`npx tsc --noEmit` 干净；`npm run lint:css` 通过。
- CDP 真实界面：
  - `stream-draft-persists`：`SLOW` 生成 1.2 秒后，localStorage 里最后一条回答 `streamState=streaming` 且正文非空。
  - `stream-draft-clears`：生成结束后 `streamState` 消失，正文比生成中更长。
  - `stream-recovery-notice`：伪造一条 `streaming` 后刷新，重开对话出现「上次生成已中断」。
  - `continue-appends-without-repeat`：点「继续生成」后正文追加「这是接着写的内容」，截断提示与按钮消失。
  - 本轮 CDP 合计 **43/43 通过**。
- 决策记录：`docs/adr/0021-stream-recovery-and-continue.md`。

