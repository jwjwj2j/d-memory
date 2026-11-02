# 设计落地实现清单

> 目标：把 [DESIGN.md](DESIGN.md) 的星辰 / 冬季双主题落到现有 v4 前端。
> 原则：只改 DOM 结构、CSS、图标与文案；不改数据、API、存储、导入导出等 TS 业务逻辑；不引入 React。

---

## 0. 已确认的决策

- [x] 全量换肤：删除水墨暖色（`#14120f / #dc2626 / 环境光`），统一为 `#0B0F19` / `#F7F8FA` + `#4D6BFE`。
- [x] 桌面 260px 侧栏 + 64px 折叠；移动 390×844。
- [x] 移动端 3 Tab：对话 / 洞察 / 设置。
- [x] 图标全部内联 SVG；字体 system-ui；正文 15px/1.7。
- [x] 卡片 12px、按钮 8px、标签 6px、输入框 24px；阴影只允许浮层。
- [ ] 待确认：是否保留旧版主题作为第三套（当前决定：不保留）。

---

## 1. 代码地图

| 文件 | 职责 | 本次是否修改 |
|---|---|---|
| [src/web/index.html](src/web/index.html) | 侧栏、桌面设置弹窗、移动设置页、移动 Tab 的静态 HTML（485 行） | 改结构 / 文案 |
| [src/web/v4/main.ts](src/web/v4/main.ts) | 入口、主题、Tab、Dashboard、对话面板、事件绑定（3368 行） | 改模板字符串与渲染，不改业务调用 |
| [src/web/v4/components/sidebar.ts](src/web/v4/components/sidebar.ts) | 侧栏渲染（613 行） | 改结构与样式 |
| [src/web/v4/components/chat-area.ts](src/web/v4/components/chat-area.ts) | 消息气泡、流式、空态、多选（276 行） | 改结构与样式 |
| [src/web/v4/components/composer.ts](src/web/v4/components/composer.ts) | 输入框、模型切换、记忆、模板、发送/停止（527 行） | 改结构与样式 |
| [src/web/v4/styles.css](src/web/v4/styles.css) | 全局变量、暗色主题、亮色覆盖、响应式（约 1300 行） | 全量替换 token 与冲突规则 |
| [tailwind.config.cjs](tailwind.config.cjs) | 语义色映射 | 改 primary / panel / input 映射 |
| [src/web/icons.ts](src/web/icons.ts) | 图标 | 补 SVG，删除字符/emoji |
| [src/web/platform-icons.ts](src/web/platform-icons.ts) | 平台图标 | 仅保留 9 个真实平台 |
| [src/web/v4/db.ts](src/web/v4/db.ts) | IndexedDB | 禁止修改 |
| [src/web/v4/data.ts](src/web/v4/data.ts) | 数据查询 | 禁止修改 |
| [src/web/v4/api.ts](src/web/v4/api.ts) | 模型 API | 禁止修改 |
| [src/web/v4/memory.ts](src/web/v4/memory.ts) | 记忆挂载 | 禁止修改 |
| [src/web/v4/fork.ts](src/web/v4/fork.ts) | 分支 | 禁止修改 |
| [src/web/v4/export.ts](src/web/v4/export.ts) / [import.ts](src/web/v4/import.ts) | 导入导出 | 禁止修改 |
| [src/web/v4/license.ts](src/web/v4/license.ts) | 激活授权 | 只接 UI，不改逻辑 |
| [src/web/v4/sync-import.ts](src/web/v4/sync-import.ts) / [android-bridge.ts](src/web/v4/android-bridge.ts) | 扫码同步 | 只接 UI |
| [src/web/v4/types.ts](src/web/v4/types.ts) | 类型 | 禁止修改 |

**关键位置**

- 主题解析：`main.ts` L250–277（`document.documentElement.dataset.theme`）。
- Tab 渲染：`main.ts` L632–693（`renderTabs()` / `setActiveTab()`）。
- Dashboard：`main.ts` L1081–1123（统计卡、热力图、词云、`refreshDashboard()`）。
- 对话面板：`main.ts` L1145–1190。
- 桌面设置：`index.html` L140–226；事件：`main.ts` L2147–2279。
- 移动设置与 Tab：`index.html` L361–437。
- 侧栏条目模板：`sidebar.ts` L165–207。
- 消息渲染：`chat-area.ts` L79–150、L153–224。
- Composer：`composer.ts` L99–132。
- 暗色变量：`styles.css` L2–86；亮色覆盖：L1153–1276；断点：L788–840。

---

## 2. Token 迁移表

### 2.1 暗色（替换 `styles.css` L2–86）

| 现有变量 | 现值 | 新值 |
|---|---|---|
| `--bg` | `#14120f` | `#0B0F19` |
| `--bg-elevated` | `#0b0a08` | `#10151F` |
| `--sidebar` | `#1a1714` | `#0B0F19` |
| `--panel` | `#1c1916` | `#161B22` |
| `--panel-soft` | `#262119` | `#1C212B` |
| `--border` | `rgba(236,230,218,.10)` | `#30363D` |
| `--border-soft` | `rgba(236,230,218,.06)` | `#3D444D` |
| `--text` | `#ece6da` | `#E6EDF3` |
| `--text-dim` | `#b9af9e` | `#8B949E` |
| `--text-muted` | `#8a8071` | `#6E7681` |
| `--primary-rgb` | `220 38 38` | `77 107 254` |
| `--accent` | `#dc2626` | `#4D6BFE` |
| `--accent-soft` | `rgba(220,38,38,.12)` | `rgba(77,107,254,.08)` |
| `--accent-strong` | `#ef4444` | `#3F5BE8` |
| `--accent-glow` / `--glow-*` / `--ambient-*` | 红金光斑 | 全部删除 |
| `--code-bg` / `--md-code-bg` | `#0b0a08` | `#0D1117` |
| `--md-code-text` | `#d8d0c2` | `#E6EDF3` |
| `--md-inline-bg` | `#241f18` | `#1C212B` |
| `--md-inline-text` | `#e6a25c` | `#E6EDF3` |
| `--md-table-head` | `#241f18` | `transparent` |
| `--md-border` | 宣纸线 | `#30363D` |
| `--bubble-user` | `#3d2f28` | `#4D6BFE` |
| `--bubble-user-text` | `#ffffff` | `#EEF2FF` |
| `--bubble-ai` | `rgba(236,230,218,.03)` | `#161B22` |
| `--bubble-ai-text` | `#d8d0c2` | `#E6EDF3` |
| `--text-on-accent` | `#ffffff` | `#EEF2FF` |
| `--toast-bg` | `#1f2937` | `#1C212B` |
| `--toast-text` | `#ffffff` | `#E6EDF3` |
| `--toast-border` | `rgba(255,255,255,.1)` | `#30363D` |
| `--toast-shadow` | 双层重阴影 | `0 4px 20px rgba(0,0,0,.25)` |
| `--shadow-sm/md/lg/xl` | 多层投影 | 删除（或用 `none`） |
| `--focus-ring` | 红色 3px | `0 0 0 2px rgba(77,107,254,.35)` |
| `--radius-sm / --radius / --radius-lg` | 8 / 12 / 16 | 8 / 12 / 24（24 只给 Composer） |
| `--sidebar-width` | `286px` | `260px` |
| `--green / --orange / --danger` | 保持 | `#3FB950 / #D29922 / #F85149` |

**新增变量**：`--elevated` `#1C212B`、`--input-bg` `#10151F`、`--code-text` `#E6EDF3`、`--primary-soft` `rgba(77,107,254,.08)`、`--overlay` `rgba(1,4,9,.72)`、`--shadow-overlay` `0 4px 20px rgba(0,0,0,.25)`。

### 2.2 亮色（重写 `styles.css` L1153–1276）

| Token | 值 |
|---|---|
| `--bg` | `#F7F8FA` |
| `--panel` / `--elevated` / `--input-bg` | `#FFFFFF` |
| `--border` | `#E5E7EB` |
| `--text` / `--text-dim` / `--text-muted` | `#111827` / `#6B7280` / `#9CA3AF` |
| `--accent` | `#4D6BFE` |
| `--danger` | `#DC2626` |
| `--code-bg` / `--md-code-bg` | `#161B22`（代码块保持深色） |
| `--bubble-user` / `--bubble-user-text` | `#4D6BFE` / `#EEF2FF` |
| `--bubble-ai` / `--bubble-ai-text` | `#FFFFFF` / `#111827` |
| `--shadow-overlay` | `0 4px 16px rgba(0,0,0,.06)` |

### 2.3 Tailwind

- [ ] `tailwind.config.cjs`：`primary.foreground` 从 `#ffffff` 改为 `#EEF2FF`。
- [ ] 增加 `panel` / `elevated` / `input` 语义色（可选，优先直接用 CSS 变量）。
- [ ] 保留 `preflight: false`，并确认 `--tw-*` 默认变量仍在 `styles.css` 重置块中。

---

## 3. 工作包

### WP0 基础层（必须先做）

- [ ] 替换 `styles.css` L2–86 全部变量。
- [ ] 删除全部引用 `--ambient-*` / `--glow-*` / `--accent-glow` 的规则（背景光斑、流光边框）。
- [ ] 全局背景改为纯色 `var(--bg)`，移除 `radial-gradient` / `linear-gradient` 背景层。
- [ ] 阴影规则统一：卡片、侧栏、输入框的 `box-shadow` 全部移除；仅弹窗、抽屉、Toast、浮层保留 `--shadow-overlay`。
- [ ] 重写 L1153–1276 亮色覆盖，禁止残留 `#14120f` / `#dc2626` / `#ffffff`。
- [ ] 断点调整：`980px` → 1024px（侧栏折叠），`700px` → 640px（移动布局）。
- [ ] 清理旧 `!important` 与重复媒体查询块。
- [ ] `--sidebar-width` 改为 260px，并新增 `--sidebar-width-collapsed: 64px`。
- [ ] 跑 `rg "#14120f|#0b0a08|#dc2626|#ef4444|rgba\\(220, 38, 38" src/web`，结果应为 0（危险操作按钮除外）。

### WP1 侧栏（`sidebar.ts`）

- [ ] 260px 展开 / 64px 折叠；折叠只留 Logo、新建图标、搜索图标、模型状态点。
- [ ] 分组：置顶 + 按月份，组头 12px/500，可折叠。
- [ ] 条目两行：标题 13px 截断；第二行左侧 API / IMPORT 标签，右侧 `日期 · 消息数`，两端对齐不重叠。
- [ ] 选中：左侧 3px `--primary` 竖条 + `--primary-soft`。
- [ ] 分支：子项缩进 16px + 1px 竖线；父项分支数。
- [ ] 底部：导入历史、设置、模型状态（绿/红/灰）+ 模型名。
- [ ] 搜索框：16px 图标绝对定位 + `padding-left: 34px`。
- [ ] 保留全部 `data-action` 与 `data-id`。

### WP2 Tab 栏（`main.ts` L632–693）

- [ ] 高 48px，横向滚动。
- [ ] 类型图标（SVG）：阅读 / 对话 / 检索；后接标题，`max-width: 220px` 省略。
- [ ] 关闭按钮 16px；激活态 2px 主色下划线 + 主色 8% 底。
- [ ] 切换保留各自滚动位置（现有逻辑不动，只加容器 class）。
- [ ] 删除文本 `📖 / 💬` 等 Emoji 前缀。

### WP3 消息区（`chat-area.ts`）

- [ ] 用户气泡：右对齐、`--primary` 底、`#EEF2FF` 字、12px 圆角右下 0、85%。
- [ ] AI 气泡：左对齐、`--panel` 底、1px 边框、12px 圆角左下 0、85%。
- [ ] 头像 32px；移动 28px。
- [ ] 思考折叠：12px 次要色，展开最大 240px 内部滚动。
- [ ] 引用胶囊：`来自《标题》`，最多 3 枚 + “…”；点击跳转逻辑不改。
- [ ] 版本切换 `< 1/2 >`；元信息 `模型 · tokens · 日期`。
- [ ] 操作浮条：无底色无边框，hover 淡入，图标 16px。
- [ ] 流式光标 + 停止后“已停止”。
- [ ] Markdown 表格透明底 + 1px 边框；代码块深色卡片 + 语言标签 + 复制 + 横滑（`markdown.ts` 不改，只改 CSS）。

### WP4 Composer（`composer.ts` L99–132）

- [ ] 左右 16px、底部 16px；24px 圆角；桌面 100–260px；移动 44px–20vh。
- [ ] 底栏左：模型 select、记忆开关、模板；右：发送 / 红色停止。
- [ ] 发送键 32×32、圆角 8；生成中只换颜色与图标，不换文案。
- [ ] 占位文案：`继续这段记忆，或直接问一个问题…`。
- [ ] 错误 banner 位于输入框上方，1 行 12px + 重试。
- [ ] 删除“回答由 AI 生成”类文案（若有）。
- [ ] 移动端 `padding-bottom: calc(8px + env(safe-area-inset-bottom))`。

### WP5 Dashboard（`main.ts` L1081–1123）

- [ ] 统计卡固定四项：对话数 / 消息数 / 正文字符 / 活跃天，数字 24px tabular。
- [ ] 删除任何“记忆单元 / 向量切片 / 连续记录 / 衍生实体”文案。
- [ ] 热力图：365 天、周一至周日 7 行、5 级主色透明度（0/15/30/50/80%）。
- [ ] 词云：只统计用户提问，字号 12–32，单色阶。
- [ ] 9 平台胶囊 + 选中态；平台名称只允许真实 9 个。
- [ ] 空态仅在 `conversations.length === 0` 时出现，有数据时不显示。
- [ ] 删除 `v1.0.x` / `星辰视觉规范` 角标。

### WP6 检索结果

- [ ] 摘要区加载态（三点 + 文案），完成后整段出现（后端非流式，不伪造逐字流）。
- [ ] 本地片段引用卡：标题、3 行截断、score、平台、日期、箭头。
- [ ] 无结果文案 + “直接问模型”主按钮。
- [ ] 命中跳转阅读 Tab 并滚动定位（复用现有 search 逻辑）。

### WP7 桌面设置（`index.html` L140–226）

- [ ] 改为 4 组：账户与授权 / 数据与安全 / 数据接入 / 外观与偏好。
- [ ] 账户与授权：状态、机器码、激活码、激活按钮、四类错误文案（接 `license.ts`，不改逻辑）。
- [ ] 数据与安全：存储路径 + 更换目录、备份/恢复、回收站（3 天）。
- [ ] 数据接入：提供商卡（DeepSeek / Kimi / 自定义；测试连接、启用、编辑、删除）；9 平台开关；导入 JSON/ZIP。
- [ ] 外观与偏好：主题三态、Token 用量。
- [ ] 删除“书生 / Ollama / Claude 直连 / 自动向量化 / 增量索引”等不存在的项。
- [ ] 卡片 1px、12px、无阴影；危险按钮红描边。
- [ ] 保留窗口原生控制，不新增假三键。

### WP8 移动端（`index.html` L361–437）

- [ ] 底部 3 Tab：对话 / 洞察 / 设置；图标 20px + 11px，激活仅变色。
- [ ] 顶部与底部 `env(safe-area-inset-*)`。
- [ ] M1 对话首页：单列卡片 + 历史抽屉 + 长按操作。
- [ ] M2 直连：88% 气泡、贴键盘输入框、停止键。
- [ ] M3 阅读：全屏正文、毛玻璃返回、提问浅底 + 3px 左竖线、代码块横滑、底部 Composer、阅读/对话胶囊。
- [ ] M4 洞察：搜索、平台胶囊、词云、热力图、扫码 FAB。
- [ ] M5 设置：单列卡片流，禁止顶部横向 Tab。
- [ ] M6 扫码：取景框、权限失败文案、下载进度（接 `mobile-sync.ts` / `lan-sync.ts`）。

### WP9 图标

- [ ] `icons.ts` 补齐所需 SVG：copy / trash / branch / sparkles / search / settings / plus / chevron / book / chat / stop / qr / folder / download / upload / check / alert。
- [ ] 全仓 `rg "📖|💬|⚡|📌|⚠|✨" src/web` 结果应为 0。
- [ ] 全仓 `rg "material-symbols|Material Symbols" src/web` 结果应为 0。
- [ ] 平台图标仅 9 个真实平台，移除 Ollama / LibreChat / Perplexity。

### WP10 验收

- [ ] `npm run typecheck`
- [ ] `npm run build:web`
- [ ] `npm run dev:web` 后实测 1440×900 与 390×844。
- [ ] 暗色 / 亮色 / 跟随系统 三态切换无残留旧色。
- [ ] 点击路径：新建对话 → 发送 → 停止 → 分支 → 导出 → 搜索 → 设置 → 主题 → 移动 Tab。
- [ ] 控制台无报错；IndexedDB 数据未被清空。
- [ ] 对照 `DESIGN.md` 第 12 节 15 条验收清单逐条勾选。

---

## 4. 设计屏 → 代码落点

| 屏 | 主要文件 | 关键函数 / 区块 |
|---|---|---|
| D1 记忆地图 | `main.ts` | L1081–1123 Dashboard 模板 + `refreshDashboard()` |
| D2 阅读页 | `main.ts` + `chat-area.ts` + `markdown.ts` | L1145–1190 对话面板；消息渲染；大纲 `outline.ts` |
| D3 直连对话 | `chat-area.ts` + `composer.ts` | L79–224；Composer L99–132 |
| D4 检索结果 | `main.ts` + `search.ts` | 搜索面板渲染 + 引用卡 |
| D5 设置 | `index.html` L140–226 + `main.ts` L2147–2279 | 设置弹窗与事件 |
| M1–M6 | `index.html` L361–437 + `main.ts` `setActiveTab()` | 移动设置 / 移动 Tab / 移动视图切换 |
| 图标 | `icons.ts` / `platform-icons.ts` | SVG 工厂 |

---

## 5. 风险与清理顺序

1. **`--accent` 一色两用**：当前红色既当主色又当危险色。换蓝后必须先拆出 `--danger`，否则删除、错误、停止会全部变蓝。
2. **旧 CSS 的 `!important` 与移动端覆盖块**：先删旧规则再加新规则，避免新样式被覆盖。
3. **`mask-composite` 流光边框**：直接删除，不再沿用。
4. **Tailwind base 缺失**：保留现有 `--tw-*` 默认变量声明，否则 `-translate-y-1/2`、ring、shadow 工具类会再次失效。
5. **硬编码宽度**：全仓搜索 `286px`、`w-72`、`w-[260px]`，统一到 `--sidebar-width`。
6. **纯白**：`#ffffff` 仅允许作亮色面板底与开关圆点；文字与按钮前景统一 `#EEF2FF`。
7. **不动业务逻辑**：`db.ts / data.ts / api.ts / memory.ts / fork.ts / export.ts / import.ts / license.ts / sync-import.ts / types.ts` 只读引用，不重写实现。

---

## 6. 建议执行顺序

1. WP0 基础层 → 跑 typecheck / build。
2. WP1 侧栏 + WP2 Tab → 桌面壳层截图对照。
3. WP4 Composer + WP3 消息区 → 对话主链路可用。
4. WP5 Dashboard + WP6 检索。
5. WP7 设置。
6. WP8 移动端。
7. WP9 图标清理 → WP10 全量验收。

每完成一个 WP 打一次勾，并在对应页面截图留档；未通过验收不进入下一个 WP。
