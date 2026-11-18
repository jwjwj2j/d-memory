# AI 记忆中枢 · Memory Terminal V4.0

> **v4.1.0-ui 覆盖说明（2026-11-02）**：本文是 v4.0 功能与历史说明。视觉与交互以 `REQUIREMENTS.md`、`IMPLEMENTATION.md`、`stitch/` 为准；文中「侧栏折叠 56px」「聊天气泡」「侧栏底部手机同步」「底栏导入/设置」均为 v4.0 历史描述，现行口径为折叠 64px、桌面阅读无气泡、手机同步入口在设置与移动抽屉、侧栏 Primary 新建。

**拥有个人深度记忆的 AI 生产力终端。**

它不做花哨 Agent。它只做一件事：把 API 对话与导入的全部历史放在同一个本地记忆库里，在聊天时静默调用最近上下文，在回答结束后自动沉淀为新资产。

> 默认私有：桌面端主数据写入本机 `database.json`，API Key 加密写入 `config.json`；不经过任何中转服务。手机同步只在用户主动打开时临时启动局域网 HTTP，关闭弹窗或传输结束立即停止。

![全局洞察](docs/v4-dashboard.png)

![继续追问](docs/v4-chat.png)

## 核心能力

- **统一数据流**：API 生成与 JSON/ZIP 导入的对话统一为 `UniversalConversation`，桌面端写入原生 `database.json`（浏览器回退 IndexedDB/localStorage）。
- **无感入库**：流式回答结束即保存；自动刷新对话列表、全局洞察的统计、热力图和关键词云。
- **无感上下文继承**：继续一段旧对话时默认带最后 10 条消息，输入框上方显示“上下文已连接（最近 N 条）”。
- **超长上下文防爆**：当前对话超过 8000 字时，输入框上方出现“是否先提炼摘要以节省 API 费？”；确认后先摘要再回答，回答仍追加到旧记录。
- **挂载历史记忆（RAG）**：输入框上方 `🧠 挂载历史记忆` 默认开启；发送时在本地用 TF-IDF 检索最相关的 2 篇旧对话，把摘要拼入 System Prompt；回答下方显示 `📎 已参考 N 篇本地记忆`，点击即可在当前标签打开旧记录。
- **提示词模板**：悬停 AI 回复可 `💡 提取为模板`，调用 API 生成通用 System Prompt 并存入 `database.json`（浏览器回退 IndexedDB）；输入框上方 `⚡ 模板` 可一键填入。
- **新手与防呆**：空库洞察页提供「导入历史 / 加载内置示例记忆」引导；401/429 显示明确错误与官方充值链接；删除对话二次确认并支持 10 秒撤销；切换标签保留输入草稿。
- **IDE 工作台**：顶部可拖拽窗口；左侧 `+ 新建对话`、搜索、时间折叠历史、底栏导入/设置，支持侧边栏折叠为 56px 图标栏；右侧多标签页，支持关闭、拖拽排序和 KeepAlive 状态保留。
- **原生数据层**：`database.json` 保存全部对话与模板，`config.json` 保存 AES-256-GCM 加密的 API Key 与设置，`usage_stats.json` 保存每日 Token/模型频次；Rust 端原子写入。
- **数据安全**：设置页显示当前数据目录，桌面端可通过系统目录选择器更换；更换时询问是否迁移三个数据文件。
- **置顶与双继承**：对话可置顶为独立分组；继续旧对话默认带最近 10 条，也可切换“完整继承”，输入框会提示上下文长度与 Token 消耗。左侧历史只保留标题、时间与图钉，不放置继承下拉。
- **双主题**：暗色/亮色/跟随系统，聊天、侧栏、设置、热力图与词云同步换肤；Toast 统一变量（暗色 `#1f2937/白字/浅边框`，亮色白底黑字/细阴影），开关使用蓝/灰轨道。
- **手机同步**：侧栏「手机同步」生成局域网二维码，电脑与手机在同一 Wi-Fi 下下载 `data.json`；仅在会话期间临时监听，关闭即停。
- **意图搜索**：在左侧搜索框输入较长问题，自动开「AI 搜索」标签，先检索本地记忆片段，再交给当前 Provider 总结。
- **长输入体验**：输入框最小高度 100px、可垂直拖拽；流式生成时按钮变为红色「停止生成」。
- **聊天气泡**：用户消息靠右蓝紫气泡，AI 靠左深色/浅色气泡，旁边显示 You/AI 标识。
- **两类标签**：标签 A 固定为“全局洞察”；标签 B+ 为对话/阅读。
- **本地洞察**：365 天热力图、TF-IDF 关键词云、消息/字符/活跃天统计。
- **历史导入**：支持 DeepSeek 等平台官方 JSON、本工具导出 ZIP；旧数据只需导入一次。
- **没有扩展中转**：V4 不启动 `127.0.0.1:34567`，不依赖 Chrome 扩展；此前扩展产物仅作为历史兼容代码保留，不参与运行。

![阅读与上下文](docs/v4-conversation.png)

![终端设置](docs/v4-settings-final.png)

![意图搜索](docs/v4-search.png)

![亮色主题](docs/v4-light.png)

## 快速开始

```bash
npm install
npm run dev:web
```

打开终端输出的本地地址。生产构建：

```bash
npm run build:web
```

直接双击 `dist-web/index.html` 即可使用；也可以运行 `start-web.bat`。

### 配置模型（多 Provider）

1. 左下角 `设置` →「模型提供商」→ `+ 添加模型提供商`；
2. 选择 DeepSeek / Kimi / 自定义预设，填写别名、API Key 和默认模型；测试连接后保存；
3. 可重复添加多套配置。聊天输入框上方的下拉框可随时切换，当前会话后续请求立即使用新模型；
4. AI 消息头会显示生成它的 Provider，例如 `[DeepSeek 主力]`。

配置只保存在本机。桌面端将 API Key 加密后写入 `config.json`；浏览器回退到 `localStorage` 的 `ai-memory-v4-settings` 键（明文，仅用于浏览器演示）。结构如下：

```json
{
  "providers": [
    {
      "id": "provider-...",
      "preset": "deepseek",
      "alias": "DeepSeek 主力",
      "baseUrl": "https://api.deepseek.com",
      "apiKey": "sk-...",
      "model": "deepseek-flash",
      "status": "ok",
      "lastTestedAt": 1730000000000
    }
  ],
  "activeProviderId": "provider-...",
  "theme": "dark"
}
```

任何 OpenAI 兼容的 `/chat/completions` 服务都可以作为自定义 Provider。

### 导入旧历史

在左下角「导入历史」、设置里的「导入历史 JSON / ZIP」，或直接把文件拖到窗口里。支持 DeepSeek 官方导出、旧版 AI 记忆中枢的 `data.json`/ZIP。

## Tauri 桌面端

```bash
npm run tauri dev
# 或发布构建
npm run tauri build
```

Windows 若遇到 `ring`/`cl.exe` 长路径编译失败，使用短 target 目录：

```powershell
$env:CARGO_TARGET_DIR="E:\t"; npm run tauri build -- --bundles nsis
```

Tauri 桌面端保留本机文件能力（导入历史、导出备份）。V4 **不启动旧 companion HTTP 服务**：

- 没有 `/api/session`、`/api/import`、`/api/latest`；
- 没有 Chrome 扩展到本地的数据中转；
- 所有数据读写都走 Tauri 文件命令：`database.json`、`config.json`、`usage_stats.json`，均为原子写入；
- 唯一临时 HTTP 是用户主动打开的「手机同步」，只监听局域网，关闭弹窗立即停止。

Windows V4 发布物见 `release/`（portable + NSIS setup + SHA256SUMS）；V4 暂未发布 Android 端，旧 Android 1.13 UI 不属于本次交付。

## 数据与架构

```
src/web/v4/
├── types.ts      UniversalConversation / UniversalMessage / TabState / AppSettings
├── data.ts       Tauri native files + browser fallback
├── api.ts        OpenAI-compatible streaming + usage parsing
├── import.ts     JSON / ZIP → UniversalConversation
├── memory.ts     本地分词 + TF-IDF 记忆检索
├── demo.ts       内置示例记忆
├── main.ts       terminal UI, tabs, RAG, templates, undo, auto-save
└── styles.css    #0d1117 极客暗色 IDE 视觉
```

数据流：

```
API 流式回答 ──┐
               ├── UniversalConversation ── database.json ── 历史/搜索/洞察
导入 JSON/ZIP ─┘                                      │
                                                      └─ 下次追问：最近 10 条 / 完整继承
```

## 手机同步

侧栏底部「手机同步」按钮 → 生成带临时 token 的二维码。电脑端复用 `start_lan_sync` Rust 命令，在 8081–8091 中选取空闲端口监听 `0.0.0.0`；手机扫码下载 `data.json`，用于手机端接收/离线导入。

- 必须同一 Wi-Fi；Windows 首次运行如被防火墙拦截，请允许专用网络；
- 传输内容只包含当前本地 `UniversalConversation` 快照，不经过公网；
- 关闭弹窗、点击停止或退出应用后服务停止。

![手机同步](docs/v4-phone-sync.png)

![Toast](docs/v4-toast.png)

## Tailwind 与阅读模式

V4 仍是 **vanilla TypeScript + DOM**，不是 React/Vue。为避免引入新的运行时，聊天区按原生 Tailwind utility 重构（`tailwind.config.cjs` + `postcss.config.cjs` + `@tailwind utilities`）：

> **v4.1.0-ui 变更中（2026-11-02）**：以下为 v4.0 的历史写法，已不再作为视觉规范。v4.1.0-ui 起以 `REQUIREMENTS.md` + `stitch/design-systems/` 为准：用户气泡 `#4D6BFE` 底 / `#EEF2FF` 字 / 12px 圆角右下直角；AI 气泡 `#161B22`（亮色 `#FFFFFF`）/ `#E6EDF3` 字 / 1px 边框 / 12px 圆角左下直角；禁止 `rounded-2xl`、`bg-blue-600`、Emoji 标签与 `🍴` 字样。

- 聊天 AI 气泡：`bg-[#161b22] border border-[#30363d] text-[#c9d1d9] rounded-2xl rounded-tl-sm p-4 max-w-[85%]`；
- 用户气泡：`bg-blue-600 text-white rounded-2xl rounded-tr-sm p-4 max-w-[85%] self-end`；
- 消息外层 `flex items-start gap-3`，用户 `flex-row-reverse`，头像 `w-8 h-8 shrink-0`；代码/引用块统一 `#0b0f19`。

标签标题在 v4.0 用 Emoji 前缀区分阅读 / 对话，v4.1.0-ui 起改为 SVG 图标 + 文字。阅读模式下头部显示「创建继承分支」：可选最近 10 条或完整历史，克隆到新的 `[继承]` 标签，原对话不变。消息数超过 10 条时右侧出现用户消息大纲，点击滚动并用 `IntersectionObserver` 高亮当前条目。输入框保持 100–260px 自动增高，底部工具栏为模型 / 记忆 / 模板 / 发送。

> 由于现有项目没有 React/Vue 运行时，无法直接接入 Vue/React SFC/TSX。以上是同一结构与行为的 vanilla DOM 等价实现；若必须使用 React/Vue 组件，需要先做框架迁移，而不是只替换样式。

![继承分支](docs/v4-branch.png)

## 验证

- `npm run typecheck` 通过；
- `npm test`：17 个测试文件 / 112 个用例通过；
- `npm run build:web`：单文件网页，约 5.06 MB（gzip 1.80 MB）；
- 浏览器 CDP 验收：空库 onboarding、加载内置示例记忆、新建对话、RAG 引用卡、模板提取/调用、删除 + 撤销、标签切换均通过；
- 原生层已验证 `cargo check` 0 warning；浏览器回退路径验证了置顶、完整继承 Token 提示、内部工具栏与双主题。
- 本地 OpenAI 兼容测试服务验证：流式发送 → 自动保存 → 刷新页面后数据仍在；
- CDP 验收：亮色 Toast 白底黑字、暗色 Toast `rgb(31,41,55)` 白字带图标；记忆开关切换与“已关闭/已开启”提示；左侧历史无继承下拉；
- 手机同步弹窗二维码与状态 UI 已验证（截图见 `docs/v4-phone-sync.png`）。

## 边界

- 桌面端 API Key 加密保存在本机 `config.json`；浏览器回退为 `localStorage` 明文。请使用自己的设备与账号。
- 本工具不代理、不转发、不上传任何对话。
- 旧版扩展与 companion 代码不再由 V4 启动；如需从浏览器采集历史，先导出为 JSON 再导入。
