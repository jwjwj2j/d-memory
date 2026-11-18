# 代码修改地图：AI 记忆中枢 4.1.6

> 目的：让「想改某个细节」在 3 分钟内落到**文件 + 函数 + 行号**，并知道联动点和改完要跑什么。
>
> 基线：`master` @ `4f6f64a`（2026-11-17），`package.json` 4.1.6，工作区实测。
> 行号来自当前工作区（`Grep`/逐段通读）。代码一旦改动，行号会漂移 —— **先按函数名 grep，再按行号定位**。
> 配套阅读：`docs/research/ai-search-and-performance.md`（检索与性能的现状与证据）；`docs/agents/project-memory.md`（构建配方与错误目录）。

---

## 0. 先记住 6 件事

| # | 事实 | 证据 |
| --- | --- | --- |
| 1 | **两套前端产物共用同一份源码**：`dist-web`（单文件 HTML，双击可用）与 `dist-tauri`（多 chunk，给 Tauri 桌面/安卓）。前端改动两条链都要验 | `vite.web.config.ts:11-27`、`vite.tauri.config.ts:10-19`、`docs/agents/project-memory.md:35` |
| 2 | **浏览器扩展是另一个产品**：`build:chrome` / `build:firefox` 打包的是 `src/popup`、`src/content`、`src/core`，与 v4 主应用不是一套代码，改动互不影响 | `vite.config.ts:4-64`、`package.json:12-14` |
| 3 | **版本三处一致**：`package.json` / `src-tauri/tauri.conf.json` / `src-tauri/Cargo.toml`；Android 另有 `src-tauri/gen/android/app/tauri.properties`（只有 `tauri android build` 会重写） | `docs/agents/project-memory.md:36-37` |
| 4 | **CSS 只有三条硬规则**：token 块外禁止十六进制颜色、禁止 `!important`、禁止 `linear-gradient`。历史违规已冻结为空 baseline，只拦新增 | `stylelint.config.mjs:11-18`、`stylelint-baseline.json`（内容 `{}`）、`scripts/css-lint.mjs` |
| 5 | **数据只在本机**，无中转服务；费用/价格统计已移除，**不得加回**；`recordUsage` 只记 token | `main.ts:771-792`、`REQUIREMENTS.md` 业务口径 |
| 6 | **检索阈值改动前先读错误档案**：`MIN_ABSOLUTE_WEIGHT` 卡的是「加权命中量」，不是归一化 score，改错会静默退化 | `memory.ts:166-176`、`docs/agents/errors/E05-retrieval-threshold.md` |

---

## 1. 运行时矩阵

| 环境 | 入口 | 主存储 | 授权 | 网络 |
| --- | --- | --- | --- | --- |
| 桌面（Tauri Windows） | `src/web/index.html` → `v4/main.ts`，产物 `dist-tauri` | `文档/AIMemory/database.json` + `config.json` + `usage_stats.json`（Rust 原子写） | Rust `license.json` + 远端校验 | `@tauri-apps/plugin-http` 的 fetch |
| 网页版（单文件） | 同一个 index.html，产物 `dist-web/index.html` | localStorage `ai-memory-v4-database` / `-settings` / `-usage` + IndexedDB 附件 | 无 Tauri 直接放行 | WebView/浏览器 fetch |
| 安卓（Tauri Android） | 同桌面，另有 `AndroidBackup` 壳层桥 | 同桌面（应用私有目录） | 扫码同步可带入授权码 | Tauri http 插件 |
| 浏览器扩展 | `src/popup/index.html` → `src/popup/popup.ts` | 扩展 storage + 推送到 `127.0.0.1:34567` | 无 | 本机 companion 服务 |

**存储三件套的名字是硬编码**，改文件名要同时改前后端：

- 前端名：`src-tauri/src/storage.rs:22-28`（`database.json` / `config.json` / `usage_stats.json` / `storage.json` / `ai-memory-v4.key`）
- 前端命令层：`src/web/v4/data.ts:17-19`（localStorage 三个 key）

---

## 2. 分层与依赖方向

```
index.html (静态骨架：license-gate / app / 6 个 modal / 移动页 / toast)
   └── v4/main.ts   ← 唯一编排层（状态、事件委托、面板生命周期、启动）
         ├── components/chat-area.ts   只渲染消息 + 模块内消息级事件
         ├── components/composer.ts    输入框渲染 + 发送/停止 + 模板
         ├── components/sidebar.ts     历史列表/搜索/选择模式/抽屉
         ├── components/insights-view.ts  统计口径 + ECharts 生命周期
         ├── components/insights-data.ts  纯派生函数（唯一有单测的 UI 侧模块）
         ├── memory.ts / api.ts / import.ts / export.ts / fork.ts / message-ops.ts / citations.ts
         ├── data.ts（双轨存储）→ db.ts（附件 IndexedDB）
         └── license.ts → Tauri 命令 → src-tauri/src/{license,storage,lib}.rs
```

三条边界约定，破坏任何一条都会引入循环依赖或状态分裂：

1. **components 不 import main**，能力通过 `createX(host, handlers)` 注入（`main.ts:570-659`、`composer.ts:25-63`）。
2. **components 不持有全局状态**，只读写 `TabState` 与 host 回调（`composer.ts:24-26` 注释）。
3. **事件委托留在 main**，面板上统一 `[data-action]` 分发（`main.ts:2969-3070+`）；消息级动作留在 chat-area 自己的 switch（`chat-area.ts:515-530`）。

---

## 3. 五条主数据流（带行号）

### 3.1 启动

`main.ts:4332` → `boot()` `4258` → `ensureLicenseGate()` `license.ts:95`（遮罩缺失直接抛错，拒绝放行）→ 8 个 `bootStep`（`4239`，单步超时 `8000ms` `4237`）：读设置 → 绑定界面 → 模板 → 用量 → 清回收站 → 加载对话 → 迁移旧数据 → 清理模拟数据 → 保存设置 → `finally` 渲染界面（`4313-4321`）。

**加启动逻辑**：插在 `boot()` 的 `bootStep` 序列里，不要写在模块顶层（顶层失败会白屏）。

### 3.2 一次发送（最值得读的一段）

| 步骤 | 位置 |
| --- | --- |
| 取输入 / 建新对话 | `composer.ts:289-322` |
| 长对话判定（>8000 字符且摘要模式） | `composer.ts:326` |
| 记忆检索（默认挂载，取 6 条） | `composer.ts:327-328` → `memory.ts:182` |
| 上下文裁剪（最近 10 条 / `inheritMode="all"` 全量） | `composer.ts:255-262` |
| 摘要替换上下文 | `composer.ts:361-370`，摘要输入截断 30000 字符 `268`，提示词 `275` |
| 记忆 Prompt 插为第一条 system | `composer.ts:374-376` → `memory.ts:257` |
| 流式生成 + usage 回调 | `composer.ts:395-408` → `api.ts:182` |
| 落库失败绝不显示「已保存」 | `composer.ts:417-426`、`main.ts:460` |
| 停止：保留已生成内容并落库 | `composer.ts:443-475` |

### 3.3 检索 / AI 搜索

`openIntentSearch()` `main.ts:956` → `refreshSearchPanel()` `856`：本地 `retrieveMemory(query, conversations, undefined, 6)` `865` → 结果卡 `868-895`（`data-cite-index` 与 AI 正文 `[n]` 对齐）→ 摘要请求 `922-935`（prompt 在 `926-930`）→ `decorateCitations` `940` → 同 query 缓存 `905-910`（`TabState.searchCachedQuery/Html`）。

聊天内检索走同一函数，但**不缓存**且 limit 固定 6（`composer.ts:328`）。

### 3.4 导入

`fileInput` → `importFile()` `main.ts:2532` → `importHistoryFile()` `import.ts:88` → `dataset.ts`：嗅探 `sniffJsonAdapter` `329`（mapping+fragments=DeepSeek，mapping+author=ChatGPT，chat_messages=Claude，其余 generic）→ 解析/分片（每 20 条让出主线程 `280`）→ 图片 Blob 写入 `db.ts:117` → `mergeImportedConversations()` `import.ts:33`（命中已有对话保留标题/分类/星标，只换 messages）→ 批量落库。

失败统一文案 `IMPORT_FORMAT_ERROR_TEXT` `import.ts:22`；移动端 >150MB 抛 `MobileImportTooLargeError` `import.ts:8,11`。

### 3.5 分支 / 重新生成 / 删除消息

- 分支：`openForkDialog` `main.ts:1320` → `createBranchFrom` `1330` → `buildBranchConversation` `fork.ts:38`（深拷贝、`[分支] ` 前缀、默认最近 10 条、`parentSessionId` 指父）。
- 重新生成：`main.ts:1647`，落点=最近一条 user 消息，`completeOnce` 非流式，结果进 `alternatives` 并切到最新候选。
- 单删：`message-ops.ts:19` 问答对范围；批量删：`exact` 索引 `44`；撤销 10 秒且比对 `current.messages !== updated.messages`（`main.ts:1524`）。

### 3.6 设置保存

`saveSettings()` `main.ts:302`：先 `normalizeSettings` `218` → 同步镜像 localStorage → 250ms 防抖后 `saveNativeSettings`（仅 Tauri）`312-316` → 刷新模型徽标/下拉。失败统一 `showSaveFailure` `460`。

### 3.7 备份 / 手机同步

- 备份：`storage.rs` `create_backup:723` / `auto_backup:278` / `restore_backup:791`（含 `rollback_all:877`）。
- 手机同步：`start_lan_sync` `lib.rs:222` → 临时 HTTP 只服务 `/api/sync/export` `146-219`（token 校验、403/429、gzip、传完即停）；手机端 `sync-import.ts:96` 扫码 → 存授权码 → 下载 → 按 id 合并回写。

---

## 4. 文件职责表

### 4.1 v4 主应用（`src/web/v4/`，行数为实测 LF 计数）

| 文件 | 行 | 职责 | 备注 |
| --- | ---: | --- | --- |
| `main.ts` | 4332 | 编排：状态、面板、事件、移动壳、启动 | 单体，风险热点 |
| `styles.css` | 5313 | 全部样式 + 主题变量 | 末尾有「强制生效层」 |
| `api.ts` | 306 | OpenAI 兼容流式/非流式、超时、错误文案 | 无单测 |
| `data.ts` | 356 | 双轨存储门面、软删/回收站、模板、设置、用量 | `web-trash` 覆盖部分 |
| `db.ts` | 209 | IndexedDB（`ai-memory-v4` v3）：会话/模板/附件 | 附件与正文分离 |
| `memory.ts` | 271 | 纯本地 TF-IDF 检索 + 记忆 Prompt | 有单测，阈值敏感 |
| `import.ts` | 185 | 导入归一化 + 幂等合并 | 有单测 |
| `export.ts` | 332 | JSON/Markdown/Docx 导出与落盘 | **无单测** |
| `license.ts` | 210 | 授权门禁与错误映射 | 无单测 |
| `types.ts` | 201 | 数据契约 + 默认设置 + Provider 预设 | 改字段从这里起 |
| `citations.ts` | 49 | `[n]` → `<sup>`，点击跳转高亮（1.4s） | 无单测 |
| `fork.ts` | 68 | 分支构造 | 有单测 |
| `message-ops.ts` | 57 | 消息删除纯函数 | 有单测 |
| `sync-format.ts` | 55 | 同步 URL 解析/gunzip/挑会话 | 有单测 |
| `sync-import.ts` | 105 | 扫码同步 | 无单测 |
| `android-bridge.ts` | 115 | 安卓壳层桥（下载/分享/SAF/状态栏） | 无单测 |
| `demo.ts` | 229 | 演示数据 | — |

### 4.2 组件（`src/web/v4/components/`）

| 文件 | 行 | 对外 API | 关键行 |
| --- | ---: | --- | --- |
| `chat-area.ts` | 551 | `createChatArea(host, options)` → 渲染消息、流式追加、滚动、多选条 | 消息卡 `258`；操作栏 `291-300`；变体 `301-311`；气泡类名 `314-318`；动作 switch `515-530` |
| `composer.ts` | 520 | `createComposer(host)` | `renderMarkup 98`；`syncPanel 136`；`send 289`；`toApiMessages 255`；`summarizeHistory 264`；`stop 497` |
| `sidebar.ts` | 683 | `createSidebar(host, options)` | 搜索 `76-86`；首屏 50 `160`；整表重渲染 `297-313`；防抖 120ms `406-416`；委托 `424-463` |
| `insights-view.ts` | 442 | `createInsightsView(host)` | 调色板 `86-97`；热力图 `147`（365 天 `158`，色阶 `179-183`）；词云 `210`（色阶 `213-215`）；`MAX_WORDS=60` `49` |
| `insights-data.ts` | 88 | 统计口径纯函数 | `filter 44`；`buildInsightsStats 60`；`sourceShare 82` |

### 4.3 通用 web 层（`src/web/`）

`dataset.ts` 949（导入适配器 + ZIP）、`keywords.ts` 750（关键词/词云派生）、`export.ts` 332（v3 版导出，**不是** v4 的）、`library.ts` 263、`search.ts` 249、`export-output.ts` 231、`export-document.ts` 202、`markdown.ts` 172（marked + DOMPurify）、`store.ts` 180、`dedup.ts` 179、`time.ts` 162、`stats.ts` 158、`tauri.ts` 159、`mobile-sync.ts` 183、`off-main-thread.ts` 73、`icons.ts` 110、`native-storage.ts` 75、`app-settings.ts` 85（v3 设置，与 v4 并存）、`tfidf-wasm.ts` 55、`lan-sync.ts` 89、`outline.ts` 53、`html.ts` 32、`platform-icons.ts` 23。

> 注意：`src/web/main.ts`（6 行）与 `src/web/styles.css`（4 行）是**标记历史位置的空壳**，不要在那里改东西（文件内注释已写明）。

### 4.4 Rust（`src-tauri/src/`）

| 文件 | 行 | 职责 | 关键入口 |
| --- | ---: | --- | --- |
| `storage.rs` | 886 | 数据目录/原子写/备份/恢复/加密配置 | 常量 `22-28`；`DB_LOCK 32`；`atomic_write 404`（`.bak` 回滚 `419-446`）；`read_json_file 449`（`.bad.json` `480`） |
| `lib.rs` | 507 | 局域网同步 HTTP、窗口与启动日志、同步 JSON | 路由 `/api/sync/export` `161`；token/限流 `170-185`；gzip 响应头 `193-202`；`start_lan_sync 222`；`run 426` |
| `license.rs` | 470 | 授权文件、HMAC 签名、激活/校验 | `payload 112`；`sign 122`；`sig_ok 128`（恒定时间比较）；`activate 311`；`verify 382` |
| `main.rs` | 5 | `run()` | — |

### 4.5 测试（`tests/`）

24 个 `*.test.ts`，映射见 §9。

---

## 5. 改动入口总表（想改 X 去哪）

> 「必跑」列默认指该行涉及的验收命令（见 §11 全称）。

### 5.1 主题与视觉

| 想改 | 入口（文件:行） | 联动点 | 必跑 |
| --- | --- | --- | --- |
| 默认主题 | `types.ts:186-190`（现 `theme:"dark"`）；`main.ts:218-245` 归一化 | `REQUIREMENTS.md:69` R10 要求默认 `system`，口径冲突 | typecheck / 手工 |
| 主题三态逻辑 | `main.ts:256` resolvedTheme、`262` applyTheme、`277` setTheme | `index.html` 主题按钮；`applyTheme` 同时写 `data-theme` 与安卓状态栏 | 手工双主题 |
| 主色/背景/边框 | `styles.css:1-125`（`:root`）；亮色 `1613-1672`（`[data-theme="light"]`） | 图表另有硬编码色：`insights-view.ts:86-97`、`179-183`、`213-215` | lint:css |
| 气泡配色/圆角 | `styles.css:32-35`（`--bubble-*`）、`1497-1511`、`4898-4930` | `chat-area.ts:314-318` 只给形状类名，颜色必须走变量 | lint:css |
| 侧边栏宽度/折叠宽 | `styles.css:45-46` | `main.ts:1895` 折叠逻辑、`1904` 响应式 | 手工拖动/折叠 |
| 断点 | `styles.css:1216`（1024）、`1223`（768）、`4936`（移动纠偏）、`5243`（移动升级） | `main.ts:3163` `isMobileLayout()`、`4278-4281` matchMedia | 手工 3 档窗口 |
| 字体 | `styles.css:40-41` | 无 | lint:css |
| 空状态/引导文案 | `main.ts:1097`（统计副标题）、`1367`（空对话）、`313`/`html` 空列表 | 移动端另有 `main.ts:4080` `updateMobileEmptyState` | 手工 |
| 修改样式后不生效 | **先看 `styles.css:4891` 起的「强制生效层」**，末尾规则压过前面 | 末尾段：`4891`、`4936`、`4962`、`5022`、`5184`、`5200`、`5209`、`5243` | lint:css |

### 5.2 对话与上下文

| 想改 | 入口 | 联动点 | 必跑 |
| --- | --- | --- | --- |
| 带多少条历史（现 10） | `composer.ts:255-262`（`slice(-10)`） | **三处同改**：面板徽标 `main.ts:1368`、上下文状态 `1382`、状态文案 `1390` | typecheck / 手工发送 |
| 摘要触发阈值（现 8000 字符） | `composer.ts:326` | 提示条显隐 `main.ts:1387`；提示文案 `composer.ts:101-104` | 手工长对话 |
| 摘要输入截断（现 30000） | `composer.ts:268` | 摘要 Prompt `275` | 手工 |
| 摘要提示词 | `composer.ts:264-281` | 摘要作为 system 插入 `361-370` | 手工 |
| 消息卡结构（页眉/正文/附件/思考） | `chat-area.ts:258-400` | 样式 `styles.css:862-1010`、`4835`（代码块） | 手工 |
| AI 操作栏 5 个按钮 | `chat-area.ts:291-300` + `515-530` | 回调接线 `main.ts:585-591` | 手工 |
| 变体 ‹ 1/2 › 样式 | `chat-area.ts:301-311` | 数据在 `main.ts:1628` | 手工重新生成两次 |
| 引用 pill / 角标 | `chat-area.ts:263-272`；`citations.ts:11`（正则可调 `CITE_MARK` `9`） | 高亮时长 `citations.ts:47`（1400ms）；样式 `styles.css:5209` | 手工点角标 |
| 删除消息语义 | `message-ops.ts:19`（问答对）、`44`（精确） | 调用 `main.ts:1554`/`1602`；撤销 `1524` | test（message-ops） |
| 重新生成 | `main.ts:1647-1723` | 非流式 `completeOnce`；`alternatives` 写入 | 手工 |
| 发送/停止按钮态 | `composer.ts:169-181` | 面板渲染 `renderMarkup:98-135` | 手工 |

### 5.3 检索与模型

| 想改 | 入口 | 联动点 | 必跑 |
| --- | --- | --- | --- |
| 检索阈值 | `memory.ts:166-176`（`MIN_SPECIFIC_HITS` / `RELATIVE_SCORE_FLOOR` / `MIN_ABSOLUTE_WEIGHT` / `MAX_REFERENCES`） | `docs/agents/errors/E05-retrieval-threshold.md`；测试 `tests/web-memory.test.ts` | test |
| 中文切词/停用词 | `memory.ts:3-29`、`137-165` | 索引缓存 `49-51`（2M token 上限） | test |
| 文档截断（200k） | `memory.ts:31-36` | 片段 `excerptFor 96` | test |
| 引用上限（现 4） | `memory.ts:176` | Prompt 编号 `257`；角标上限 `decorateCitations` 调用点 | test |
| 记忆 Prompt 文案 | `memory.ts:257-271` | 发送时插入位置 `composer.ts:374-376` | test / 手工 |
| 聊天检索条数（现 6） | `composer.ts:328` | 搜索页同样 6：`main.ts:865` | 手工 |
| 搜索摘要 Prompt | `main.ts:926-930` | 温度在 `api.ts:262` 的 `completeOnce` | 手工 |
| 模型预设（DeepSeek/Kimi/自定义） | `types.ts:180-184` | 表单预设回填 `main.ts:1773`；移动端选择器 `index.html:513` | typecheck |
| 默认 baseUrl / 模型 | `types.ts:168-172` | Provider 归一化 `main.ts:144-163` | 手工测试连接 |
| API 超时 | `api.ts:15-19`（连接 60s / 空闲 120s / 总 90s） | `createRequestGuard 118-160` 每帧重置 | 手工断网 |
| 流式温度（0.7）/ 非流式（0.2） | `api.ts:182-260` / `262-300` | — | 手工 |
| 错误文案（401/402/403/404/429/5xx） | `api.ts:43-56` | `showApiError` `main.ts:1407` | 手工 401 |
| 用量统计 | `main.ts:771-792`（`recordUsage`） | 展示 `renderSettingsUsage 2229`；存储 `data.ts:340-352` | 手工 |

### 5.4 洞察

| 想改 | 入口 | 联动点 | 必跑 |
| --- | --- | --- | --- |
| 统计口径（对话/消息/字符/活跃天） | `components/insights-data.ts:44-79` | 与 `REQUIREMENTS.md:62-66` R3–R6 对齐；测试 `insights-view.test.ts` | test |
| 平台筛选胶囊（现 4 个） | `main.ts:1070`（`IMPORT_PLATFORM_FILTERS`）、`1072-1082`（渲染） | 先看 §9 第 2 条：解析器只产出 3 个 platform，直接放开会出现永远为 0 的胶囊 | test / 手工 |
| 周期筛选 | `main.ts:1033-1046`；`insights-data.ts:38-41` | 默认 `all`、不持久化（R16） `main.ts:1021-1023` | 手工 |
| 热力图 | `insights-view.ts:147-208`（日历固定 365 `158`，色阶 `179-183`，格子 10px `191`） | 图例色阶文案 `styles.css:5068` | 手工 |
| 词云 | `insights-view.ts:210-260`；`MAX_WORDS 49` | 只统计用户提问（`includeAssistant:false` `126`） | test |
| 最近记忆（现 3 条） | `main.ts:1053-1063`（`slice(0,3)`） | 隐藏条件 `refreshDashboard 1182-1195` | 手工 |
| 数据源占比 | `insights-data.ts:82-88` | 文案 `styles.css:5078` | test |

### 5.5 数据、导入、导出

| 想改 | 入口 | 联动点 | 必跑 |
| --- | --- | --- | --- |
| 存储文件名 | `storage.rs:22-28` | `data.ts:17-19` 前端 key；备份/恢复都按名字 | Rust 编译 + 手工 |
| 原子写策略 | `storage.rs:404-447` | `.bak` 回滚 `449-483`；崩溃窗口注释 `417-418` | Rust 编译 |
| 软删/回收站（现 3 天） | `data.ts:197-259`；保留期 `247` | 启动清理 `main.ts:4294`；回收站 UI `main.ts:2453` | test（web-trash） |
| 附件库 schema | `db.ts:3-17`、`25-41` | 版本号改动必须写迁移；清理未引用 `data.ts:178-196` | 手工（fake-indexeddb 在 devDeps） |
| 导入适配器 | `dataset.ts:277-347` | `ADAPTER_LABELS 282`；`sniffJsonAdapter 329`；新增平台需同时改 `ChatPlatform`（`src/types.ts:22-32`） | test（web-import-adapters / web-dataset） |
| 导入失败文案 | `import.ts:22` | 大文件引导 `main.ts:2574` | 手工 |
| 移动端导入上限（150MB） | `import.ts:8` | `main.ts:2574` 引导；`sync-import` 兜底 | 手工 |
| 导出格式 | `v4/export.ts:10-16`（扩展名/标签）、`148`（Blob）、`234`（批量） | 选择器 `index.html:107-112`；无单测 | typecheck + 手工导出 |
| 导出失败文案 | `v4/export.ts:222-233` | `main.ts:474` 统一反馈 | 手工 |

### 5.6 授权、同步、移动/安卓

| 想改 | 入口 | 联动点 | 必跑 |
| --- | --- | --- | --- |
| 启动授权门禁 | `license.ts:95-176`；原因映射 `29-39` | `boot()` `4260`；遮罩在 `index.html:22-43` | 手工删遮罩验证拒绝放行 |
| 授权签名载荷 | `license.rs:112-126` | 旧文件兼容分支 `114-119`；**改载荷会让老用户掉线** | Rust 编译 + 手工 |
| 局域网同步端口/协议 | `lib.rs:146-219`、`222-325` | 前端 `main.ts:2167-2217`；手机 `sync-import.ts:63` | 手工双机 |
| 二维码内容 | `main.ts:2167` 组装 URL（含 `license_code`） | `sync-format.ts:1-55` 解析 | 手工 |
| 移动主页 | `main.ts:3292` `renderMobileHome`；`index.html:441-473` | 分页 60 `3172`；触底追加 `3228` | 手工窄屏 |
| 移动设置页 | `index.html:474-644` + `main.ts:4037-4079` | **桌面设置与移动设置是两套 HTML**，改设置项必须两边都改 | 手工 |
| 安卓壳桥 | `android-bridge.ts:5-115` | `MainActivity.kt` 侧；`index.html` 无 | 安卓包 |
| 桌面窗口尺寸 | `src-tauri/tauri.conf.json:16-20` | `lib.rs` 窗口创建 | tauri build |

### 5.7 结构级改动（新增功能时才用）

| 想加 | 必改的点 |
| --- | --- |
| 新标签页 kind | `types.ts:147-166` `TabState.kind` → `main.ts:685` `tabTitle`、`693` `tabIcon`、`702` `renderTabs`、`725` `setActiveTab`、`994` `closeTab`、新增 `ensureXPanel` |
| 新 `data-action` | 面板 HTML（`index.html` 或组件 renderMarkup）+ `main.ts:2969-3070` 分发（现有分发是连续 `if`，注意提前 `return`） |
| 新设置项 | 桌面 `index.html:166-289` + 移动 `index.html:474-644` + `types.ts:141-145` + `main.ts:218` 归一化 + `main.ts:302` 保存 + `data.ts:323-338` |
| 新消息字段 | `types.ts:45-73` → 导入归一化 `import.ts`/`dataset.ts` → 渲染 `chat-area.ts:258-400` → 导出 `v4/export.ts:51-92` |
| 新 Tauri 命令 | `src-tauri/src/*.rs` `#[tauri::command]` → `lib.rs:441` 的 `invoke_handler` 注册 → 前端 `data.ts:25-37` 包装 |

---

## 6. 常量与阈值总表

| 值 | 位置 | 含义 / 影响 |
| --- | --- | --- |
| `2 / 0.3 / 2 / 4` | `memory.ts:166,167,174,176` | 3 字词命中≥2、相对分数下限 0.3、**绝对加权命中量**≥2、引用上限 4 |
| 200k 字符 | `memory.ts:31-36` | 单篇文档参与索引的截断长度 |
| 2,000,000 token | `memory.ts:51` | 索引缓存上限（超出清空） |
| 3000 字符 | `memory.ts:96-135` | 片段 excerpt 上限 |
| 60s / 120s / 90s | `api.ts:15,17,19` | 连接 / 流空闲 / 总请求超时 |
| 0.7 / 0.2 | `api.ts:182-260 / 262-300` | 流式 / 非流式温度 |
| 10 条 | `composer.ts:257`（+`main.ts:1368,1382,1390`） | 滑动窗口历史条数，**4 处文案耦合** |
| 8000 字符 | `composer.ts:326`、`main.ts:1387` | 摘要提示阈值 |
| 30000 字符 | `composer.ts:268` | 摘要输入截断 |
| 6 | `composer.ts:328`、`main.ts:865` | 聊天挂载 / 搜索页取片段数 |
| 60 | `insights-view.ts:49` | 词云最多关键词 |
| 365 | `insights-view.ts:158` | 热力图天数（不随周期筛选） |
| 3 | `main.ts:1062` | 最近记忆卡条数 |
| 3 天 | `data.ts:247` | 回收站自动物理清理 |
| 50 / 120ms / 60 | `sidebar.ts:160,406-416`；`main.ts:3172` | 首屏条数 / 搜索防抖 / 移动分页 |
| 150MB | `import.ts:8` | 移动端导入上限 |
| 10 | `fork.ts:8` | 分支「最近 10 条」 |
| 1400ms | `citations.ts:47` | 角标跳转高亮时长 |
| 250ms | `main.ts:316` | 设置写盘防抖 |
| 8000ms | `main.ts:4237` | 单个启动步骤超时 |
| 30s | `sync-import.ts:17` | 扫码同步下载超时 |

---

## 7. 可安全修改的细节（低风险清单）

满足以下任一条件的改动，影响面都在本模块内，不会碰数据契约：

1. **文案**：`composer.ts:98-135`（placeholder/提示）、`main.ts:1095-1099`（统计头部）、`1364-1367`（对话元信息）、`chat-area.ts:322-328`（角色标签）、`api.ts:43-56`（错误话术）、`import.ts:22`（导入兜底）。
   例外：`IMPORT_FORMAT_ERROR_TEXT` 与授权文案属于「用户可见承诺」，不要为了顺口改掉含义。
2. **颜色 token**：只在 `:root`（`styles.css:1-125`）和 `[data-theme="light"]`（`1613-1672`）里加/改，别在规则里写 hex。图表色在 `insights-view.ts:86-97/179-183/213-215`，是代码里的十六进制，**不受 css-lint 管辖**，改完要目测双主题。
3. **间距/圆角/宽度**：`--radius-sm|--radius|--radius-lg`（`42-44`）、`--sidebar-width*`（`45-46`）、断点三处（`1216/1223/5243`）。
4. **图标**：`src/web/icons.ts:5-40` 的 `IconName` 联合类型 + 同文件内联 SVG；平台图标是 `src/web/assets/platforms/*.png`（9 张）。改图标名要同步 `main.ts:693` `tabIcon`、`sidebar` 分类图标映射。
5. **Provider 预设**：`types.ts:180-184`（label/baseUrl/model 三项），新增预设要同时扩 `ProviderPreset` `124`、表单 `index.html:341-349` 与移动端 `index.html:513-517`。
6. **纯 UI 数量上限**：`MAX_WORDS`、最近记忆 3 条、首屏 50、移动分页 60、词云字号区间（`insights-view.ts` 系列配置）——改这些不影响检索与存储。
7. **空状态/引导**：`main.ts:4080`、`1097`、`chat-area` 空列表分支；不需要动逻辑。
8. **演示数据**：`demo.ts`（229 行）整份可替换。

**不属于「安全」的细节**（改了要连带）：主题默认值（与 R10 冲突）、上下文条数（4 处文案）、引用编号（Prompt 与渲染必须一致）、任何 `MIN_*` 阈值（有单测守护）。

---

## 8. 硬不变量（禁止单方面改）

| # | 不变量 | 为什么 | 守护 |
| --- | --- | --- | --- |
| 1 | 版本三处一致（`package.json` / `tauri.conf.json` / `Cargo.toml`） | 安装器版本与关于页/升级检测 | `docs/agents/project-memory.md:233` 清单 |
| 2 | `dist-web` 与 `dist-tauri` 同时成立 | 两套产物是交付物 | `npm run build:web` + `build:tauri-web` |
| 3 | 构建产物不入库，放 `dist-release/<ver>/` | 仓库体积与可追溯 | `.gitignore` + 提交前 `git status` |
| 4 | 数据只在本机，不上传 | 产品承诺（离线记忆） | 无网络调用点可查 |
| 5 | 费用/价格统计不得加回 | 已明确移除的产品决策 | 无费用字段（`UsageStats` 只有 token） |
| 6 | `database.json` 读改写必须串行（`DB_LOCK`） | 并发会互相覆盖 | `storage.rs:30-32` |
| 7 | `atomic_write` 必须保留 `.bak` 回滚与大小校验 | Windows 不能原子覆盖，否则可能读成空库 | `storage.rs:404-483` |
| 8 | 授权遮罩缺失时必须抛错、拒绝放行 | 否则等于免费解锁 | `license.ts:95-176` |
| 9 | 检索准入必须卡「绝对加权命中量」 | 归一 score 会让泛化词混入 | `tests/web-memory.test.ts`、`docs/agents/errors/E05-retrieval-threshold.md` |
| 10 | 引用编号 `[n]` 必须与来源卡一一对应 | 点角标要跳到正确来源 | `citations.ts:11-25`、`main.ts:878` |
| 11 | 消息删除必须保留问答对/精确索引语义 | 误删会破坏上下文 | `tests/message-ops.test.ts` |
| 12 | 删除前 10 秒撤销必须比对 `messages` 引用 | 否则覆盖用户新内容 | `main.ts:1524-1553` |
| 13 | 落库失败绝不显示「已保存」 | 假成功会导致数据丢失 | `composer.ts:417-426`、`main.ts:460` |
| 14 | 分支必须深拷贝 + 清 `importedFrom/inheritMode` | 否则分支变「阅读记录」或改父对话 | `fork.ts:27-67` |
| 15 | CSS 三条规则（hex/`!important`/渐变） | 主题可维护性与设计基线 | `npm run lint:css` |

---

## 9. 口径不一致与可改点（已确认，未改代码）

| # | 现象 | 证据 | 建议 |
| --- | --- | --- | --- |
| 1 | 默认主题 `dark`，需求 R10 写 `system` | `types.ts:189` vs `REQUIREMENTS.md:69` | 产品决策后再改；改时同步 `normalizeSettings` 与文档 |
| 2 | 洞察平台胶囊只有 4 个（全部/DeepSeek/ChatGPT/Claude），R1 白名单 9 个 | `main.ts:1070-1082`、`src/types.ts:22-32`、`src/core/platform-adapters.ts:365-372` | **不是笔误**：v4 解析器只产出 `deepseek/chatgpt/claude` 三种 `platform` 值，generic 兜底也归 `deepseek`。直接放开胶囊会得到 6 个永远为 0 的分类。要展示 9 平台，先扩 `platform-adapters` 的识别与 `platform` 赋值 |
| 3 | 扩展 manifest 版本 1.13.0，主应用 4.1.6 | `vite.config.ts:9` vs `package.json:3` | 两条产品线各自版本，不要强行统一，但发版说明要区分 |
| 4 | 两套设置并存：v4 `AppSettings` 与 v3 `app-settings.ts` | `v4/types.ts:141-145`、`src/web/app-settings.ts:6-30` | v3 仅扩展用；改 v4 设置别去改 v3 默认值 |
| 5 | 「只统计本机 IndexedDB 中的对话」文案，桌面实际读 `database.json` | `main.ts:1097` | 文案可改，但注意 R16 的「本机」表述 |
| 6 | 注释说「导入只支持这三个平台」，实际有 generic 兜底 | `main.ts:1069` vs `dataset.ts:277,346` | 注释按现状校正即可 |
| 7 | `src/web/main.ts` / `styles.css` 是 V3 空壳 | 两文件头注释 | 不要在此处改；可择机 `git rm` |
| 8 | `system` 主题只读取一次系统偏好，不监听变化 | `main.ts:256-260`（`resolvedTheme` 无 `change` 监听） | 切系统深浅色后需重启/刷新才生效；要实时跟随须加 `matchMedia().addEventListener("change", applyTheme)` |

---

## 10. 风险热点

1. **`main.ts` 4332 行单体**：事件全部堆在 `bindEvents`（`2620-3120`），分发是连续 `if`；新增 action 容易漏 `return` 导致后续分支误执行（`main.ts:3057-3070` 已有先 `return` 的模式可参照）。
2. **CSS 覆盖层**：同一属性在 `1612`、`4891`、`4936`、`5243` 多处被重写，改前面的规则可能完全无效；定位用 DevTools 的 computed 来源行，而不是搜第一个匹配。
3. **双构建链**：`vite.web.config.ts` 用 `inlineDynamicImports:true`，任何动态 `import()` 在单文件里都会内联；`jszip` 仍被 `dataset.ts` 静态引用（E06），单文件体积受影响。
4. **桌面/移动两套设置 HTML**：`index.html:166-289` 与 `474-644` 是两份独立 DOM，任何设置项都要双改，否则一端看不到。
5. **图表主题**：ECharts 的 `palette()` 每次 `refresh` 才生效（`insights-view.ts:86`），改主题后必须触发 `refreshAllCharts`（`main.ts:3789`）。
6. **启动顺序**：`boot()` 里任何一步抛错会被 `bootStep` 吞掉并继续，但 `finally` 之前若 license 未通过会直接 `return`（`4261-4264`）——调试「界面不出现」先看这里。

---

## 11. 测试映射与覆盖缺口

| 测试 | 覆盖模块 |
| --- | --- |
| `web-memory.test.ts` | `v4/memory.ts`（阈值、片段、Prompt） |
| `message-ops.test.ts` | `v4/message-ops.ts` |
| `web-fork.test.ts` | `v4/fork.ts` |
| `insights-view.test.ts` | `v4/components/insights-data.ts`（口径） |
| `web-trash.test.ts` | `v4/data.ts`（软删/恢复/清理） |
| `web-import-adapters.test.ts` | `v4/import.ts` + `dataset.ts`（嗅探/合并） |
| `web-sync-format.test.ts` | `v4/sync-format.ts` |
| `web-dataset.test.ts` | `dataset.ts` |
| `web-export.test.ts` | `src/web/export.ts`（v3 导出，**不覆盖 v4/export.ts**） |
| `export-output.test.ts` | `src/web/export-output.ts`、`library.ts` |
| `web-document-export.test.ts` | `export-document.ts`、`core/zip-builder.ts` |
| `web-enhancements.test.ts` | `dataset` / `library` / `search` / `stats` |
| `web-keywords.test.ts` | `keywords.ts` |
| `web-time.test.ts` | `time.ts` |
| `web-outline.test.ts` | `outline.ts` |
| `web-dedup.test.ts` | `dedup.ts` |
| `app-settings.test.ts` | `src/web/app-settings.ts`（v3） |
| `adapter` / `platform-adapters` / `reader` / `official-export` / `zip-builder` / `classifier` / `time-range` | `src/core/*`（扩展线） |

**没有单测的 v4 模块**：`main.ts`、`api.ts`、`export.ts`、`license.ts`、`citations.ts`、`db.ts`、`sync-import.ts`、`android-bridge.ts`、`components/{chat-area,composer,sidebar,insights-view}`。

改这些模块时，验收只能靠 §12 的手工回归清单；这也是「改细节前先确认自己改的是不是无测试区」的原因。

---

## 12. 验收命令与手工回归

### 12.1 命令（按顺序）

```powershell
npm run typecheck
npm run test
npm run lint:css
npm run build:web          # dist-web 单文件
npm run build:tauri-web    # dist-tauri 多 chunk
```

桌面安装包（照抄 `docs/agents/project-memory.md` §3，不要自创参数）：

```powershell
npm run tauri build
```

版本一致性（三处 + Android 标签）：

```powershell
Select-String -LiteralPath package.json -Pattern '"version"'
Select-String -LiteralPath src-tauri\tauri.conf.json -Pattern '"version"'
Select-String -LiteralPath src-tauri\Cargo.toml -Pattern '^version'
Get-Content -LiteralPath src-tauri\gen\android\app\tauri.properties
```

### 12.2 手工回归清单（改前端后至少跑一遍）

1. 启动：授权通过后 1s 内出界面；`boot-skeleton` 消失。
2. 主题：三态切换，刷新后保持；亮色下代码块仍是深底白字。
3. 发送：新对话 → 流式 → 停止 → 内容保留并落库；断网报错文案正确。
4. 记忆：开关关闭后请求体里没有 system 记忆段；开启后 AI 回复出现来源 pill，点 `[1]` 能跳转高亮。
5. 搜索：本地片段 6 条以内；重复回车命中缓存不重复计费。
6. 导入：DeepSeek 官方 ZIP / ChatGPT conversations.json / 重复导入「已更新 N 条」。
7. 洞察：切平台/周期，统计卡与热力图/词云同步；最近记忆按引用数排序。
8. 分支：从某条 AI 回复建分支，标题带 `[分支] `，父对话不被改。
9. 回收站：删除 → 撤销 10s → 恢复；超 3 天启动自动清理。
10. 双端：桌面设置项在移动全屏设置页同样可见可改（反之亦然）。

### 12.3 改动自检

- [ ] 改的是「无测试区」还是「有单测区」？有单测先跑对应测试。
- [ ] 是否触碰 §8 任一条不变量？
- [ ] 是否需要同时改 4 处文案（上下文条数）、2 套设置 HTML、2 条构建链？
- [ ] CSS 是否只动了 token 块，且 `lint:css` 无新增违规？
- [ ] 行号定位是否已按函数名重新确认（而不是照抄本文行号）？

---

## 13. 三个走查示例（把地图用一遍）

### 13.1 把默认主题改成 `system`

需要动 4 处，漏一处就会出现「首屏深色闪一下」或「坏值回落到 dark」：

1. `src/web/v4/types.ts:189`：`theme: "dark"` → `theme: "system"`。
2. `src/web/v4/main.ts:242`：归一化的兜底 `: "dark"` → `: "system"`（否则任何非法值仍回 dark）。
3. `src/web/index.html:2` 的 `<html data-theme="dark">` 与 `index.html:6` 的 `<meta name="color-scheme" content="dark">` 只影响**首屏**：
   - 保持 `dark` = 亮色系统用户会看到一次深色闪屏；改成 `light` 则反过来。没有两边都不闪的静态写法。
   - 想缩短闪屏：在 `main.ts` 模块顶层（`settings = loadSettings()` 之后、`boot()` 之前）直接调用 `applyTheme()`，别等 `boot` 的「绑定界面」步骤（`main.ts:4283`）。
   - 不要用 `<head>` 内联脚本预设主题：Tauri 的 CSP 是 `script-src 'self'`（`tauri.conf.json:26`），内联脚本会被拦。
4. 若要「跟随系统实时变化」：`main.ts:256-260` 只读一次 `matchMedia`，需在 `applyTheme` 之后注册
   `window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => { if (settings.theme === "system") applyTheme(); })`。

验证：清掉 localStorage `ai-memory-v4-settings`（或换浏览器 profile）→ 首屏无深色闪动 → 系统切浅色后界面跟着变（加了第 4 步才实时）→ 移动设置页 WINTER/STARRY 徽标与选中态同步（`main.ts:269-274`）。

### 13.2 让洞察页出现 9 个平台胶囊

只改 UI 是**错误做法**（会出现 6 个永远 0 条的胶囊）。正确的顺序：

1. 先扩解析：`src/core/platform-adapters.ts:351` `parseUniversalItem`（现在只返回 deepseek/chatgpt/claude，generic 归 deepseek `365,372`），让 gemini/kimi/doubao/yuanbao/qwen/glm 能被识别并写入 `platform`。
2. 再放开筛选集：`main.ts:1070` 的 `IMPORT_PLATFORM_FILTERS` 改为全部 `PLATFORM_META` 的 id（或直接删掉这个 Set，用 `PLATFORM_META`）。
3. 图标已齐：`src/web/platform-icons.ts:13-23` 有 9 个 PNG，`platformPillsHtml` 会自动取。
4. 顺序与文案来自 `PLATFORM_META`（`src/types.ts`），不需要在 main 里再写死。
5. 测试：`web-import-adapters.test.ts`（识别）→ `insights-view.test.ts`（口径）；手工：导入一份混合平台数据后逐个点胶囊，数字应非 0 且总和等于「全部平台」。

### 13.3 把滑动窗口从 10 条改成 20 条

代码 1 处 + 文案 3 处：

| 位置 | 改什么 |
| --- | --- |
| `composer.ts:257` | `history.slice(-10)` → `slice(-20)`（这是唯一真正影响请求体的地方；`inheritMode==="all"` 时仍全量） |
| `main.ts:1368` | 徽标字符串 `"CONTEXT · 10 MSG"` |
| `main.ts:1382` | `Math.min(10, conversation.messages.length)` |
| `main.ts:1390` | 长对话状态文案（若措辞含条数） |

验证：开一段 30 条消息的对话 → 顶部徽标显示 20 → 打开 DevTools Network 看请求体 `messages` 长度（user+assistant 各计 1，system 不计）；`typecheck` 通过即可，无单测覆盖此路径。

---

## 14. 本次未读透的部分（写改动前的补课清单）

以下区域只做了函数级定位（名字 + 行号 + 职责），没有逐行读完；要动它们之前建议先补读：

| 区域 | 范围 | 为什么值得读 |
| --- | --- | --- |
| 移动壳 | `main.ts:3177-3776`（分页、批量、视图切换、键盘 inset、`initMobileShell`）、`3978-4036`（长按菜单）、`4163-4238`（安卓返回栈） | 与桌面共用状态，改一处容易只在桌面生效 |
| 数据目录与迁移 | `storage.rs:61-395`（目录迁移、`collect_files`、`copy_dir_for_migration`）、`505-886`（会话 CRUD、模板、备份、恢复、回滚） | 迁移逻辑改错会丢用户数据 |
| 授权远端协议 | `license.rs:145-430`（读/写授权、机器码、激活/校验 HTTP、离线判定） | 与后台接口约定耦合 |
| 局域网同步细节 | `lib.rs:240-400`（端口选择、会话、二维码 URL 组装、日志） | 只在会话期间开放，改动需真机验证 |
| 导入解析细节 | `dataset.ts:349-856`（单会话解析、ZIP 索引、图片提取、去重、来源合并） | 平台格式一变就要改这里 |
| 关键词/词云派生 | `src/web/keywords.ts`（750 行） | 词云口径的真正实现，`insights-view` 只是调用 |
| 扩展线 | `src/core/*`、`src/popup/*`、`src/content/*` | 与 v4 完全独立，本文档不覆盖 |

### 建议的下一步（按收益排序）

1. **补 3 个有单测的缺口**：`v4/export.ts`（导出格式回归）、`v4/citations.ts`（角标边界）、`api.ts` 的 `apiErrorText`（状态码映射）——都是纯函数或近纯函数，测试成本低。
2. **把 `main.ts` 的移动壳拆出**：`initMobileShell`（约 1400 行）已自成体系，是单体里最独立的一块。
3. **把「上下文条数 / 记忆条数 / 摘要阈值」抽成一处常量**：现在散在 `composer.ts` 与 `main.ts` 的 4 个位置，容易改漏。


