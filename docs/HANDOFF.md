# V4.0 交接记忆（新对话请先读这份）

> 用途：当前对话无法直接“复制到新会话”。把本文件路径或下方“新对话提示词”带到新对话，即可恢复必要的项目记忆。
> 最后更新：2026-10-29（m17664 全局 UI 清理完成后）
> **v4.1.0-ui 覆盖说明（2026-11-02）**：本文视觉与交互段落均为历史记录，已由 `REQUIREMENTS.md` + `IMPLEMENTATION.md` + `stitch/` 取代（气泡、56px 折叠、大纲出现条件、主题色等不再适用）；业务约束仍以 `REQUIREMENTS.md` 为准。

## 1. 项目位置与现状

- 项目根目录：`E:/harness/deepseek-organizer`
- 产品：**AI 记忆中枢 · Memory Terminal V4.0**
- 桌面端：Tauri 2（Windows）；前端：**vanilla TypeScript + DOM**，不是 React/Vue
- 样式：原生 CSS + Tailwind utility（`tailwind.config.cjs`、`postcss.config.cjs`、`@tailwind utilities`）
- 当前版本：V4.0；单文件网页构建产物：`dist-web/index.html`
- 数据层：Tauri native `database.json` / `config.json` / `usage_stats.json`；浏览器回退 IndexedDB/localStorage
- 费用/价格统计已全部移除，不要再加回来

## 2. 已完成的关键需求

### m17436：Tailwind 阅读/对话重构
- 消息气泡改 Tailwind utility：
  - AI：`bg-[#161b22] border border-[#30363d] text-[#c9d1d9] rounded-2xl rounded-tl-sm p-4 max-w-[85%]`
  - 用户：`bg-blue-600 text-white rounded-2xl rounded-tr-sm p-4 max-w-[85%] self-end`
- 标签前缀：`[📖 阅读]` / `[💬 对话]`；继承分支标题直接 `[继承]`
- 继承分支：最近 10 条 / 完整历史；克隆到新标签，原对话不变
- 大纲：消息数 > 10 时出现，点击滚动，IntersectionObserver 高亮
- composer 100–260px 自动增高，底部工具栏为模型 / 记忆 / 模板 / 发送

### m17664：全局 UI 清理（刚完成）
- Toast 统一变量：
  - 暗色 `#1f2937` 白字、1px 浅边框、阴影
  - 亮色白底黑字、细边框/阴影
  - `showToast(message, kind)` 带 `✓ / ! / i` 图标
- 记忆开关改为 `role="switch"`：开启蓝轨道，关闭灰轨道；状态与 Toast 同步
- Markdown 代码/表格/引用、亮色面板、输入框等改 CSS 变量；AI 代码块/表格暗色不再白底
- 左侧历史列表**删除继承下拉框、消息数、IMPORT 标记**，只保留标题、时间、图钉
- 手机同步接回 V4：侧栏「手机同步」→ `start_lan_sync` Rust 命令 → 二维码；关闭弹窗停止服务
- 去掉重复窗口最大化按钮，修复气泡宽度，完善底部工具栏

## 3. 关键文件

```
src/web/v4/
├── main.ts        标签、聊天、RAG、模板、全局 UI、Toast、手机同步
├── styles.css     主题变量、Toast、Toggle、Markdown、响应式
├── api.ts         OpenAI 兼容流式 API
├── data.ts        Tauri native + browser fallback
├── types.ts       UniversalConversation / AppSettings / TabState
├── import.ts      JSON/ZIP → UniversalConversation
├── memory.ts      TF-IDF 本地记忆检索
└── demo.ts        内置示例记忆

src/web/index.html 侧栏/设置/手机同步/模板/继承弹窗 DOM
src-tauri/src/lib.rs  start_lan_sync / stop_lan_sync（8081–8091）
src-tauri/src/storage.rs  native 数据文件与目录迁移
```

### 最近改动位置
- `src/web/v4/main.ts:305` `showToast`
- `src/web/v4/main.ts:1929` 手机同步 `openLanSync / closeLanSync`
- `src/web/v4/main.ts` `itemHtml` 左侧历史极简结构
- `src/web/v4/styles.css:745` Toast；`:1751` Toggle/手机同步 CSS
- `src/web/index.html` `#lan-sync-modal`、`#lan-sync-button`

## 4. 验证状态（最后实测）

- `npx tsc --noEmit`：通过
- `npm test`：17 个测试文件 / 112 用例通过
- `npm run build:web`：`5,058.11 kB`，gzip `1,803.26 kB`
- CDP 验收：
  - 暗色 Toast 背景 `rgb(31,41,55)`、白字、带图标
  - 亮色 Toast 白底黑字
  - 记忆开关 `aria-checked` 切换正确，Toast “已关闭/已开启”
  - 左侧继承下拉数量 0
- 手机同步弹窗 UI 已用二维码截图验证；**真实手机 + Tauri 局域网传输未在浏览器环境点测**

## 5. 必须保留的约束与决策

> **v4.1.0-ui 覆盖说明（2026-11-02）**：本节是当时约束的历史记录。其中第 5 条「左侧历史只保留标题、时间、图钉；不要再添加…消息数」已被 v4.1.0-ui 裁决作废——侧栏改为两行列表（标题 + API/IMPORT 标签 + 日期 · 消息数 + 分支数）。第 1 / 2 / 3 / 4 / 6 条继续有效。

1. **不要引入 React/Vue/Shadcn 等外部 UI 运行时**。V4 是 vanilla TS+DOM；若用户要求 React/Vue 组件，只能明确说明需要框架迁移，或给出同等原生实现。
2. **不要恢复旧 companion 服务**：旧 `/api/session`、`/api/import`、Chrome 扩展中转都不参与 V4。
3. 唯一允许的本地 HTTP 是用户主动打开的「手机同步」；关闭弹窗必须停止。
4. 用户界面不允许黑底黑字/白底白字；Toast、AI 代码/表格/引用必须用主题变量。
5. ~~左侧历史只保留标题、时间、图钉；不要再添加继承下拉、消息数等冗余。~~ **v4.1.0-ui 已作废**：改为两行列表（标题 + API/IMPORT 标签 + 日期 · 消息数 + 分支数）。
6. 费用/金额/单价统计已删除，不要复活。

## 5.1 首发前五项修补（2026-10-29）

审查报告里被判「只能修 5 个」的阻塞项已落地（只读审查 + 手工改代码，**本机 pwsh / win_bash 均不可用，未跑 tsc / test / build，需在有构建环境的机器上补验证**）：

1. **启动不再误删真实对话**：`src/web/v4/main.ts` 的 `isLegacyMockConversation` 只认 `model === "mock-model"`（对话或任一消息），删掉「标题含 mock」「providerName 含 mock」两条模糊规则；清理用 `localStorage["memory-terminal.purged-legacy-mock.v1"]` 保证只跑一次，`isLegacyMockProvider` 也只认 `mock-model` / `mock*` id。
2. **停止生成保留内容**：`sendMessage` 增加 `isAbortError()`，catch 里 AbortError 单独分支——把已生成的 `latest` 写回 `assistantMessage.content` 并落库，toast「已停止生成」，不再走 `showApiError`（原先会弹英文 `The user aborted a request.` 并删掉整条回答）。
3. **亮色主题不再黑块**：`main.ts` 的 `bubbleClass` 删掉 `!bg-[#161b22] !text-[#c9d1d9] !border-[#30363d]`（Tailwind `!` 会生成 `!important`，压过亮色覆盖）与 `!bg-blue-600 !text-white`，颜色统一由 `--bubble-ai/--bubble-user` 变量控制；`styles.css` 把 `.conversation-panel` 的 `#0d1117` 改为 `var(--bg)`，:`root` 的 `--bubble-ai` 调成 `#161b22 / #c9d1d9` 保持暗色观感不变，删掉重复的“Light theme message surfaces”覆盖块。
4. **40MB 导入不再冻结主线程**：新增 `src/web/off-main-thread.ts`（>600k 字符走 Blob Worker + 30s 超时）；`v4/data.ts` 删除本地同名实现改为共用；`dataset.ts` 的 `importDatasetFile` 只 `arrayBuffer()` 读一次文件（哈希与解析共用同一份字节，删掉重复 `file.text()`/`hashFile` 全读），`importJsonFile` / `importZipFile` 改用 Worker 解析，并加 UTF-8→GBK 编码回退（BOM 由 TextDecoder 处理）。
5. **重复导入去重**：`v4/import.ts` 对话 id 由 `import:${source.id}:${sessionId}`（`source.id` 每次随机，必然重复入库）改为 `import:${platform}:${sessionId}`；`main.ts` 的 `importFile` 按 id 与 `title+createdAt` 双重过滤已存在的对话，toast 汇总「已导入 N 条，跳过 M 条重复」。

同一轮只读复核（subagent）又查出 11 处，已全部补掉：

- `dataset.ts` 的 GBK 回退原来是死代码（GBK 字节按 UTF-8 解码成 U+FFFD 仍能 parse 成功）→ `parseImportedJson` 改为优先用 GBK 文本、ZIP 内 `data.json` 改按字节读后统一解码；
- `import.ts` 的 id 撞车（适配器无 sessionId 时兜底成 `session-unknown`，同批多条会互相覆盖）→ 常量兜底改用 `createdAt + 标题哈希`，批内撞车追加序号；
- 摘要阶段点停止无效（`activeAbort` 在摘要之后才创建）→ 控制器提前到 `try` 之前，`summarizeHistory` 透传 `signal`；
- abort 分支补上 `summaryMode.delete` / `clearApiError` / `refreshDashboard`，与成功路径收尾一致；
- `isLegacyMockProvider` 去掉 `id === "mock" / id.startsWith("mock-")` 模糊匹配，`purgeLegacyMockArtifacts` 里重复写配置的死代码删除；
- 亮色 AI 气泡边框 `--border-soft`（对比度 1.05:1）改回 `--border`；
- `parseJsonOffMainThread`：小文件分支改为真正返回 Promise（原为同步抛错）、Worker 创建失败清理 Blob URL、补 `onmessageerror`、导出 `OFF_MAIN_THREAD_THRESHOLD` 供进度文案判断；
- 导入去重指纹加上「消息条数 + 首条内容前 40 字」，避免同标题同秒对话被误判为重复。

仍未修（已知、非本批范围）：
- 搜索：长词 650ms 自动开「AI 搜索」标签，且**每次切回该标签都会重新调用一次付费 `completeOnce`**（`v4/main.ts:612-615` `ensureSearchPanel` → `refreshSearchPanel` → `:680`）；
- `src/web/v4/api.ts` 全链路没有超时（只透传 signal），断网时 `error.message` 直接显示英文 `Failed to fetch`；
- 写盘失败静默：`v4/data.ts:38-42` `writeLocal` 空 catch；
- 换数据目录迁移是「逐文件 rename 后删源、最后才写配置」，失败无回滚；`storage.rs` 原子写先 rename 到 `.bak` 再 rename tmp，崩溃窗口内 `read_json_file` 不查 `.bak` → 可能读成空库；
- 手机同步并发 `start` 端口泄漏（`lib.rs:242-256` 锁外 bind）；传输成功后不自动停（与 `index.html` 文案不一致）；
- `#toast{pointer-events:none}`（`v4/styles.css:764`）导致 Toast 里的「撤销」按钮点不到；
- `v4/styles.css` 仍引用 14 个从未定义的变量（`--line/--surface/--text-main/--warning/...`），`.code-copy/.md-image` 无样式；
- Worker 路径对大字符串做结构化克隆，40MB 文件峰值内存约 300–500MB（可改为传字节 + transfer，未做）；
- 重构遗留：旧版 `src/web/main.ts`（约 4.7k 行）与 `src/web/styles.css`（约 5k 行）已无入口引用（`index.html` 只载 v4），仍在仓库里；Chrome 扩展开采链路仍指向已废弃的 `http://127.0.0.1:34567`（`src/content/companion-sync.ts:4`），V4 不再提供该服务。

## 5.2 首发 8 项功能/修补（2026-10-29 晚）

同样只做静态修改，**未跑 `tsc` / `npm test` / `npm run build:web`**（本机 shell 不可用）：

1. **单篇导出**：新增 `src/web/v4/export.ts`；阅读页头部 `导出 ▾` 下拉（`v4/main.ts` 的 `conversation-head-actions`）→ JSON / Markdown / Word；写盘复用 Rust `write_output_zip`（`storage.rs:272` 白名单已加 `docx`），统一落到 `<数据根目录>/output/`；文件名 `sanitizeFileName()` 去 `\ / : * ? " < > |`、截断 80 码点、空标题 `untitled`，加 `_YYYYMMDD_HHmm` 后缀；Toast「成功 N 个」+「打开文件夹」（`#toast` 可点已在 5.2-7 修好）。
2. **多选导出**：左侧 `☑ 选择模式`（`index.html` `#select-mode-button`）+ `#selection-bar`（已选 N 项 / 格式下拉 / 取消 / 导出选中）；`main.ts` 的 `toggleSelectionMode` / `toggleConversationSelection` 与 `exportSelectedConversations`；多篇或多格式打成 `<批次>_<YYYYMMDD_HHmm>.zip`，内含 `manifest.json` + `index.md`（`exportConversations()`）。
3. **打开输出文件夹**：设置页「数据与安全」新增 `#open-output-dir` → `openOutputFolder()`（先 `get_output_dir`，Rust 会 `create_dir_all`，再 `shell.open`）。
4. **Fork 替换继承**：删掉顶部「创建继承分支」按钮与所有继承文案；AI 气泡 hover 出 `⑂`（`messageHtml` 的 `message-fork`），弹窗二选一（最近 10 条 / 全部历史，后者红字 `⚠ 消耗大量 Token`，`index.html` `#inherit-modal`）；新 Tab 标题 `[分支] 原标题`，只复制到该消息为止；`src/web/v4/fork.ts` 的 `buildBranchConversation()` 深拷贝消息并给每条打 `forkId` / `forkFromMessageId`，对话字段 `parentSessionId` 指向父对话。
5. **分支标记**：`v4/types.ts` 加 `forkId?`、`forkFromMessageId?`、`parentSessionId?`；左侧分支对话标题前 `⑂` 图标可跳父对话；父对话标题下「⑂ 已派生分支 / 查看子分支」；原对话完全只读不改。
6. **写盘失败不再静默**：`v4/data.ts` 新增 `SaveFailedError`（消息「保存失败，请检查数据目录权限或磁盘空间」），`commitConversations()` 先落盘成功再更 `cache`；`main.ts` 统一 `showSaveFailure()`，并修掉发送/停止/错误/置顶/示例/撤销恢复/模板/设置等全部 `.catch(() => undefined)`。
7. **Toast 可点**：`v4/styles.css` 末尾 `#toast.is-visible { pointer-events: auto; }`（`#toast{pointer-events:none}` 仍在，隐藏时不可点）。
8. **搜索不再自动烧钱**：`handleSearchInput` 去掉长词 650ms 自动开标签；只保留「✦ 用 AI 搜索」按钮、搜索框 Enter、`Ctrl/Cmd+Enter`；`refreshSearchPanel` 命中 `tab.searchCachedQuery` 直接复用 HTML，`searchPendingQuery` 防重复请求，只有 query 变更并再次确认才发新 `completeOnce`。

仍未做（已在 5.3 说明处置）：Word 依赖 `docx`（`package.json` 已加 `^9.5.1`，需 `npm install` 后才有类型）。

## 5.3 首发前 P0/P1 补齐（2026-10-29 深夜）

同样是静态修改，**未跑 `tsc` / `npm test` / `cargo check` / `npm run build:web`**（本机 shell 不可用）：

1. **API 请求有超时、错误有中文**（`src/web/v4/api.ts` 重写）：`createRequestGuard()` 统一管超时——连接 60s、流式两帧间空闲 120s（每收到一帧重新计时，长回答不会被总时长误杀）、非流式 90s；用户点停止仍抛原始 `AbortError`（`firedByTimer && !abortedByUser` 区分），不会误报成超时。`translateNetworkError()` 把 `Failed to fetch`/`Load failed`/`TypeError`/`TimeoutError` 翻成中文；`apiErrorText()` 补 402/403/404/429/5xx 映射。
2. **原子写不再丢库**（`src-tauri/src/storage.rs`）：`atomic_write()` 写完 tmp 后校验落盘大小再删 `.bak`，失败自动回滚；`read_json_file()` 主文件缺失/损坏时用 `.bak` 恢复并写回主文件（崩溃窗口不再读成空库）；`write_config()` / `write_data_file()` 复用同一套原子写，不再「先 remove 再 rename」。
3. **换目录不再半途丢数据**（`storage.rs`）：`copy_dir_for_migration()` 递归复制子目录、只复制不删除，冲突时保留较新文件；`set_storage_path()` 先全部复制 → 写配置 → 成功后才删旧文件，配置写失败则回滚掉刚复制的目标文件；旧文件删不掉只记日志，不让整体失败。
4. **手机同步端口不再泄漏**（`src-tauri/src/lib.rs`）：`start_lan_sync` 把「停旧服务 → bind → 装新服务」放进同一把 `session` 锁，并发 start 不会再各自 bind 后互相覆盖；`handle_lan_sync_request()` 在 `sent` 后置位 stop 标志，传输成功即停止监听（与弹窗文案一致）。
5. **CSS 变量补齐**（`src/web/v4/styles.css`）：`:root` 增加 14 个兼容别名（`--line/--surface/--muted/--text-main/--warning/--success/--info/--font-mono` 等，全部映射到已有主题变量，亮色自动跟随），模型卡无边框、骨架屏无背景一并修掉；补 `.code-copy`（代码复制按钮）、`.md-image`、`.md-image-blocked/error` 三类此前完全没有样式的元素。
6. **V3 死代码清理**：`src/web/main.ts`（约 4.7k 行）与 `src/web/styles.css`（约 5.9k 行）全仓已无引用，改成空壳注释文件（要彻底删直接 `git rm`）；`src/web/v4/main.ts` 里「发送 / 上下文继承」注释改为「分支」。
7. **新增测试**：`tests/web-fork.test.ts`（9 个用例）覆盖 `stripBranchPrefix`/`branchTitle`/`buildBranchConversation` 的切片数量、越界收敛、id 与 `parentSessionId`、深拷贝隔离。

仍未做：Chrome 扩展的 `src/content/companion-sync.ts` 仍指向已废弃的 `127.0.0.1:34567`（采集功能实际已死，需要产品决策：删功能或新通道）；`docs/*.png` 截图过期；`tauri.ts`/`native-storage.ts`/`store.ts` 三份 Tauri 桥与两套 storage 命令仍未合并。

## 5.4 首次打包试用后的 4 个反馈修复（2026-10-29 晚）

用户首次重新打包后实测反馈的问题，均静态改完，**未跑 `tsc` / `cargo check` / `tauri build`**：

1. **导出下拉关不上**：此前只有再点按钮才能收起。`src/web/v4/main.ts` 新增 `closeExportMenus()`，并在 `document` 上挂点击监听（点在 `.export-menu-wrap` 之外即收）、`Escape` 优先收菜单、`setActiveTab()` 切标签时收起。
2. **「打开输出文件夹」直接报错**：报错来自 `@tauri-apps/plugin-shell` 的 `open` 作用域校验只允许 `mailto:/tel:/http(s):`，本地路径必定失败（`Scoped command argument at position 0 ... failed regex validation`）。改为新增 Rust 命令 `storage::open_path`（`explorer` / `open` / `xdg-open`）并在 `lib.rs` 注册，`src/web/tauri.ts` 的 `openLocalPath()` 改走 `invoke("open_path", { path })`（`export.ts` 的 `openOutputFolder()` 自动受益）；同时保留「路径不存在」的中文错误。
3. **选择模式没有全选**：`src/web/index.html` 的浮动条加 `#selection-select-all`，`main.ts` 新增 `visibleConversations()` 与 `toggleSelectAll()`——只对当前搜索过滤后可见的条目生效，按钮文案在「全选 / 取消全选」之间切换，未进入选择模式时禁用。
4. **fork 按钮太小**：`styles.css` 的 `.message-fork` 从 `padding 4px 6px / 11px` 改为 `30×30 / 16px`，背景由 `var(--bg)` 改 `var(--panel)`（暗色下不会再和气泡同色而看不见）。
5. 顺带：`.export-menu` 背景从 `var(--bg)` 改 `var(--panel)`、hover 用 `var(--surface-hover)`（暗色主题下原本与对话区同色「融进背景」）；`.selection-actions` 允许换行，多一个全选按钮不会挤压。
6. **亮色主题下「对话大纲」还是深色**（用户第二次反馈，第 3/4 张截图）：`styles.css` 的 `.conv-outline` / `.outline-title` / `.outline-item` 全部是硬编码深色（`#0d1117` / `#161b22` / `#8b949e` / `#484f58` / `#c9d1d9` / `#79c0ff`），亮色主题无覆盖。已全部改为主题变量（`var(--bg)` / `var(--text-dim)` / `var(--text-muted)` / `var(--panel-soft)` / `var(--accent-strong)` / `var(--accent)`），亮暗自动跟随。
7. **导出下拉再兜一层关闭**：除 `document` 的 click 监听外，再加 `window` 的 `pointerdown` 捕获阶段监听（子面板 `stopPropagation` 时也能收起）。
8. **新增构建标记**：设置弹窗左下角显示 `构建标记 BUILD-20261029-2110`（`index.html` + `.build-stamp` 样式），用来一眼确认当前运行的是哪次构建——此前「改了但没重新打包/只打了一半」的排查成本太高。

## 5.5 导出菜单 / 选择浮动条「关不上」的真正根因（2026-10-29 深夜，修正 5.4 第 1 条）

5.4 里把「导出下拉关不上」当成事件问题去补 `closeExportMenus()`，方向错了——用户重装后依旧关不上，说明是 **CSS 层**的问题：

- `src/web/v4/styles.css:1897` `.export-menu { display: flex; }`、`:1841` `.selection-bar { display: flex; }`，而 `src/web/v4/main.ts:2570` 用 `menu.hidden = true/false`、`:574` 用 `bar.classList.toggle("hidden", !selectionMode)` 控制显隐。
- 浏览器默认样式表里 `[hidden] { display: none }` 是 **UA 规则**，作者样式 `.export-menu { display: flex }` 优先级更高 → `hidden` 属性形同虚设，菜单一旦渲染出来就永远 `display:flex`；同理 `.selection-bar` 的 `hidden` 类当时没有任何规则命中，浮动条也一直显示。
- 所以「点空白 / 按 Esc / 切标签都没反应」不是事件没触发，而是触发了也没视觉变化。

**修复**：`src/web/v4/styles.css` 末尾加全局兜底（必须留在文件最后）：

```css
.hidden,
[hidden] { display: none !important; }
```

已核对 `src/web/index.html`：仅 `#file-input` 用 `hidden` 属性（只被 `.click()` 触发，不显示），其余 `.hidden` 全是 `classList.add/remove` 控制，加这条 `!important` 不影响任何需要显示的元素。

## 5.6 激活码 / 一机一码（2026-10-29 深夜）

新增启动前的授权校验，不改导出 / Fork / 搜索，不加管理后台与用户系统。**未跑 `cargo check` / `tsc` / `tauri build`**（本机 shell 起不来）。

- 依赖：`src-tauri/Cargo.toml` 加 `mid = "5.0.1"`、`reqwest = { version = "0.12", default-features = false, features = ["json", "rustls-tls"] }`。
- 新模块 `src-tauri/src/license.rs`：`get_machine_id()`（`mid::get(MACHINE_ID_SALT)`，盐值固定 `memory-terminal-v4-license-9f2c`）、`activate_license(code)`、`verify_license()`；在 `src-tauri/src/lib.rs` 的 `mod license;` + `generate_handler!` 里注册 3 个命令。
- 授权文件：`app_data_dir/license.json`（Windows 为 `%APPDATA%\com.deepseek.organizer\license.json`），内容 `{ code, machineId, activatedAt }`；写入用小写临时文件 + rename 原子替换；文件损坏/缺字段视为未激活。
- 校验规则：`activate` 成功才写文件、失败不写；`verify` 无文件 → `no_license`；服务器返回 `banned` / `machine_mismatch` → 删 `license.json` 再返回；`reqwest` 客户端 `timeout(10s)`，超时 / 连不上 / HTTP 非 2xx 一律返回 `{ ok: true, offline: true }`（不锁死用户）。
- 前端：新模块 `src/web/v4/license.ts`（`ensureLicenseGate()`），`src/web/index.html` 加 `#license-gate` 全屏遮罩（只含标题、输入框、激活按钮、错误区），`src/web/v4/styles.css` 加 `.license-gate` 系列样式（只用主题变量，z-index 80 低于窗口按钮的 90，激活页仍能关窗口），`src/web/v4/main.ts` 的 `boot()` 第一行 `await ensureLicenseGate()` —— 未激活时 boot 停在这里，主界面不渲染。
- 已知边界：`license.json` 是明文（本地文件，防君子不防拆包）；离线只在网络错误时放行，服务器明确返回 `banned` 仍会锁定；浏览器（非 Tauri）环境下直接放行，方便调试。

## 5.7 移动端（Android）真机体验优化（2026-10-30）

6 个维度一次做完。**本机 shell 起不来（pwsh 0xC0000142 / win_bash SANDBOX_UNSUPPORTED），未跑 `tsc` / `cargo check` / `tauri android build`，也没能在真机上验证**；改动只做了静态核对。Kotlin / Manifest / CSS 都是最终产物的一部分，必须重新打包才生效（`npm run tauri android dev` 会重装 APK）。

1. **安全区与状态栏**
   - `src/web/index.html:5` viewport 加 `viewport-fit=cover`。
   - `src/web/v4/styles.css` 新增移动端块（文件末尾、`.hidden` 兜底之前）：`#app{padding-top:env(safe-area-inset-top)}`、`.tabs` 同步让位、`.conversation-head` 改为 sticky + `backdrop-filter`，`.mobile-tabbar` 背景改 `color-mix(var(--bg) 88%)`（原来写死 `rgba(13,17,23,.85)`，亮色主题下是黑条）。
   - `MainActivity.kt`：`WindowCompat.setDecorFitsSystemWindows(window,false)` + 状态栏/导航栏透明，WebView 才能拿到 `env(safe-area-inset-*)`；新增桥方法 `setStatusBarLight(Boolean)`，`src/web/v4/main.ts` 的 `applyTheme()` 里按当前主题调用（亮色主题深色图标）。
2. **触控手感**：同一媒体查询内对导航 / 列表 / 按钮 / 工具条加 `user-select:none`（正文 `.message-content` 仍可选中复制）、图标按钮 `min-width/min-height:44px`、`:active{transform:scale(.98)}` 按压反馈（暗色主题单独给 `rgba(255,255,255,.1)`）。
3. **物理返回键**：`MainActivity.kt` 原有 `OnBackPressedCallback` 会调 `window.__handleAndroidBack()`；`main.ts` 新增实现：先关设置弹窗 / Fork 弹窗 / 导出菜单，再 `conversation|insights → chats`（列表页），最后 2 秒内二次确认「再按一次返回键退出应用」。列表页 / 阅读页 / 洞察页由 `#app[data-mobile-view]` 驱动 CSS（`chats` 时 `.sidebar` 全屏当列表页、`.workspace` 隐藏）。
4. **滚动与键盘**：全局滚动容器 `overscroll-behavior-y:contain` + `-webkit-overflow-scrolling:touch`，聊天流 `overscroll-behavior-y:none`；`AndroidManifest.xml` 的 `<activity>` 加 `android:windowSoftInputMode="adjustResize"`；`main.ts` 监听 `visualViewport` 写 `--keyboard-inset`，`.composer-wrap` 用它抬升输入框。
5. **小说流排版**：用户提问区 `rgba(0,0,0,.04)` 浅底 + `3px var(--accent)` 左竖线 + 15px 加粗（暗色 `rgba(255,255,255,.07)`）；AI 回复 16px / 行高 1.78 / 段落间距 12px / 无气泡边框；`pre`、`table` 横向滚动 + 左右内边距。
6. **数据备份面板**：新增 `src/web/v4/android-bridge.ts`（包装 `window.AndroidBackup`），`MainActivity.kt` 内 `AndroidBackupBridge` 提供三个方法：
   - `saveToDownloads(path, name)`：API 29+ 用 MediaStore 写入「下载/AI记忆中枢」，旧系统写缓存后直接弹分享；
   - `shareFile(path, name, mime)`：拷到 `cacheDir/share`，`FileProvider`（manifest 已有 `${applicationId}.fileprovider`，`file_paths.xml` 含 `cache-path`）拉起系统分享面板，可发微信；
   - `pickFile()`：`ACTION_OPEN_DOCUMENT` 选 zip/json，壳层把文件拷到 `cacheDir/restore` 后通过 `window.__onAndroidBackupPicked(path,name)` 回传，前端再调现有 `restore_backup`。
   `main.ts` 的三个备份函数（`doBackupNow` / `doExportBackup` / `doRestoreBackup`）在有桥时走手机分支，桌面端逻辑不变；`index.html` 的「导出到手机目录」按钮文案改为「导出备份文件」。

## 5.8 移动端界面大改 + 全库记忆检索（2026-10-30 晚）

用户反馈手机端「完全照搬桌面三栏布局、拥挤溢出、没有配置 API 的入口」，本轮按 12 条要求全部落地（**改完只跑了 `tsc --noEmit` 和 `build:web` + `tauri android build`，没做真机点测**）：

**一、对话页彻底去桌面化**（`styles.css` 的 `@media (max-width:768px)` 块）
- `.sidebar-top`（AI 记忆中枢 / v4.0 + 折叠按钮）、`.sidebar-footer`（导入历史 / 手机同步 / 设置 / 全局洞察）、`.history-tools`（选择模式）、`#tabs`、`#window-controls`、分割线全部 `display:none !important`；对话页只留搜索框 + 列表，阅读页仍是全屏滑出。
- 列表**取消月份分组**：`main.ts` 的 `renderSidebar()` 在 `isMobileLayout()` 时输出 `.history-flat-list`（按 `updatedAt` 倒序平铺，置顶仍在前），桌面端逻辑不动。

**二、设置页新增【模型提供商】卡片**（`index.html` + `main.ts`）
- 卡片位置：主题模式 → **模型提供商** → 设备同步与授权 → 数据与安全；未配置时提示「未配置模型，请添加 API。」。
- 表单：服务商下拉（deepseek / kimi / custom，切换自动带出默认 Base URL 与模型）、API Key 密码框、Base URL、模型名称；按钮【保存并测试连接】。
- `initMobileProviderCard()`：写入 `settings.providers`（同 preset+baseUrl 视为更新，否则新增并设为 active），`saveSettings()` 落盘后立即 `testConnection()`，成功/失败分别显示「连接成功 · API 可用」/ `apiErrorText(error)`。
- 设置页 header 补安全区：`padding-top: calc(max(env(safe-area-inset-top), var(--safe-top, 0px)) + 10px)`。

**三、阅读页小说流**
- 隐藏 `LOCAL CONTEXT / CONVERSATION` 英文小字与 `CONTEXT · 10 MSG` 技术提示；导出按钮缩小，删除按钮从顶部移进导出下拉（`.export-menu-danger`，桌面端隐藏）。
- 用户提问：浅灰底块（暗色 `color-mix(--text 7%)`、亮色 `rgba(0,0,0,.05)`）+ 深色文字，字号 15px；AI 回复：无边框无背景纯文字流，16px / 行高 1.8。
- Composer：隐藏 `provider-select`，`.memory-toggle`/`.template-button` 缩到左下，`.send-button` 56×56 / 圆角 18px 放右下，输入框 16px、最小高 96px。

**四、洞察页自适应**
- `.stats-grid` 强制两列；`.chart-card` / `.heatmap-chart` / `.wordcloud-chart` 宽度 100% + `overflow:hidden`，热力图 230px、词云 240px；`resizeDashboardCharts()` 在切到洞察页（下一帧）和 `window.resize` 时调用 `echarts.resize()`。

**五、全库记忆检索修复**（`src/web/v4/memory.ts`，这是「问『搜索关于数字电路的全部对话』却只检索到两条打招呼」的根因）
- `documentText` 截断由 24,000 字符 → **200,000**（原来长对话后半段永远不进索引）。
- `retrieveMemory` 默认 `limit` 2 → **6**，发送消息调用改 `retrieveMemory(text, conversations, conversation.id, 6)`；查询含「全部/所有」时自动放宽到 10 条。
- 新增中文功能词停用表（搜索/关于/全部/对话/记录/记忆…），避免这些词把分数拉平；打分从 `count/length*idf` 改为 `count*idf / sqrt(length)*100`（长对话不再被系统性压低），标题命中仍 ×1.35。
- `excerptFor` 片段从 2,000 字符 → 3,000，命中消息前后各多取上下文（-2 ~ +3），不再只给一句孤立对话。

产物：`dist-web/index.html` 5,423.34 kB / gzip 1,910.91 kB；APK `src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`（428.7 MB，debug + universal）。

模拟器回归（emulator-5554，2026-10-30 19:20）：对话页只剩「新建对话 + 搜索 + 用 AI 搜索 + 平铺列表」，无月份分组、无品牌行、无底部导航；设置页从上到下为主题 → 模型提供商（DeepSeek / api.deepseek.com / deepseek-chat 已自动带出）→ 设备同步与授权 → 数据与安全；洞察页 4 张卡 2×2 + 图表满宽；阅读页无英文小字、用户提问为灰块、AI 纯文字 16px/1.8、composer 大文本框 + 左下记忆/模板 + 右下 56px 发送键、导出菜单底部多一条红色「删除这段记忆」。已知小瑕疵：热力图的月份刻度在窄屏会轻微重叠。

## 5.9 移动端「去气泡化 + 多模型池 + 极简输入框」（2026-10-30 深夜）

按用户逐条要求重做（不新增依赖、不动桌面端布局）：

- **去气泡化**（`styles.css` 的 `#app[data-read-mode="chat"]` 段）：用户提问删掉深蓝气泡，改为纯文本右对齐、`font-weight:600`、`line-height:1.8`、左右各 16px；AI 回复删掉深灰底与边框，纯文本流占满宽度；代码块是独立圆角卡片（`pre.code-block` 12px 圆角 + 占据整宽），内部 `pre code{white-space:pre;overflow-x:auto}` 横向滚动、不折断。
- **历史抽屉清理**（`index.html`）：删掉抽屉顶部的「+ 新建对话」蓝按钮、右上角 ✕、导出/删除按钮行；抽屉最上面只有搜索框，紧接列表。导出与删除改为**长按列表项**弹出 `#conv-sheet`（导出 MD/JSON/Word/删除/取消）；`main.ts` 新增 `openConversationSheet/closeConversationSheet/deleteConversationById/bindConversationLongPress`。
- **输入框极简**（`main.ts` 模板 + `styles.css`）：只保留输入区 + 记忆开关 + 发送按钮；删除「回答由 AI 生成，仅供参考」、模板按钮、Enter 提示；发送键 40px 圆形、flex 居中。
- **多模型池**（`provider.ts`/`settings` 既有 `ProviderConfig{id,preset,alias,baseUrl,apiKey,model,enabled,status}` 数组）：`activeProvider()` 只在 `enabled === true` 里选；`providerOptionsHtml()` 只渲染启用的模型，`enabled` 数量 ≤ 1 时输入框里的下拉自动隐藏；设置页「模型提供商」卡支持逐个启用/禁用 + 新增/编辑（移动端 `#mobile-provider-*`，桌面 `#provider-list`）。
- **分支切换与引用回退**：多版本回答底部渲染 `‹ n/total ›`（`[data-action="variant-prev|variant-next"]`）；记忆引用/搜索引用跳转前用 `jumpStack` 记住来源对话与 `.conv-scroll.scrollTop`，返回键/手势时 `popJumpPoint()` 恢复原对话并还原滚动位置。

验证：`node --max-old-space-size=6144 node_modules/typescript/bin/tsc --noEmit` 通过；`npm run build:web` → `dist-web/index.html` 5,456.38 kB / gzip 1,917.64 kB；APK 重建并装到 emulator-5554 回归：对话页用户纯文本右对齐加粗、AI 纯文本、代码卡片带语言栏与复制并可横滑、输入框只剩记忆开关 + 圆形发送键、抽屉首屏只有搜索框 + 列表（长按出导出/删除菜单）、多版本回答底部显示 `‹ 2/2 ›`。

## 6. 尚未完成 / 建议下一步

- 用真实手机测试扫码下载与 Tauri 服务停止
- 真实 Tauri 窗口按钮（最小化/最大化/关闭）手工点测
- 将当前未提交改动提交到 git，并按需重建 `tauri build`
- README 已更新到 `5.06 MB`；可补充 Toast/Toggle/手机同步截图
- 若用户坚持 Vue/React 组件：先讨论迁移到 React/Vue + Tailwind，否则不能直接接 SFC/TSX

## 7. 新对话提示词（可直接复制）

```text
继续开发 E:/harness/deepseek-organizer 的 AI 记忆中枢 V4.0。

先读 docs/HANDOFF.md，再读 README.md 和 src/web/v4/{main.ts,styles.css,index.html}。
项目现状：vanilla TypeScript + DOM + Tailwind，不带 React/Vue/Shadcn；数据层是 Tauri native + 浏览器 fallback；费用系统已删除。

刚完成 m17664：
- Toast 统一变量（暗色 #1f2937 白字浅边框；亮色白底黑字细阴影），showToast 带图标；
- 记忆开关 role=switch 蓝/灰轨道；
- Markdown 代码/表格/引用改 CSS 变量；
- 左侧历史只保留标题、时间、图钉；
- 手机同步按钮/二维码弹窗接回 start_lan_sync；
- typecheck 通过，112 tests 通过，build:web 5,058.11 kB。

不要恢复旧 companion HTTP；唯一本地 HTTP 是用户主动打开的手机同步。不要加费用 UI。
下一步先确认用户真实需求，再基于现有 vanilla 实现；若要求 Vue/React，必须说明需要框架迁移。

请继续：[在这里写新任务]
```
