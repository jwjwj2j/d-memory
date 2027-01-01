# AI 记忆中枢 · Memory Terminal

**本地优先、隐私安全的跨平台 AI 生产力与长期记忆终端。**

把多平台导出的历史对话与 API 直连对话收敛进同一个本地记忆库，基于 **SQLite（WAL + FTS5）/ Dexie.js** 毫秒级检索，在对话时静默挂载上下文与长期记忆条目，并在回答结束后自动沉淀为可检索、可星标、可反链的个人知识资产。

> **默认私有**：桌面/Android 端数据存于本机 **SQLite (`memory.db`)**，API Key 经 **AES-256-GCM** 加密写入 `config.json`；Web 单文件版数据存于 **Dexie.js (IndexedDB)**，API Key 加密写入独立 `ai-memory-v4-secure` 密文仓（不可导出主密钥）。不经过任何第三方中转；局域网同步仅在用户主动打开时临时启动，结束即优雅停机。

---

## 核心能力（v4.2.1 · React 19 + Liquid Glass + SQLite/Axum）

### 1. Apple Liquid Glass 液态玻璃界面 & 统一组件体系
- **全端液态玻璃视觉**：暗色 / 亮色 / 跟随系统三态切换，默认液态蓝（`#007AFF` / `#0A84FF`），支持多强调色、静态壁纸（关闭 / 轻透 / 原生 + 内置图 + 自定义图库播放队列）、`prefers-reduced-motion`；Android WebView 下自动关闭列表卡片模糊防掉帧。
- **统一 `<Icon />` 与共享 UI 原语**：全应用零外部图标字体/图标包依赖，统一 `strokeWidth=1.75` 内联 Lucide 风格 `<Icon />`、`IconButton`、`Modal`（焦点锁定/`Esc`/遮罩关闭）、`Popover`、`ContextMenu`；桌面无边框窗口支持原生拖拽与精致控制键。
- **严格样式门禁**：Stylelint 零容忍基线（`{}`）—— 零 `!important`、零 `linear-gradient`、Token 块外零硬编码十六进制色。

### 2. 高效对话与知识沉淀
- **虚拟滚动长对话**：基于 `@tanstack/react-virtual` 渲染千条级消息流畅不卡顿，恢复 **150ms / 块边界流式渲染节流** 与代码块「行号 / 换行」状态保留，附件图片 URL 采用 64 条上限 LRU 自动回收防内存泄漏。
- **全链路对话控制**：
  - **AI 回复**：星标收藏（精选摘录）、朗读/停止（TTS）、复制、码点安全选中引用追问（`clipQuoteText`）、快捷微调重说（更简短 / 更详细 / 换成列表 / 翻译成英文）、多版本候选切换（`< 1/2 >`）、创建分支、多选批量操作、删除。
  - **用户提问**：复制、行内**编辑并重发**、从此处分叉。
  - **流式可靠性**：草稿按秒落库、冷启动中断恢复提示、输出触顶（`length`）一键「继续生成」、队列排队与插话。
- **Spotlight 全局命令面板（`⌘/Ctrl + K`）**：一键检索历史对话、精选摘录、长期记忆条目、切换模型/主题或触发常用操作；配合 `⌘/Ctrl + N`（新建）、`⌘/Ctrl + ,`（设置）、`⌘/Ctrl + \`（折叠侧栏）、`⌘/Ctrl + F`（对话内查找高亮跳转）。
- **知识关联**：
  - **精选摘录（书签）**：洞察页集中展示所有星标回答，支持一键跳回原消息与导出 Markdown。
  - **本地双向反链**：基于 `parentSessionId` 与 `memoryRefs` 纯本地派生「父对话 / 派生分支 / 被引用」，嵌入右侧大纲面板（支持滚动自动高亮联动）。
  - **记忆来源悬停预览**：悬停 `来自《标题》` 即可预览命中片段与相关度分值。
- **富文本阅读增强**：GitHub 风格 Callouts（`NOTE` / `TIP` / `IMPORTANT` / `WARNING` / `CAUTION`）、零依赖离线数学公式（`$...$` / `$$...$$`，跳过代码块与货币价格）、`<details>` 折叠块、代码行号与自动换行开关。
- **Composer 增强**：斜杠命令可视化补全（`/compact`、`/export`、`/model`、`/new`、`/search`、`/tpl`）、提示词模板快捷胶囊、**拖拽上传图片/文档/PDF**（含全窗口拖入历史 JSON / ZIP 导入）、**语音输入（ASR）** 实时声波/倒计时浮层与一键整理成要点。

### 3. 本地优先多模态与长期记忆
- **统一 9 平台导入**：支持 DeepSeek、ChatGPT、Claude、Gemini、Kimi、豆包、元宝、通义千问、GLM 官方导出 JSON / ZIP，稳定去重键保证重复导入幂等。
- **长期记忆条目 + TF-IDF / FTS5 融合检索**：支持常驻设定与主/次关键词触发条目；检索页结合本地 TF-IDF 与 SQLite FTS5，支持时间 / 模型 / 来源 / 分类标签筛选及手动 AI 总结。
- **DeepSeek 官方全家桶能力（按需开启）**：联网搜索与来源卡（正文不混联网角标）、深度搜索工具时间线、图片理解（≤4 张）、文档 OCR（页级进度）、TTS 自动/分段朗读与 ASR 语音识别。
- **洞察与数据安全**：365 天活跃度热力图、TF-IDF 关键词云与 Top 8 分布、数据源占比（ECharts 按需懒加载）、本地附件总览（`AttachmentsPanel`，支持排序/筛选/跳回所属对话/孤儿清理）、3 天回收站、设置导入预览（v1–v2，不含 Key）、定时本机自动备份与 `VACUUM INTO` SQLite 一致性快照。

### 4. 局域网双向增量同步
- 基于 **Axum + Tokio** 异步 HTTP 服务（支持 `GET /api/sync/export?token=...&since=...&bidirectional=1` 与 `POST /api/sync/push?token=...`），保护本机较新编辑、支持 gzip 压缩传输、恒定时间 Token 校验、8 次/60 秒限流与优雅 `oneshot` 停机，兼容旧版单向客户端。

---

## 技术栈

| 层级 | 技术选型 |
| --- | --- |
| **前端框架** | React 19、TypeScript 5、Zustand 5、`@tanstack/react-virtual` 3 |
| **样式与图标** | Tailwind CSS 3（utilities）、模块化 Apple Liquid Glass CSS、统一自研 `<Icon />` |
| **富文本与图表** | `marked`、`dompurify`、离线 LaTeX 渲染器、ECharts 5 + `echarts-wordcloud`（动态分包） |
| **Web 存储** | **Dexie.js 4**（IndexedDB `ai-memory-v5-dexie`，兼容 `file://`，自动迁移旧 `localStorage`/IDB）+ Web Crypto AES-GCM 密钥仓 |
| **桌面 & Android 后端** | **Tauri v2** + **Rust**（edition 2021）、**Axum 0.8** + **Tokio 1**（异步局域网同步）、**rusqlite 0.32**（SQLite `bundled` + WAL + FTS5 trigram） |
| **安全与工具** | `aes-gcm`、`hmac`、`sha2`、`mid`（桌面一机一码）、`jszip`、`docx`、`qrcode`、`segmentit` |
| **构建与测试** | Vite 8（`singlefile` 单文件网页版 + 多 chunk Tauri 版 + Chrome/Firefox 扩展）、Vitest 5（85 文件 / 563 用例）、Rust `cargo test`（11 用例）、Stylelint 16 |

---

## 目录结构

```text
src/web/
├── icons.ts                 # 统一 SVG 图标注册表（向后兼容 icon()/categoryIcon()）
├── markdown.ts              # marked + DOMPurify + Callouts + 代码行号/换行/复制
├── math-render.ts           # 零依赖离线 LaTeX 数学公式渲染
└── v4/
    ├── app/
    │   ├── App.tsx          # React 19 根应用壳（双 Shell、全局快捷键、全局拖入导入）
    │   ├── components/      # 共享 UI 原语（Icon/IconButton/Modal/Popover/ContextMenu）
    │   ├── chrome/          # Sidebar / TopTabs / CommandPalette / MobileNav / Toast / WallpaperLayer / LicenseGate
    │   ├── store/           # Zustand useAppStore 与 slices/polish-helpers
    │   └── views/           # ChatView / MessageItem / ChatFindBar / Composer / VoiceOverlay / InsightsView / SearchView / SettingsView / AttachmentsPanel / Modals
    ├── storage/             # 统一 StorageRepository（Dexie + Tauri SQLite + 自动迁移）
    ├── styles/              # liquid-glass.css / features.css / polish.css / chat-polish.css / composer-polish.css / data-polish.css
    └── *.ts                 # 领域纯模块（api / memory / memory-entries / bookmarks / backlinks / command-palette / session-status / sync-merge / import / export / tts / asr / ocr / key-vault / license …）

src-tauri/src/
├── lib.rs                   # Tauri v2 入口与命令注册
├── storage.rs               # 存储路径、AES-256-GCM 加密配置、备份与恢复
├── license.rs               # 一机一码机器码与激活校验
├── db/mod.rs                # SQLite WAL + FTS5 + 自动迁移 + VACUUM INTO 热快照
└── sync/mod.rs              # Axum + Tokio 异步双向增量局域网同步
```

---

## 快速开始

### 1. 安装依赖与开发预览（Web）

```bash
npm install
npm run dev:web
```

### 2. 质量门禁与测试

```bash
npm run typecheck      # TypeScript 类型检查
npm run lint:css       # Stylelint 严格设计 Token 检查（基线 0）
npm test               # Vitest 单元测试（85 文件 / 563 用例）
cargo test --lib --manifest-path src-tauri/Cargo.toml   # Rust 后端单元测试
```

### 3. 构建产物

```bash
npm run build:web        # dist-web/index.html（单文件离线网页版，可直接双击打开）
npm run build:tauri-web  # dist-tauri/（多 chunk 懒加载，供 Tauri 使用）
npm run build:chrome     # dist/chrome/（伴生浏览器扩展）
npm run build:firefox    # dist/firefox/（Firefox 伴生扩展）
```

### 4. Tauri 桌面端与 Android 打包

详见 [docs/agents/project-memory.md](docs/agents/project-memory.md) §3：

```powershell
# 建议将 target 移出工作区并统一 TMP
$env:TMP              = "<repo>\.tmp\build-tmp"
$env:TEMP             = $env:TMP
$env:TMPDIR           = $env:TMP
$env:CARGO_TARGET_DIR = "$env:LOCALAPPDATA\Temp\ds-build\target-4.2.1"
$env:CARGO_BUILD_JOBS = "2"

# Windows NSIS 安装包
npm run tauri build

# Android arm64 APK（JDK 21 + 可写 CARGO_HOME 副本）
npx tauri android build --apk --target aarch64
```

---

## 数据与隐私边界

- 桌面/Android 端：主库为本机 `memory.db`（WAL 模式，自动保留旧 `database.json` 作为回退副本）；API Key 加密保存在 `config.json`。
- Web 端：对话与模板保存在 IndexedDB `ai-memory-v5-dexie`；API Key 保存在独立 AES-GCM 密文仓 `ai-memory-v4-secure`。
- 二进制安装包与临时构建产物不入库（发布包统一放置于 GitHub Releases 或本地 `dist-release/`）。
