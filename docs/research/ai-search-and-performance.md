# AI 搜索能力与流畅度调研（AI 记忆中枢 v4.1.5）

> 调研范围：`src/web/v4/`（原生 TS + 手写 DOM）、`src-tauri/src/`（Tauri v2 / Rust）、`tauri.conf.json`、`vite.web.config.ts`。
> 原则：先读代码确认现状，再对结论逐条追一手来源（SQLite / DeepSeek 官方文档 / Tauri 官方文档与 docs.rs / MDN）。凡无法用一手来源坐实的，标「需实测」或「二手」。

---

## 1. 现状结论（带证据）

### 1.1 数据层不是 SQLite，而是「整份 JSON 文件 + 全量内存缓存」

| 事实 | 证据 |
| --- | --- |
| 主数据文件是 `database.json`（另有 `data.json` / `config.json` / `usage_stats.json`） | `src-tauri/src/storage.rs:22-28` |
| 读：整份文件读成 String 返回前端 | `src-tauri/src/storage.rs:494-496` → `read_json_file` `:441-475` |
| 写：读整份 JSON → `serde_json::Value` → 改一条 → **pretty 序列化整份** → 原子写 + `sync_all` | `src-tauri/src/storage.rs:499-524`、`:477-482`、`:396-439` |
| 所有写操作串行化（`DB_LOCK`），因为都是「读整表 → 改 → 写回」 | `src-tauri/src/storage.rs:30-32`、`:527-539`、`:541-551` |
| 前端把整库缓存在一个模块级变量 `cache` | `src/web/v4/data.ts:65`、`:93-102` |
| 超过 60 万字符的 JSON 在 Blob Worker 里解析（已有优化） | `src/web/off-main-thread.ts:7`、`:9-19`；调用点 `src/web/v4/data.ts:100` |
| IndexedDB **只存图片附件**，对话正文不进 IndexedDB | `src/web/v4/db.ts:3-7`、`:37-40` |

结论：**全库对话正文常驻 JS 堆**（`conversations` 全局数组，`src/web/v4/main.ts:117`），所有检索都是在这份内存数组上做线性扫描；磁盘侧没有倒排索引、没有 FTS、没有向量表。

### 1.2 「AI 搜索」= 本地字词 TF-IDF 检索 + 在线模型总结（两者都有）

**本地检索（离线）**

- 分词：英文按 `[a-z][a-z0-9_-]{1,}`；中文把每个 `[\u4e00-\u9fff]{2,}` 连续段切成 **全部 2-gram + 3-gram**，再过停用词表 —— `src/web/v4/memory.ts:10-29`。
- 检索：`retrieveMemory()` —— `src/web/v4/memory.ts:110-170`
  - 每篇文档正文截断 200k 字符 `:31-36`
  - **每次查询都对全部对话重新分词**（`tokenize(documentText(conversation))`）`:123-130`
  - DF/IDF 只统计查询词 `:133-139`；`count * idf` 求和后按 `sqrt(长度)` 归一 `:141-149`
  - 标题命中 ×1.35 `:150`
  - 准入闸门：3 字词命中数 ≥ 2 才保留，且丢弃低于最高分 30% 的结果 `:103-104`、`:151-162`
  - 片段：命中消息 + 前后各 2 条，最多 3000 字符 `:38-71`
- 「AI 搜索」标签页：`refreshSearchPanel()` —— `src/web/v4/main.ts:854-938`
  - 本地结果 `retrieveMemory(query, conversations, undefined, 6)` `:863`
  - 结果一次性 `innerHTML` 拼接（≤6 条）`:866-892`
  - 有 API Key 时调 `completeOnce()`，把片段拼进 user message 让模型总结 `:911-921`
  - **未传 AbortSignal**，只用自增 `searchRequestSeq` 丢弃过期结果 `:907-909`、`:923`、`:934`
  - 同一 query 的结果 HTML 缓存在 tab 上 `:901-906`
- 入口：
  - 搜索框回车 / 点右侧 AI 按钮 / Ctrl+Enter：`src/web/v4/main.ts:2835-2851`、`:2899-2903`
  - 洞察页「回忆」输入框：`src/web/v4/main.ts:2875-2891`
  - 打开标签页：`openIntentSearch()` `src/web/v4/main.ts:940-954`
- 聊天时「挂载历史记忆」走同一函数：`src/web/v4/components/composer.ts:327-328`，Prompt 拼装 `src/web/v4/memory.ts:172-186`，发送时插入为第一条 system `src/web/v4/components/composer.ts:374-376`

**在线模型（联网）**

- 只有 OpenAI 兼容的 `/chat/completions`：`src/web/v4/api.ts:57-62`、`:182-259`（流式）、`:262-299`（非流式）
- 请求体固定 `{model, messages, stream, temperature}`，**没有 `tools` / `tool_choice` / `response_format`**：`src/web/v4/api.ts:199-205`、`:278-283`
- 供应商预设只有 DeepSeek / Kimi / 自定义 baseUrl：`src/web/v4/types.ts:181-183`；默认模型硬编码为 `deepseek-chat`（`:169-171`）。按 DeepSeek 当前官方文档，模型名为 `deepseek-flash` / `deepseek-v4-pro`（https://api-docs.deepseek.com/quick_start/pricing ），预设值建议核对后再改，属产品决策，不在本次调研范围。

**侧栏「普通搜索」是另一套实现，且更粗**

- 每次按键：`title + 全部消息内容` join 成一个大字符串 → `toLowerCase().includes(query)` —— `src/web/v4/components/sidebar.ts:76-86`、`:234-241`
- 120ms 防抖 `:406-416`；每次触发都把**整棵历史列表重建**（`innerHTML = ...`）`:297-313`
- 列表分页：首屏 50 条 `:160`，手机端触底追加（只插入新节点）`:317-332`，**桌面端触底是 `renderLimit += PAGE_SIZE` 后整表重渲染** `:334-342`
- 事件已是列表级委托 `:424-463`（这点没问题）

### 1.3 启动与首屏渲染路径

`src/web/v4/main.ts:4241-4306` 的 `boot()`：

1. `await ensureLicenseGate()`（未激活直接 return，主界面不渲染）`:4243-4247`
2. 人为 `setTimeout(100ms)` `:4249-4251`
3. 串行 `bootStep`：读设置 → 绑定界面 → 读模板 → 读用量 → 清理回收站 → **加载对话** → 迁移旧库 → 清理模拟数据 → 保存设置 `:4255-4293`
4. `finally` 里才渲染侧栏 + 洞察页 + 标签栏 `:4294-4305`

每步有 8s 超时兜底 `:4219-4239`，失败也会渲染（这点是好的）。

首屏成本主要来自三块：

- **整库 JSON 读取 + 解析**（`load_database` → Worker 解析）`:4281-4283`、`src/web/v4/data.ts:93-102`
- **打包产物**：`dist-web/index.html` 实测 **4,666,255 字符 / 5,647,867 字节**，其中只有 **1 个 `<script>` + 1 个 `<style>`**（全部内联，Vite `viteSingleFile()` + `inlineDynamicImports: true`：`vite.web.config.ts:14`、`:20`、`:23`）
- 静态 import 把 ECharts、echarts-wordcloud、segmentit（经 `keywords.ts`）、JSZip、QRCode、docx 全部拉进首屏：`src/web/v4/components/insights-view.ts:7-9`、`src/web/v4/export.ts:1`、`src/web/v4/main.ts:1`

### 1.4 消息渲染：无虚拟化，一次性全量插入

- `renderMessages()` 把**整个对话的所有消息** map 成 HTML 字符串后一次 `innerHTML` 赋值：`src/web/v4/components/chat-area.ts:377-398`（关键行 `:394`）
- 每条消息都跑一次 `marked` + `DOMPurify.sanitize`：`:355`、`src/web/markdown.ts:26-33`
- 插入后全量 `querySelectorAll('pre')` 补复制按钮：`:395`、`src/web/markdown.ts:108-133`
- 附件图片再异步 hydrate（`img` 带 `loading="lazy"`）`:24-42`、`:337`
- 大纲每次刷新都重建并重新 `observe` 所有用户消息：`src/web/v4/main.ts:1248-1302`
- CSS 中无 `content-visibility` / `contain`；有 **48 处 `box-shadow`、18 处 `backdrop-filter`**（`src/web/v4/styles.css`，用 `Select-String` 统计）

### 1.5 已有的索引 / 缓存 / 增量机制

| 机制 | 位置 | 说明 |
| --- | --- | --- |
| 全库内存缓存 | `src/web/v4/data.ts:65`、`:93-102` | 进程内有效，重启即失效 |
| Worker 解析大 JSON | `src/web/off-main-thread.ts` | 仅解析，不建索引 |
| AI 摘要按 query 缓存 | `src/web/v4/main.ts:901-906` | 只缓存渲染后的 HTML，换 query 即失效 |
| 洞察页关键词缓存 | `src/web/v4/components/insights-view.ts:108-129` | key = 平台+周期+`id:updatedAt` 列表 |
| 附件 URL 缓存 | `src/web/v4/components/chat-area.ts:6-21` | objectURL 复用 |

**没有**：倒排索引、分词结果缓存、向量索引、增量索引、检索结果持久缓存。仓库自己的实现记录也明确说过「增量索引 / 自动向量化 / 向量切片」属于被删除的臆造能力：`IMPLEMENTATION.md:22`。

### 1.6 关键瓶颈定位（按影响排序）

1. **每次检索重算全库分词**：`retrieveMemory` 在搜索、每次发送消息、每次切回搜索标签时都会全量重算（`memory.ts:123-130`，调用点 `main.ts:863`、`composer.ts:328`、`main.ts:826`/`:850`）。中文每个连续段还要生成 2-gram + 3-gram，token 数量约为字符数的 2 倍量级。
2. **Rust 命令是同步 fn**：`load_database` / `save_conversation` / `save_conversations` / `delete_conversation` / `load_config` / `save_config` / `read_data_file` / `write_data_file` 全部没标 `async`（`storage.rs:201-216`、`:494-566`、`:627-663`）。Tauri 官方明确：**没有 `async` 的命令在主线程执行**（`https://v2.tauri.app/develop/calling-rust/` §Async Commands）。
3. **每条消息保存都整库重写**：`putConversation` → `save_conversation`（`data.ts:260-267`）→ Rust 侧读整份 + pretty 序列化整份 + fsync（`storage.rs:499-524`、`:396-439`）。`save_conversation` 的入参还是**整条对话**（含全部历史消息），IPC 也要序列化一遍。
4. **消息列表全量渲染**：`chat-area.ts:394`，长对话（几百上千条）首开必卡。
5. **侧栏每次按键全库字符串拼接**：`sidebar.ts:82-84`，与 1 项叠加。

---

## 2. A 部分：搜索能力怎么加强（投入小 → 投入大）

### A1. 分词结果缓存 + 检索移到 Worker + 请求可取消（投入：小，收益：大）

**做法**

1. 每篇对话缓存一份 `{ tokens: Map<string, number>, length }`，key 用 `conversation.id + updatedAt`（或内容 hash）；数据变更时按 id 失效。启动后在 `requestIdleCallback` 里预热，避免首次检索卡住主线程。
2. 把 `tokenize` + `retrieveMemory` 整体搬进一个常驻 Worker（现在 `off-main-thread.ts` 只用来解析 JSON，可复用同一套 Blob Worker 加载方式）。
3. 搜索请求加 `AbortController`：`completeOnce(config, messages, signal)` 第 3 个参数已经现成支持（`api.ts:262-270`），现在没传（`main.ts:914`）。query 变化立即 `abort()`，不再只靠 `searchRequestSeq` 丢弃结果 —— 省的是网络与 token 费用，不只是渲染。

**预期收益**：单次检索从「全库字符量级」降到「查询词 × 文档数」量级；输入到出结果的延迟稳定；切标签不再重算。

**代价**：内存。中文 2/3-gram 的 `Map<string, number>` 极占内存，10M 字符语料可能生成上千万 token。建议只缓存 **3-gram**（2-gram 本来就噪声大，当前准入闸门也只认 3 字词，`memory.ts:120-121`），或只缓存「标题 + 每条消息前 2k 字符」。

**风险**：缓存失效判定写错会出现「搜不到刚导入的内容」；Worker 里拿不到主线程的 `conversations`，需要显式 `postMessage` 增量（只传 id/updatedAt/文本，传全量会复制堆内存）。

**来源**：MDN `AbortController`（https://developer.mozilla.org/en-US/docs/Web/API/AbortController ）、MDN `requestIdleCallback`（https://developer.mozilla.org/en-US/docs/Web/API/Window/requestIdleCallback ）、MDN Worker（https://developer.mozilla.org/en-US/docs/Web/API/Worker ）。

### A2. 侧栏搜索改成「预建小写文本缓存 + 先标题后正文」（投入：小，收益：中）

**做法**：给每篇对话缓存 `haystack = (title + '\n' + 最近 N 条消息).toLowerCase()`；先匹配标题，标题不中再退到正文匹配（可用 A1 的缓存）。变更时按 id 失效。

**预期收益**：每次按键不再产生「全库 join」级别的大字符串分配（当前 `sidebar.ts:82-84` 是每次按键 × 每篇对话都新建一次 join 结果）；GC 抖动明显下降。

**代价**：内存翻倍（小写副本）；需与内存缓存共用失效逻辑。

**风险**：只搜最近 N 条会漏老消息 —— 建议标题命中优先、正文全量但仍走缓存，或直接把侧栏搜索交给 A4 的 FTS。

**来源**：无外部依赖，纯工程改动；`String.prototype.includes` 语义见 MDN（https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/includes ）。

### A3. 让 DeepSeek 前缀缓存真正命中（投入：极小，收益：直接省钱）

**做法**：DeepSeek 的上下文缓存**按前缀完整匹配**生效（`https://api-docs.deepseek.com/guides/kv_cache`）。当前 `buildMemorySystemPrompt()` 按检索分数排序拼接片段（`memory.ts:172-186`），同一批片段换个顺序就是不同前缀 → 缓存必然 miss。改为：片段按 `conversationId` 稳定排序、Prompt 模板固定、把「稳定不变的内容」放最前面（system 说明 → 记忆片段 → 用户问题）。

**预期收益**：cache hit 的输入价格约为 miss 的 1/50（`deepseek-flash`：\$0.006 vs \$0.3 / 1M tokens，`https://api-docs.deepseek.com/quick_start/pricing`）。多轮追问同一批记忆时收益最大。同时用 `usage.prompt_cache_hit_tokens` 可验证是否命中（`kv_cache` 文档「Checking Cache Hit Status」）。注意：当前 `normalizeUsage()` 只读 `prompt_tokens`/`completion_tokens`（`api.ts:21-32`），要额外读这两个字段才能观测。

**代价**：几乎为零（改排序 + 加两个 usage 字段）。

**风险**：DeepSeek 以外的 provider（Kimi / 自定义）没有这个机制，收益只对 DeepSeek 生效；缓存是 best-effort，官方明确不保证 100% 命中。

**来源**：DeepSeek Context Caching（https://api-docs.deepseek.com/guides/kv_cache ）、Models & Pricing（https://api-docs.deepseek.com/quick_start/pricing ）。

### A4. 引入 SQLite FTS5 作为「旁路检索索引」，JSON 仍是真相源（投入：中，收益：大且可验证）

当前没有 SQLite（见 1.1），所以这一步不是「改索引」而是「新增一个检索库」。建议**不要一次性把数据层迁到 SQLite**，而是：

**做法**

1. `rusqlite`（`bundled` feature）在数据目录建 `search.db`，只存检索列：`conversation_id`、`message_index`、`title`、`body`、`platform`、`updated_at`。
2. 中文 tokenizer 三选一（必须实测对比，原因见下）：
   - `unicode61`：**默认不适合中文**。它按 Unicode 6.1 的字符分类切词，连续汉字会被当成一个 token，`MATCH '记忆'` 命中不了长句中的「记忆」（需用真实对话实测确认，不要只看文档推断）。
   - `trigram`（SQLite ≥ 3.34.0，`https://www.sqlite.org/releaselog/3_34_0.html` 第 7 条）：把文本切成所有 3 连字符序列，支持子串匹配，也支持 `LIKE`/`GLOB` 走索引；代价是索引体积显著变大，**少于 3 个字符的查询用不上 trigram 索引**（§4.3.4，需按实际 SQLite 版本实测），需退化到 `LIKE`。
   - 外部分词（jieba-rs / segmentit 结果）注册为 FTS5 自定义 tokenizer：需要走 FTS5 的 `fts5_api` C 接口（`https://www.sqlite.org/fts5.html` §7.1 Custom Tokenizers），`rusqlite` 侧要低层 FFI，工作量和维护成本最高，但中文效果与「1–2 字查询」最稳。
3. 排序与高亮直接用内置函数：
   - `ORDER BY bm25(search_tbl, 8.0, 1.0)`：第 2 个起的参数是**列权重**，标题权重给高（`https://www.sqlite.org/fts5.html` §5.1.1），bm25 分数越小越相关，与 `ORDER BY rank` 的升序语义一致。
   - `snippet(search_tbl, 1, '<mark>', '</mark>', '…', 32)` 产出高亮片段，替换现在手写的 `excerptFor()`（`memory.ts:38-71`）（§5.1.3）。
4. 增量：导入/新增消息时在同一事务里批量 `INSERT`；删除对话时按 `conversation_id` 删；启动时对比 `MAX(updated_at)` 与 JSON 库做一次对账即可（不必全量 rebuild）。

**预期收益**：检索从 O(全库字符) 降到索引查找；`bm25` 的列权重 + `snippet` 高亮比现在手写的「2/3-gram + sqrt 归一 + 3 字闸门」更可解释、更好调参；同时天然支持分页（`LIMIT/OFFSET`），不必一次算全库。

**代价**：新增依赖与约 300–600 行 Rust；索引文件体积（trigram 可能是原文本的 1.5–3 倍量级，**需实测**）；JSON→索引的同步一致性要写好。

**风险**：两套真相源（JSON + search.db）会漂移，必须提供「重建索引」入口；`unicode61` 直接用会得到「中文搜不到」的假象（务必先用 100 条真实对话做对照实验）。

**来源**：SQLite FTS5 文档（https://www.sqlite.org/fts5.html ，§4.3.1 Tokenizers / §4.3.4 Trigram / §5.1.1 bm25 / §5.1.3 snippet / §7.1 Custom Tokenizers）、SQLite 3.34.0 Release Notes（https://www.sqlite.org/releaselog/3_34_0.html ）、rusqlite（https://docs.rs/rusqlite/latest/rusqlite/ ）。

### A5. 用 DeepSeek Tool Calls 做「搜索工具」编排与查询改写（投入：中，收益：中）

**事实先对齐**（不要臆测）：

- DeepSeek Chat API **支持** `tools`（function calling），模型只返回 `tool_calls`，**不执行函数**，结果要由客户端以 `role:"tool"` 回填（`https://api-docs.deepseek.com/guides/tool_calls`）。
- `strict` 模式（严格 JSON Schema）需要 `base_url=https://api.deepseek.com/beta`（同上文档）。
- DeepSeek **另有独立的 Search / Fetch API**：`POST /v1/tools/search`、`POST /v1/tools/fetch`，按成功请求计费 \$0.75/1000 次，QPS 分别 100 / 25（`https://api-docs.deepseek.com/guides/search`）。**这不是本地记忆检索**，但可用于「本地没有时联网补充」，且**不能假设 `/chat/completions` 自带联网**。

**做法**

1. 第一步（可单独上线）：让模型只做**查询改写**，输出 JSON `{queries: string[], platform?: string, after?: string}`；本地用改写后的多个 query 跑 A1/A4 的检索再合并。这比现在把用户原句直接丢进 `tokenize()`（`memory.ts:117`，长句会产生大量无区分度 2/3-gram）质量高。
2. 第二步：注册两个工具 —— `search_memory(query, limit)`、`open_conversation(id)`，由模型决定调用；本端执行后再回填 `tool` 消息。
3. 解析要处理流式 `tool_calls` 分片（当前 `extractDelta()` 只取 `delta.content` / `reasoning_content`，`api.ts:93-105`，需要扩展）。

**预期收益**：口语化长问句（"上周我跟谁讨论过那个 Rust 的坑来着"）可被改写成可检索的关键词 + 时间/平台过滤，显著优于当前的字面 3-gram 匹配。

**代价**：多一轮模型调用（可用 `temperature: 0.2` 的 `completeOnce` 复用现有代码，`api.ts:282`）；需要为不支持 `tools` 的 provider 做降级（Kimi / 自定义 baseUrl，`types.ts:181-183`）。

**风险**：模型改写可能引入不存在的实体导致检索偏；工具编排会让「一次搜索 = 两次请求」，必须做超时与失败降级（现有 `REQUEST_TIMEOUT_MS = 90s`，`api.ts:18-19`）。

**来源**：DeepSeek Tool Calls（https://api-docs.deepseek.com/guides/tool_calls ）、Chat Completion API（https://api-docs.deepseek.com/api/create-chat-completion ）、Search & Fetch（https://api-docs.deepseek.com/guides/search ）。

### A6. 本地语义检索 + 混合排序 + rerank（投入：大，收益：高但需实测）

**做法**

1. embedding：`fastembed`（Rust，ONNX Runtime 后端，默认模型 BGE small，提供 `TextEmbedding` / `TextRerank`）——`https://docs.rs/fastembed/latest/fastembed/`。
2. 模型选型：`BAAI/bge-small-zh-v1.5`（中文 small 档，模型卡：https://huggingface.co/BAAI/bge-small-zh-v1.5 ）。量级参考：约 24M 参数、512 维、最大 512 token（**以模型卡/实际文件为准**）；ONNX 量化后模型文件在百 MB 以内。
3. 存储：向量直接存 `search.db` 的 BLOB 列，检索时在 Rust 侧算 cosine。**几万条片段以内暴力扫描足够**（512 维 float32，1 万条 ≈ 20MB 内存 + 一次 1 万次点积），不必上向量库。
4. 混合：BM25 top-50 + 向量 top-50 → RRF（倒数排名融合）→ 取 top-20 → `TextRerank`（cross-encoder 小模型）→ top-5 交给模型。
5. 增量：消息入库时算 embedding；启动时对「没有向量的消息」补算（后台线程 + 进度事件，参考现有 `app.emit` 用法 `src-tauri/src/lib.rs:187-190`）。

**预期收益**：解决「措辞不同但语义相同」的检索失败（例如「部署踩坑」↔「上线时的 environment 配置问题」），这是 2/3-gram 字面匹配的天然盲区。rerank 能把 top-5 的准确率再抬一档。

**代价**：包体（ONNX Runtime 动态库 + 模型文件）；首次建索引的 CPU 时间（数千条对话可能分钟级）；每个平台都要处理（Windows 有 `ort` 预编译，Android 需交叉编译 onnxruntime，**需实测**，这条是最可能劝退的点）。

**风险**：移动端 APK 体积与内存；embedding 模型对代码块/表格效果一般；向量漂移（换模型必须重建全量索引，需要版本号字段）。

**来源**：fastembed crate 文档（https://docs.rs/fastembed/latest/fastembed/ ）、BGE 模型卡（https://huggingface.co/BAAI/bge-small-zh-v1.5 ）。RRF/混合检索属通用工程做法，本仓库无一手来源，**标二手经验**。

### A7. 不建议的方向（避免重复踩坑）

- 「让 Chat API 自己联网搜本地记忆」：DeepSeek Chat API 文档里没有这种能力，只有独立的 Search/Fetch API（见 A5）。
- 直接 `unicode61` 上 FTS5 就宣布「中文搜索已完成」：会得到搜不到的假象（见 A4）。
- 在没有缓存的情况下把 `retrieveMemory` 再调用几次（多 query 扩展）：会成倍放大主线程分词开销，先做 A1 再做 A5。

---

## 3. B 部分：性能与流畅度

### 3.1 确定有效（有官方文档直接支撑）

#### B1. 把阻塞的文件 IO 命令改成 async / `spawn_blocking`

**依据**：Tauri 官方 —— "Commands without the *async* keyword are executed on the main thread unless defined with `#[tauri::command(async)]`"（https://v2.tauri.app/develop/calling-rust/ §Async Commands）。

**现状**：`load_database`、`save_conversation`、`save_conversations`、`delete_conversation`、`save_templates`、`load_config`、`save_config`、`read_data_file`、`write_data_file` 全是同步 `fn`（`storage.rs:201-216`、`:493-566`、`:627-663`）。仓库里已经有正确示范：`export_backup` / `create_backup` / `restore_backup` 用 `tauri::async_runtime::spawn_blocking`（`storage.rs:255-267`、`:666-712`、`:734-739`）。

**做法**：给上述命令加 `#[tauri::command(async)]`（最小改动），或改 `async fn` + `spawn_blocking`（推荐，语义清晰）。写操作再用 `tokio::sync::Mutex` 或现有 `DB_LOCK` 串行。

**收益**：保存/加载期间主线程不再被 `fsync` + 整库序列化阻塞，输入框、滚动不掉帧。

**风险**：`State<'_, T>` 在 async fn 里是借用类型，需要按文档改成内部 `Arc<Mutex<_>>`（同页 Caution 段落）。

#### B2. 保存路径：去抖合并 + 不 pretty + 少 fsync

**依据**：现状代码即可证明成本 —— 每次保存都「读整份 + `to_vec_pretty` + 写 tmp + `sync_all` + rename + 校验大小」（`storage.rs:396-439`、`:477-482`、`:499-524`）。

**做法**（按性价比排序）：
1. `save_conversation` 去抖 500–1000ms（前端 `putConversation` 处合并，`data.ts:260-267`），流式过程中不落盘，只落最终结果（现在也是结束后保存，`composer.ts:417-418`）。
2. 去掉 `to_vec_pretty`，改紧凑序列化：JSON 体积通常能降 15–30%（**需实测**），解析也更快。
3. 只对真正需要持久化的边界 `sync_all`；tmp→rename 已足够防「写一半」，`sync_all` 可降为可选（注意断电语义变化，属权衡）。

**风险**：去抖会引入「刚发完消息就崩溃 → 丢最后一条」的窗口，可用 300ms 折中；紧凑 JSON 会让人工排查变难（可保留一份 `.pretty.json` 只在导出时生成）。

#### B3. 首屏：把非首屏重依赖拆出首屏包

**依据**：`dist-web/index.html` 实测 4,666,255 字符、5,647,867 字节，**1 个 `<script>`**（Vite `viteSingleFile()` + `inlineDynamicImports: true`，`vite.web.config.ts:14`、`:23`）；ECharts + wordcloud + segmentit + JSZip + QRCode + docx 全是静态 import（`insights-view.ts:7-9`、`export.ts:1`、`main.ts:1`）。

**做法**：
- Tauri 场景（`frontendDist: ../dist-web`，`tauri.conf.json:6-8`）**不需要**单文件产物：改成普通多 chunk 构建，ECharts / docx / JSZip / QRCode 用 `import()` 懒加载（洞察页、导出、同步二维码时才拉）。
- segmentit（`keywords.ts:55` 的 `useDefault(new Segment())`）只在洞察页词云用，改成动态 `import()`，首屏不解析词典。
- 如果必须保留「双击 index.html 直接打开」的能力，就维护两套构建（Tauri 用多文件，file:// 用单文件），或保留单文件但把大依赖打成 `Blob` 动态注入 —— 后者复杂度高，不建议。

**收益**：首屏需解析/编译的 JS 字节数大幅下降。**但这属于「需实测」结论**：解析成本与设备 CPU、是否有 code cache 强相关，必须用 DevTools Performance 记录 `Scripting` 时间对比，不要凭体积下结论。

**风险**：Tauri 下多文件需要正确的 `base: "./"` 与 CSP（当前 CSP 已允许 `'self'`，`tauri.conf.json:24-26`），动态 import 的 chunk 路径要验证。

#### B4. 列表虚拟化 / `content-visibility`

**依据（官方）**：
- `content-visibility: auto` 会让浏览器跳过屏幕外内容的布局与绘制，但**元素仍在 DOM 与无障碍树中**，因此不影响 find-in-page / 可访问性（https://developer.mozilla.org/en-US/docs/Web/CSS/content-visibility ）。
- 它同时开启 layout/style/paint containment（同上）。

**做法（按风险从低到高）**：
1. 给 `.message` / `.history-entry` 加 `content-visibility: auto` + `contain-intrinsic-size: auto 120px`（避免滚动条跳动）。这是**几行 CSS**，先做这个。
2. 侧栏桌面端改成与手机一致的「追加」而不是整表重渲染（`sidebar.ts:334-342` 复用 `:317-332` 的 `appendMobilePage` 思路）。
3. 消息列表做窗口化渲染（只渲染视口 ± 2 屏），DOM 节点数从「全部消息」降到 ~30 个。

**预期收益**：第 1 步对长对话/长列表有效且零风险；第 3 步收益最大，但要重写 `renderMessages`（`chat-area.ts:377-398`）并与「流式追加」「消息级多选」「大纲 IntersectionObserver」（`main.ts:1290-1301`）对齐。

**风险**：`content-visibility: auto` 下 `offsetTop` / `scrollHeight` 在首次布局前不准，会影响「跳到大纲第 N 条」的定位（`main.ts:1280` 用了 `offsetTop`），需要 `scrollIntoView` 或先强制布局。虚拟化会让 `querySelectorAll('.message')` 之类的全量选择器失效（多选「全选」`chat-area.ts:175-183` 依赖 DOM 数量）。

#### B5. 减少昂贵视觉效果

**依据**：`styles.css` 中 48 处 `box-shadow`、18 处 `backdrop-filter`（本地统计）。`backdrop-filter` 需要读取背景并模糊，在滚动时逐帧重算，是最容易掉帧的一类属性（MDN：https://developer.mozilla.org/en-US/docs/Web/CSS/backdrop-filter ）。

**做法**：把 `backdrop-filter` 限定在**不随滚动移动**的元素（顶栏、抽屉遮罩、模态框）；消息气泡、列表项用纯色/半透明背景 + 1px 边框替代。已有 `@media` 里把它关掉的写法（`styles.css:3055-3056`、`:3145-3146`、`:4138`），可扩展为「低性能场景一键降级」。

**风险**：纯视觉取舍，需要设计确认；`backdrop-filter` 在 WebView2 上是否有硬件加速取决于 GPU，**需实测**。

### 3.2 需实测（先测量，再决定是否做）

| 项 | 怎么做 | 怎么验证 | 依据 |
| --- | --- | --- | --- |
| 单文件 5.6MB 的解析/编译成本 | 临时打开 devtools（现在是 `devtools(false)`，`lib.rs:486`），Performance 录制冷启动 | `Scripting` / `Parse HTML` / `Compile Script` 时长；与拆分后对比 | 体积是事实，成本需测 |
| 消息全量渲染的实际断点 | 用一份 500 / 2000 条消息的对话各打开一次 | `performance.measure` 包裹 `renderMessages`；看 Long Task（>50ms）数量 | MDN `Performance.measure`（https://developer.mozilla.org/en-US/docs/Web/API/Performance/measure ） |
| `content-visibility` 的真实收益 | A/B 开关 CSS | 滚动时 `Recalculate Style` / `Layout` 时间，掉帧数 | MDN content-visibility |
| FTS5 trigram 的索引体积与查询延迟 | 用真实 1000 条对话建库并量 `page_count` | 索引文件大小 / `MATCH` P95 延迟 / 1–2 字查询失败率 | SQLite 文档未给体积系数 |
| 本地 embedding 的吞吐与内存 | `fastembed` 跑 1000 条片段 | 条/秒、RSS 峰值、模型加载耗时；Android 上单独验证 `ort` 可用性 | fastembed 文档 |
| 保存去抖的真实收益 | Rust 侧 `Instant` 计时打点 | 单次 `save_conversation` 的 P50/P95；主线程 Long Task | 代码路径清晰，数值需测 |

**Rust 侧微基准**：给 JSON 读写路径加 `criterion`（https://bheisler.github.io/criterion.rs/book/ ），基准项建议：`read + deserialize 10MB/50MB`、`serialize pretty vs compact`、`atomic_write`。当前 `Cargo.toml` 没有任何 dev-dependencies，需要新增。

**Tauri/WebView2 相关的官方可调项**（有则用之，别过度调）：

- `additionalBrowserArgs`：tauri 默认会传 `--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection`；**一旦自己设置这个字段，需要自己把这些 disable 项带上**，且不同 browser args 的窗口必须使用不同 `dataDirectory`（https://docs.rs/tauri-utils/latest/tauri_utils/config/struct.WindowConfig.html ）。
- 本项目已经做了 `data_directory(choose_webview_dir(app))`（`lib.rs:485`、`:368-385`），这是启动稳定性的关键修复，保留。
- 大数据回传不要用事件系统：官方明确事件系统"不是为低延迟或高吞吐设计的"，流式数据应用 Channel（https://v2.tauri.app/develop/calling-frontend/ ，§Event System 与 §Channels）。当前 LAN 同步、导出都走一次性 IPC（`lib.rs:221-324`、`storage.rs:317-350`），数据大时建议改 Channel 或分块。

### 3.3 若真的迁到 SQLite（A4 之后的延伸）

- 开 WAL：读不阻塞写、写不阻塞读，只有一个写者（https://www.sqlite.org/wal.html ）；注意 WAL 文件变大后读性能会下降，需要定期 checkpoint（同页 §2.3）。
- 预处理语句复用：`Connection::prepare_cached`（rusqlite 文档，feature `cache`）。
- 批量导入用单个事务包住所有 `INSERT`（SQLite 官方对事务批量写入的收益是常识性事实，具体倍数需实测）。
- 仍要遵守 B1：DB 操作放在 blocking 线程，命令标 async。

---

## 4. 优先级清单（≤6 条，按顺序做）

| # | 事项 | 为什么先做 | 怎么验证 |
| --- | --- | --- | --- |
| 1 | **B1：Rust 命令改 async / `spawn_blocking`**（`storage.rs` 的 load/save/config 系列） | 官方明文「非 async 命令在主线程执行」，改动局部、风险低、直接消除保存时的卡顿 | 保存 20MB 库时录 Performance，确认主线程无 >50ms Long Task；对比改前改后 |
| 2 | **A1：分词缓存 + `AbortController` 取消 + 检索进 Worker** | 当前每次搜索/发送都全库重算，是最大的 CPU 浪费；且已有 `completeOnce(signal)` 现成支持 | 用 5000 条对话录 `retrieveMemory` 耗时（`performance.measure`），目标 P95 < 100ms；快速改 query 时 Network 面板确认旧请求 abort |
| 3 | **B4-1 + B5：`content-visibility: auto` + 滚动区域内的 `backdrop-filter` 收敛** | 纯 CSS、可回滚、对长对话/长列表立即生效 | 滚动 2000 条对话时掉帧数、`Layout`/`Paint` 时长对比 |
| 4 | **A3 + A4：先做 DeepSeek 前缀缓存命中（省钱的零风险改动），再上 FTS5 旁路索引** | A3 只改排序就能省钱；A4 才是检索质量与延迟的结构性提升，但需要先有缓存/Worker（第 2 项）避免二次返工 | A3：看 `usage.prompt_cache_hit_tokens` 是否 > 0；A4：与现有 `retrieveMemory` 在同一批 query 上做 A/B，比较 top-5 命中率与 P95 延迟 |
| 5 | **B2 + B3：保存去抖 + 紧凑 JSON；首屏大依赖懒加载** | 保存是每次对话都发生的高频路径；包体是首屏最大不确定项，先测再拆 | B2：单次保存 P95；B3：DevTools 冷启动 `Scripting` 时间、可交互时间 |
| 6 | **A5 → A6：查询改写/工具编排，再评估本地 embedding** | 收益大但成本高，必须在 1–5 项完成后才有干净的基线；A6 还要先验证 Android 上 `ort` 可行性 | A5：改写后 top-5 命中率提升；A6：1000 条片段建索引耗时、RSS 峰值、APK 体积增量 |

**不要同时开工的项**：A4（FTS5）与 A6（向量）会争同一个「检索层」设计；先做 A4 的 schema 时把 `embedding BLOB` 列和 `index_version` 预留好，能省一次迁移。

---

## 5. 参考来源（一手）

**SQLite**
1. SQLite FTS5 Extension（§4.3 Tokenizers 含 §4.3.1 unicode61、§4.3.4 trigram；§5.1.1 bm25；§5.1.3 snippet；§7.1 Custom Tokenizers）— https://www.sqlite.org/fts5.html
2. SQLite Release 3.34.0（新增 trigram indexes）— https://www.sqlite.org/releaselog/3_34_0.html
3. Write-Ahead Logging — https://www.sqlite.org/wal.html
4. rusqlite crate 文档 — https://docs.rs/rusqlite/latest/rusqlite/

**DeepSeek 官方 API**
5. Tool Calls（支持 function calling、模型不执行函数、strict 需 beta base_url）— https://api-docs.deepseek.com/guides/tool_calls
6. Search & Fetch API（`/v1/tools/search`、`/v1/tools/fetch`，\$0.75/1000 次，QPS 100/25）— https://api-docs.deepseek.com/guides/search
7. Context Caching（前缀完整匹配、`prompt_cache_hit_tokens` / `prompt_cache_miss_tokens`）— https://api-docs.deepseek.com/guides/kv_cache
8. Models & Pricing（cache hit / miss 单价、模型名）— https://api-docs.deepseek.com/quick_start/pricing
9. Create Chat Completion（`tools`、`tool` role、消息结构）— https://api-docs.deepseek.com/api/create-chat-completion

**Tauri v2**
10. Calling Rust from the Frontend（async 命令 vs 主线程执行、Channels）— https://v2.tauri.app/develop/calling-rust/
11. Calling the Frontend from Rust（事件系统不适合高吞吐，流式用 Channel）— https://v2.tauri.app/develop/calling-frontend/
12. `tauri_utils::config::WindowConfig`（`additionalBrowserArgs` 默认值、必须搭配独立 `dataDirectory`、`backgroundThrottling`、`devtools`）— https://docs.rs/tauri-utils/latest/tauri_utils/config/struct.WindowConfig.html

**Web 平台 / 前端**
13. MDN `content-visibility`（跳过屏外渲染、仍在无障碍树、开启 containment）— https://developer.mozilla.org/en-US/docs/Web/CSS/content-visibility
14. MDN CSS Containment — https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_containment
15. MDN `AbortController` — https://developer.mozilla.org/en-US/docs/Web/API/AbortController
16. MDN `Performance.measure` — https://developer.mozilla.org/en-US/docs/Web/API/Performance/measure
17. MDN `requestIdleCallback` — https://developer.mozilla.org/en-US/docs/Web/API/Window/requestIdleCallback
18. MDN `backdrop-filter` — https://developer.mozilla.org/en-US/docs/Web/CSS/backdrop-filter
19. web.dev: content-visibility — https://web.dev/articles/content-visibility

**本地 embedding**
20. fastembed crate（ONNX Runtime、`TextEmbedding` / `TextRerank`、模型缓存目录）— https://docs.rs/fastembed/latest/fastembed/
21. BAAI/bge-small-zh-v1.5 模型卡 — https://huggingface.co/BAAI/bge-small-zh-v1.5

**基准工具**
22. Criterion.rs 用户指南 — https://bheisler.github.io/criterion.rs/book/

> 标注说明：混合检索的 RRF 融合、去抖时长、索引体积倍数等工程参数在本仓库与上述一手文档中都没有直接数值，文中已标「需实测」或「二手经验」，请以本地基准为准。
