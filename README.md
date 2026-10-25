# AI 记忆中枢

把 DeepSeek、ChatGPT、Claude、Gemini、Kimi、豆包、元宝、通义千问、GLM 等平台的对话导出整理成**可搜索、可分类、可分析、可离线保存**的统一记忆库。

- 默认不出网：导入、搜索、分类、统计、导出全部在浏览器/本机完成；
- 单文件网页版：`dist-web/index.html` 可直接双击打开，不依赖服务器；
- 数据不离开本机：没有账号体系，没有云端上传。

![三栏阅读界面](docs/web-insight.png)

![平台筛选](docs/web-pills.png)

![设置面板](docs/web-settings.png)

## 现在提供什么

| 形态 | 用途 | 状态 |
|------|------|------|
| **网页版（主推）** | 导入、阅读、全文搜索、分类整理、统计、导出 | 已完成，真实 45.76MB 数据验证 |
| **桌面中转（Node）** | 扩展 → 本机 → 网页的数据中转 | 已完成本机明文 JSON 中转与同步 |
| **浏览器扩展（可选）** | 直接从 `chat.deepseek.com` 的 IndexedDB 读取 | 1.13.0，全量游标 / 分支 / SPA / 自动增量同步 |
| **Tauri 壳** | Windows 安装包 + Android APK | 1.13.0；Windows NSIS/便携版已重打包；Android release APK 已签名并真机验证三 Tab/阅读流 |
| **CLI 转换器** | 批量把官方导出转成分好类的 Markdown ZIP | 已完成 |

## 快速开始（网页版）

```bash
npm install
npm run build:web
```

双击 `start-web.bat`，或直接双击 `dist-web/index.html`。推荐 Edge / Chrome。

### 桌面中转（可选）

```bat
start-bridge.bat
```

启动后扩展 Popup 的「读取并发送」按钮和 AI 回复完成后的自动同步都会发到本机；网页版顶栏会显示“桌面客户端已连接”，点「⇅ 同步」把最新一批数据作为新来源导入。

Tauri 版使用同一协议，见 `src-tauri/README.md` 与 `companion/TAURI.md`；安装 Rust + MSVC + Tauri CLI 后可执行 `cargo tauri build`，首次启动同样监听 `127.0.0.1:34567`，并通过 `companion-import` 事件通知网页自动同步。

### 浏览器扩展（可选，manifest 1.13.0）

1. `npm run build:chrome`；
2. 打开 `chrome://extensions` → 开发者模式 → 加载已解压的扩展程序 → 选择 `dist/chrome`；
3. 打开 `chat.deepseek.com`，刷新页面；
4. 点扩展图标，只有一个「读取并发送」按钮：全量遍历 IndexedDB、直接发给桌面客户端；AI 回复完成 3 秒后也会静默增量发送。

> 扩展升级后，必须在 `chrome://extensions` 点一次刷新，再刷新 DeepSeek 页面；旧 Content Script 不会自动替换。

![扩展读取与发送](docs/web-extension.png)

## 界面与交互

![深色主题](docs/web-dark.png)

- **侧栏精简**：平台图标矩阵已收纳进顶栏齿轮「设置」；侧栏只保留 Logo、连接状态、分类、来源、时间与整理；
- **左侧栏**：Logo、桌面端连接状态、跨平台分类目录、来源、时间、星标/标签/更多筛选；不再常驻巨大的平台图标阵列；
- **本地数据与备份**：桌面端默认写入 `文档/AIMemory/data.json`（启动时优先读取，原子写 `data.json.tmp → rename`）；设置 →「数据安全」显示绝对路径，可在文件夹中打开、更换目录（逐文件迁移），手动导出 ZIP 到任意路径；自动备份开关在桌面端可选目录，Android 使用应用专属目录 `auto-backups`（系统选择器在 Android 上不可用）；启动时按日期生成 `backup_YYYY-MM-DD.zip` 并保留最近 7 份；完整备份支持「从备份恢复」，可一键复制运行诊断信息；
- **来源合并**：左栏只显示「全部来源」，导入/扫码按 `sessionId` 合并覆盖主库；全部来源旁齿轮打开「物理文件」弹窗，查看/移除物理来源文件；
- **平台启用与胶囊筛选**：设置 →「偏好与平台」→「平台管理」勾选启用平台（默认仅 DeepSeek，保存在 `localStorage`）；中间栏顶部渲染「全部 + 已启用平台」的轻量胶囊，点击后列表、搜索结果、热力图与 TF-IDF 词云一起收窄；未启用平台的数据不参与任何统计；全部关闭时提示“请在设置中启用至少一个平台”；
- **中间栏**：按月份分组的对话列表，顶部可排序、进入批量整理、从桌面同步；批量模式支持全选/取消全选、批量改分类、导出所选、删除；
- **可折叠三栏**：‹/› 胶囊收在左侧栏、中间栏**面板内部右缘中点**（`position:absolute; top:50%; right:2px`，14×48，极淡背景/边框 + 阴影），不再占用 Header；点击后栏宽以 `width 0.3s cubic-bezier(.4,0,.2,1)` 收到 0；收起后左侧 24px 窄轨可重新展开，状态写入 `localStorage`；
- **统一线性图标**：左栏分类、星标、标签、角色、主题、附件等全部改为内联 Lucide SVG（16×16、`stroke-width=2`、默认 `#8f959e`、激活 `#1f2329`），不再使用 Emoji/彩色胶囊；分类激活项使用 `rgba(77,107,254,.08)` 背景 + 左侧 3px `#4d6bfe` 指示条；
- **桌面材质**：阅读区顶部 sticky 毛玻璃栏（`rgba(255,255,255,.85)` + `backdrop-filter: blur(12px)`）；全局 6px macOS 风格滚动条；搜索框 focus 光晕 `0 0 0 3px rgba(77,107,254,.15)`；全局 `system-ui` 字体栈；深色模式全部走 CSS 变量；
- **右侧**：未选中对话时是全局洞察面板（ECharts 活跃度日历 + TF-IDF 词云 + 总览卡片）；词云跟随分类/来源/时间/星标等筛选在 300ms 防抖后重算，点击词云或词表会把词写入搜索框并生成可关闭的筛选 Chip；选中后切换为商业级阅读器：120px 深色渐变 Banner（标题/消息数/平台/更新时间 + Markdown/Word 快速导出）、用户右/AI 左气泡、思考默认折叠、代码块 `#0d1117` + 语言标签 + 复制按钮；
- **对话大纲**：阅读区右侧固定 200px，自动提取用户提问，编号 `001/002`，长问题截取前 15 字并过滤“你好/继续”等噪音；`IntersectionObserver` 高亮当前视口消息，点击平滑滚动到对应气泡；长对话右下角出现“↑ 回顶”；
- **主题**：顶栏 ◐/☀ 按钮切换破晓/星夜，主题写入 `localStorage`，刷新保持；颜色全部走 `--bg-base / --text-main / --text-muted / --border-color` 变量，暗色代码块为 `#0d1117 / #c9d1d9`；
- **代码复制**：每个代码块右上角有“复制”按钮；
- **Toast**：导入/合并提示固定在视口顶部居中（`pointer-events: none`），3 秒后淡出并 `display: none`，不再挤压三栏布局；
- **导出按钮**：阅读页 Banner 提供 Markdown / Word，工具栏提供 JSON；Word 导出为兼容 Word/WPS 的 `.doc`；PDF 导出与“隐藏”功能已移除。
- **Tauri 原生壳**：`decorations: false` 无边框、`resizable: true`；顶栏空白区 `data-tauri-drag-region` 拖拽窗口；右上角自绘 32×32 最小化/最大化/关闭按钮（关闭 hover `#ef4444`，其余浅灰 hover），通过 `getCurrentWindow()` 调用；同步完成调用 Windows 原生通知；Web 端自动隐藏这些按钮。

![阅读视图](docs/web-detail.png)

![对话大纲](docs/web-outline.png)

![折叠三栏](docs/web-collapse.png)

## 主要功能

- **多平台统一导入**：启用某平台后，切到该平台的胶囊，列表顶部出现“导入 X 数据”。`src/core/platform-adapters.ts` 按结构自动识别 DeepSeek / ChatGPT / Claude / Gemini / Kimi / 豆包 / 元宝 / 通义千问 / GLM，并统一写入 `platform` 字段：ChatGPT 识别 `mapping + message.author + current_node` 分支，Claude 识别 `chat_messages + sender`，DeepSeek 复用 `mapping + fragments` 解析，其余读取 `messages` 并按 platform 字段、文件名或当前平台兜底。
- **跨平台合并**：分类目录、搜索、去重与统计只在已启用平台范围内合并；每条对话卡片显示平台小标签（DS/GPT/C/K/豆/YB/通/GM）。
- **多来源合并**：连续导入多个 `conversations.json` 或本工具 ZIP；按 `sessionId` 合并，保留消息更完整/更新的一份；来源可切换、可移除。
- **内容去重**：标题 + 首尾消息指纹完全相同视为重复；“首条相同但消息数不同”只有在短对话是长对话前缀时才合并，避免误删。
- **全文搜索**：标题、正文、思考、来源、附件名；支持空格 AND、引号短语、只搜标题/正文、显示更多、按来源/角色/时间/星标/标签/有无图片等过滤。
- **阅读大纲**：选中对话后自动生成用户提问目录，跳转、折叠；空对话不显示大纲按钮。
- **整理**：星标、删除、自定义标签、自定义分类、批量改分类/导出/删除；修改同步合并视图与所有来源。
- **统计面板**：数量总览、分类/月份/标签分布、365 天热力图、点击某天筛选列表、自定义日期范围、关键词词云点击直接搜索；词云支持跟随筛选刷新与 300ms 防抖 Loading。
- **关键词**：纯 JS `segmentit` 分词 + 词性过滤（名词/动名词/专名/英文），无 `.wasm`、无外部资源；只统计标题与用户提问；自定义保护词置顶，强制屏蔽词最高优先级。
- **导出与备份**：顶栏「导出」固定保存到 `<数据目录>/output/`，不再弹保存框；提供「备份完整数据」（`AIMemory_Backup_YYYY-MM-DD_HHmm.zip`，含 `README.md`、`database.json`、`manifest.json`）与「导出分类 Markdown」（`Markdown导出_分类名_YYYY-MM-DD_HHmm.zip`，按平台/月份目录 + `index.md`）；面板直接显示 output 绝对路径并提供「打开输出文件夹」；批量整理模式同样写入 output。
- **离线图片**：官方导出只有文件名和大小，没有图片正文；正文外链图默认被拦截，不发起请求。

![关键词与屏蔽词](docs/web-keywords.png)

![词云联动筛选](docs/web-wordcloud-link.png)

![批量导出弹窗](docs/web-batch-export.png)

![手机同步二维码](docs/web-lan-sync.png)

## 桌面中转协议

服务实现见 `companion/server.mjs`，说明见 `companion/README.md`。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 存活检查 |
| GET | `/api/session` | 返回会话 `token`（旧客户端兼容 `key` 字段）；允许 `https://chat.deepseek.com`、`chrome-extension://*`、`moz-extension://*` 与 Tauri 本机 Origin |
| POST | `/api/import` | 扩展发送 `{ token, fileName, conversations }` 明文 JSON；兼容旧 `{ token, fileName, iv, data }` 密文。CORS 允许所有来源，但必须携带有效 `token`；`OPTIONS` 返回 200 |
| GET | `/api/latest` | 网页版读取最近一次导入；必须携带 `token` |

扩展 Content Script 手动读取前会先在左侧历史容器模拟向上滚动（WheelEvent + scrollTop，每步 500ms、最多 20 步/30 秒）触发懒加载，再做**全量游标遍历** `deepseek-chat/history-message`，不设 limit；从 `current_message_id` 沿 `parent_id` 回溯当前分支；MutationObserver 监听聊天区变化：发送按钮点击时重置快照，AI 回复完成、DOM 稳定 3 秒后自动静默读取当前会话并 POST，不弹 Popup。Popup 只保留一个「读取并发送」按钮，每次先发 `RESET_READ`，读取结果直接以明文 JSON 发送到本机。

关键词分数按 `TF = min(单篇出现次数, 3) / 单篇总词数`、`IDF = log((N+1)/(df+1)) + 1`、`score = TF × IDF × 100` 计算。

## 手机局域网同步（桌面端）

点击顶栏「手机同步」后，桌面端会把当前**批量选择**的对话（未进入批量模式时取当前选中的对话）交给 Rust，在内存中 gzip 压缩，并监听局域网；未选择时只提示先选择，不会默认同步整个资料库：

- 地址：`0.0.0.0:8081`；若 8081 被占用，依次尝试 8082–8091，二维码里使用实际端口。
- Token：每次启动随机生成 16 字节随机值（32 位十六进制），只存在于本次会话；每 IP 每分钟最多 8 次失败请求。
- 二维码内容：`http://<局域网IP>:<实际端口>/api/sync/export?token=<随机Token>`。
- 手机 GET 该地址即可下载 `application/gzip` 文件，解压后是 UTF-8 JSON。

JSON 包格式：

```json
{
  "schemaVersion": 1,
  "app": "AI 记忆中枢",
  "exportedAt": "2026-10-24T10:00:00.000Z",
  "count": 2,
  "conversations": []
}
```

`conversations` 与 `data.json` 中格式一致（包含平台、消息、思考、来源、附件元数据）。关闭「手机同步」弹窗、点击「停止服务」或退出应用都会关闭监听；服务失败只会在弹窗内提示，不会阻止 Tauri 启动。

Windows 首次监听 `0.0.0.0` 可能弹出防火墙提示，必须允许「专用网络」。如果手机仍无法访问，可用管理员 PowerShell 添加规则：

```powershell
New-NetFirewallRule -DisplayName "AI 记忆中枢 手机同步" -Direction Inbound -Protocol TCP -LocalPort 8081-8091 -Action Allow -Profile Private
```

Tauri 命令：

| 命令 | 说明 |
|------|------|
| `get_lan_ip` | 返回当前局域网 IPv4；无网络时返回错误 |
| `start_lan_sync` | 参数 `{ payload: string }`，压缩并启动服务，返回 `{ token, ip, port, url, bytes, compressedBytes }` |
| `stop_lan_sync` | 停止监听并释放端口 |

Rust 事件 `lan-sync-status` 依次推送 `listening`、`connected`、`sent`（或 `error`），前端据此显示「等待手机扫码 → 正在传输 → 传输成功」。

## 验证结果

| 项目 | 结果 |
|------|------|
| 单元测试 | 17 个文件 / **112 个用例** 全通过 |
| 类型检查 | `npm run typecheck` 通过 |
| 网页构建 | `dist-web/index.html` 5,254.52 kB（gzip 1,884.30 kB），单文件内联 ECharts + segmentit |
| 真实导入 | 994 对话 / 12,112 消息 / 8 分类，导入约 1–1.5 秒 |
| 搜索 | 「代码」491 条对话 / 2,133 条消息，约 50ms |
| 词云联动 | 切到「编程开发」544 条后词表变化；点击 `java` 自动写入搜索框并生成 Chip，命中 181 条对话；清除 Chip 恢复列表 |
| 批量导出 | 选中 2 条后弹窗显示“已选择 2 个对话”；仅保留 Markdown ZIP / Word 两种格式；Word 下载 `.doc`（UTF-8 BOM + 标题）；ZIP `manifest.totalConversations=2`、2 个 Markdown；关闭弹窗重置为 Markdown/含思考/含时间戳 |
| 多来源 | 再次导入 ZIP 后 2 个来源，去重 994，来源可切换 |
| 导出 | ZIP 约 23.2MB，回读仍为 994 / 12,112 |
| 桌面中转 | 明文导入 200；网页「同步」把新文件作为新来源导入 |
| 手机局域网同步 | Edge + 真实 Tauri 验证：选中后展示二维码，连接 URL 与 token 只编码在二维码中、不在界面文本展示；状态“等待手机扫码”；原始/压缩体积正常显示；Rust `cargo check` 通过，实际 Tauri 启动需允许防火墙 |
| 扩展 smoke | 默认 fixture PASS（含 SPA RESET、MutationObserver 3 秒自动同步、Popup 明文 POST）；真实记录 53 对话 / 1,105 消息 / 46 条含思考或来源 PASS |
| 折叠 UI | Edge 实测：胶囊收在面板内部右缘中点（`right: 2px`、14×48px），栏宽 0.3s 收至 0；侧栏 250→0、列表 420→0，24px 窄轨可重新展开 |
| 设置/平台过滤 | 默认只有全部 + DeepSeek 胶囊；设置中启用 ChatGPT 后胶囊变为全部/DeepSeek/ChatGPT；全部关闭时列表与词云提示启用平台 |
| 主题与材质 | `system-ui` 字体栈；激活项背景 `rgba(77,107,254,.08)` + 3px 指示条；搜索 focus 光晕；6px 滚动条；sticky 毛玻璃 `backdrop-filter: blur(12px)`；暗色 `body` `#0b1019/#e8eef8`、代码块 `#0d1117/#c9d1d9` |
| 图标 | 左栏分类使用 Lucide 内联 SVG；平台管理网格使用提供的品牌图（含 Gemini/元宝/豆包），无 Emoji |
| 文档大纲 | 固定 200px、编号 001–039、IntersectionObserver 高亮当前消息，点击平滑跳转 |
| 代码复制 | 阅读页 154 个代码块生成 154 个“复制”按钮 |
| Tauri/Rust | `cargo check` 通过（1.13.0）；无边框/可缩放/原生通知/32×32 窗口按钮已接入；Windows NSIS/便携 exe 已重打包并启动验证；`withGlobalTauri=false`、显式 API 导入、CSP 已启用；Android 提供 release 签名 APK |
| file:// | Edge 155 实测可导入、搜索、统计、导出 |
| Firefox lint | 0 errors / 1 warning（JSZip 的 `new Function`，已知） |

## 目录结构

```
src/
  web/          网页版（main.ts、ECharts 洞察、搜索、去重、关键词、导出、主题、Tauri 桥）
  core/         官方导出解析、IndexedDB 适配、分类、ZIP
  content/      扩展 Content Script（IndexedDB 读取 + SPA 监听 + 自动同步）
  popup/        扩展 Popup（一键读取并发送）
src-tauri/      Tauri 2.0 壳与 Rust 本地 HTTP 服务
wasm-tfidf/     Rust/WASM TF-IDF 示例 crate
companion/      本机中转服务（Node，明文 JSON）
scripts/        e2e、扩展 smoke、转换器、混淆脚本
tests/          Vitest 单测
dist-web/       构建后的单文件网页
dist/chrome/    构建后的 Chrome/Edge 扩展
docs/           截图
```

## 已知限制

- **官方导出不含图片本体**：`FILE.files` 只有 `file_id/file_name/file_size`，无法离线还原上传图；正文外链图需显式允许联网。
- **仅保留 Markdown/Word 导出**：PDF 导出与隐藏功能已按需求移除。
- **Tauri 打包状态**：Windows NSIS 安装包/便携 exe 已按 1.13.0 重打包并启动；Android release APK 已签名并安装到 Xiaomi Android 16 真机验证底部三 Tab、书架、全屏阅读与设置；扫码入口、相机权限与原生扫码页已接入；完整二维码实扫仍需电脑端开启局域网服务后验收。可运行的 Node 同协议替代仍见 `companion/server.mjs`。
- **WASM 未编译**：`wasm-tfidf` 是 Rust 示例 crate，需要 `rustup target add wasm32-unknown-unknown` 后自行构建；网页版默认使用纯 TypeScript TF-IDF。
- **自动同步需桌面客户端运行**：扩展会静默 POST 到 `127.0.0.1:34567`；客户端未启动时自动同步静默失败，不弹窗打扰。
- **单文件体积**：ECharts + segmentit 词典内联后约 5MB，首次打开需 1–2 秒；这是离线可用的代价。
- **数据只在本机**：清浏览器站点数据会清掉 IndexedDB 缓存；重要数据请导出 ZIP 备份。


## Android（Tauri 2）移植

完整环境、权限与构建说明见 [docs/ANDROID.md](docs/ANDROID.md)。核心命令：

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
npm run android:dev               # 真机热更新
npm run android:build -- --apk --target aarch64  # release 签名 APK（需 keystore.properties）
```

手机端能力已接入：

- `@tauri-apps/plugin-barcode-scanner` 扫码，`@tauri-apps/plugin-http` 下载局域网导出，
  `@tauri-apps/plugin-fs` 写入 `BaseDirectory.AppData/data.json`；Rust 侧另有
  `save_sync_json` / `load_sync_json` 原子读写命令。
- 手机竖屏（≤768px）彻底废弃三栏：底部 3 Tab（洞察 / 书架 / 设置）；洞察页为单列词云、
  热力图与总览，书架为极简行式列表，阅读页为无气泡小说流（用户浅灰底 + 左蓝线、AI 正文大行距）。
- 阅读页顶部为半透明毛玻璃返回/标题/字号/更多；隐藏底栏，代码块横向滚动，思考过程可折叠，
  右下角回顶；设置页全屏，关闭后回到底部 Tab。
- 启动时优先读取沙盒 `data.json`；JSON 解析在 Blob Worker，数据安装放到
  `requestIdleCallback`，避免 40MB 数据卡死主线程；同步文件先写临时文件再原子替换，并校验
  `x-uncompressed-length` 与对话条数。
- 阅读页新增「目录」底部面板（按用户提问生成目录、点击跳转）与阅读进度百分比；Android 物理返回键由
  `MainActivity` 注入 WebView，按「设置 → 阅读更多菜单 → 抽屉 → 阅读 → 列表 → 首页」逐级返回，
  只有首页才退出应用。
- 书架长列表首屏只渲染 300 条，底部「加载更多」/触底自动递增，避免一次插入数千个 DOM 节点；长按对话 520ms 打开「设置分类」复选面板，一个对话可同时属于多个分类。
- 新建分类统一使用应用内文本对话框（桌面/Android），不再依赖 `window.prompt`；阅读页左上角星标按钮点击后提示「已收藏对话」。
- 设置页在 Android 为单页滚动（数据安全 → 偏好与平台），不再使用顶部 tabs；清空本地数据入口已移除。
- 设置 →「数据安全」在 Android 上显示沙盒路径，不再显示桌面端「打开文件夹 / 更换路径」；同步服务使用
  16 字节随机 token 与失败限速（每 IP 每分钟 8 次）。

手机端截图：`docs/mobile-insight.png`（洞察首页）、`docs/mobile-drawer.png`（抽屉）、
`docs/mobile-bookshelf.png`（书架）、`docs/mobile-reader.png`（全屏阅读）、`docs/mobile-reader-toc.png`（目录）、
`docs/mobile-settings.png`（设置）。真机截图：`docs/android-home.png`（首页）、
`docs/android-drawer.png`（抽屉）、`docs/android-bookshelf.png`（书架）、`docs/android-reader.png`（阅读）、
`docs/android-settings.png`（全屏设置）。

> Android 工程目录 `src-tauri/gen/android/` 已生成并入库；环境为 SDK `E:\Sdk`、NDK 26.2.11394342、
> JDK 21。当前 Windows 1.13.0 安装包/便携版与 Android release 签名 APK 均已构建；Android 版已安装到 Xiaomi Android 16。
> Android 正式包使用本地 release keystore（路径/密码仅在 `src-tauri/gen/android/keystore.properties`，已 gitignore）。


## Android Release 签名

调试包直接使用 debug keystore；正式包需要自备 release keystore，且不要把密钥提交到仓库：

1. 生成 keystore（示例，密码自行替换）：

```bash
keytool -genkeypair -v -keystore release.keystore -alias ai-memory \
  -keyalg RSA -keysize 2048 -validity 10000
```

2. 把 `src-tauri/gen/android/keystore.properties.example` 复制为
   `src-tauri/gen/android/keystore.properties`，填入 `storeFile/storePassword/keyAlias/keyPassword`；
   `storeFile` 路径相对 `src-tauri/gen/android/`。
3. 构建 release 包：

```bash
npm run android:build -- --target aarch64
# 产物：src-tauri/gen/android/app/build/outputs/apk/universal/release/
```

`app/build.gradle.kts` 只有在 `keystore.properties` 存在时才启用 release signingConfig；缺失时
仍可构建 debug 包。发布前请用 `apksigner verify --print-certs` 确认签名。
