# 设计落地实现清单（v4.1.0-ui）

> 目标：把 `stitch/` 的「星辰 / 冬季」双主题落到现有 v4 前端。
> 原则：只改 DOM 结构、CSS、图标与文案；不改数据、API、存储、导入导出等 TS 业务逻辑；不引入 React。
> 本文是唯一事实源。`DESIGN.md` 仍含旧词汇与 980/700 断点，冲突时以本文与 `REQUIREMENTS.md` 为准。

基线：分支 `feat/ui-v5`，起点提交 `chore: baseline before ui v5`。
当前规模：`main.ts` 3368 行、`styles.css` 3689 行、`index.html` 485 行、`components/` 三件共 1416 行。

---

## 0. 已确认的决策（不再讨论）

**节奏**

1. 分两阶段。阶段 1 = token + 侧栏 + Tab + 消息区 + Composer + Dashboard 最小壳 + 移动端仅 token；阶段 2 = 洞察图表细节、设置页、移动端结构。
2. Dashboard 阶段 1 只做：统计卡、平台胶囊、热力图容器、空态重画；`buildHeatmap` 聚合与 ECharts 交互逻辑不动。
3. 移动端阶段 1 只收颜色 / 圆角 / 阴影 / 安全区，布局留到阶段 2。

**范围与词汇**

4. 删除全部臆造能力与词汇：记忆地图 / 记忆单元 / 向量切片 / 自动向量化 / 增量索引 / Ollama / Claude 直连 / `v1.0.4` 角标 /「敬请期待」占位。全仓无对应实现代码（embedding 相关 grep 仅命中一条 CSS 注释）。
5. 命名：产品名保留「AI 记忆中枢」；`dashboard` Tab 名 **洞察**，页标题 **统计**；`TabState.kind` 仍只有 `dashboard | conversation | search`。
6. 后端边界：只允许新增**只读派生函数**；不碰 `db.ts`、存储 schema、`types.ts` 存储结构、Tauri command、双轨存储。
7. 不保留旧版水墨主题作为第三套主题。
8. 删除设置页「9 平台开关」：v4 全仓无 `enabledPlatforms` 引用，是无效控件。

**实现纪律**

9. CSS 治理：原地改，先删后加；本轮**禁止新增任何 `!important`**；阴影只允许浮层。
10. 先拆 `--danger` 再换主色（当前同一红色 `#dc2626` 既当主色又当危险色）。
11. 断点只保留 **1024**（侧栏折叠）与 **768**（单列移动），清理 700/720/760 孤立档；不采用 640。
12. 组件只渲染，事件绑定留在 `main.ts`；新元素统一 `data-action` 委托。不引入 React，不重构既有绑定。
13. 一 WP 一 commit（`feat(ui): wp0 token replacement` 式）。
14. 入库：`stitch/`、`DESIGN.md`、`IMPLEMENTATION.md`、`AGENTS.md`、`docs/agents/`；`visual-audit/`、`.tmp/`、`.idea/` 进 `.gitignore`（已完成）。
15. 阶段 1 验收通过 → 合回 `master` + tag `v4.1.0-ui`；不引入 Playwright。
16. 验收：逐屏肉眼对照 + `DESIGN.md` 第 12 节 15 条 + `npm run typecheck` + `npm run build:web` 双绿。

**追加裁决（用户已确认）**

- **C2**：允许修改 `buildHeatmapOption` / `buildWordCloudOption` 里的**颜色常量与字号**，必须去掉紫色与旧 GitHub 蓝，换成 `#4D6BFE` 体系；聚合逻辑不动。
- **C3**：删除设置页「9 平台开关」。
- 导入幂等已验证：`import.ts` 用 `import:<platform>:<sessionId>` 稳定 id 去重，无需额外处理。

---

## 1. 代码地图（实际行号）

| 文件 | 职责 | 本次是否修改 |
|---|---|---|
| [src/web/index.html](src/web/index.html) | 侧栏、桌面设置弹窗、移动设置页、移动 Tab 的静态 HTML（485 行） | 改结构 / 文案 |
| [src/web/v4/main.ts](src/web/v4/main.ts) | 入口、主题、Tab、Dashboard、对话面板、事件绑定（3368 行） | 改模板字符串与渲染，不改业务调用 |
| [src/web/v4/components/sidebar.ts](src/web/v4/components/sidebar.ts) | 侧栏渲染（613 行） | 改结构与样式 |
| [src/web/v4/components/chat-area.ts](src/web/v4/components/chat-area.ts) | 消息气泡、流式、空态、多选（276 行） | 改结构与样式 |
| [src/web/v4/components/composer.ts](src/web/v4/components/composer.ts) | 输入框、模型切换、记忆、模板、发送/停止（527 行） | 改结构与样式 |
| [src/web/v4/styles.css](src/web/v4/styles.css) | 全局变量、暗色主题、亮色覆盖、响应式（3689 行） | 全量替换 token 与冲突规则 |
| [tailwind.config.cjs](tailwind.config.cjs) | 语义色映射（`--*-rgb` 通道） | 改 `primary.foreground` |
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

- 主题解析：`main.ts` L250–254（`resolvedTheme()` + `matchMedia`）；L256–267（`applyTheme()`）；L269–273（`setTheme()`）。默认 `system`。
- Tab 列表：`main.ts` L632–653（`renderTabs()`）、L655–693（`setActiveTab()`）；Tab 状态与 `DASHBOARD_TAB`：L80、L110。
- Dashboard 数据：`main.ts` L913–930（`buildDashboardStats()`）。
- 热力图：`main.ts` L938–999（`buildHeatmapOption()`）。
- 词云：`main.ts` L1000–1073（`buildWordCloudOption()`）。
- Dashboard 面板模板与初始化：`main.ts` L1074–1124（`ensureDashboardPanel()`）；L1126–1139（`refreshDashboard()`）。
- 对话面板：`main.ts` L1145–1194（`ensureConversationPanel()`）；大纲 L1195–1247；正文刷新 L1310–1360。
- Token 用量：`main.ts` L700–721（`recordUsage()`）；`src/web/stats.ts` `computeStats`。
- 对话导出 / 选中导出：`main.ts` L435–455。
- 设置弹窗开关：`main.ts` L2004–2023（`openSettings()` / `closeSettings()`）。
- 桌面设置结构：`index.html` L140–227（设置弹窗）、L230–248（回收站）、L249–296（提供商编辑）、L298–338（分支/模板）。
- 移动设置页：`index.html` L362–426；移动 Tab 栏 L428–437（当前只有「对话 / 设置」两个 Tab）。
- 移动洞察二级页：`index.html` L459–480；视图切换 `main.ts` L2599–2611（`setMobileView()`）。
- 侧栏条目模板：`sidebar.ts` L165–207。
- 消息渲染：`chat-area.ts` L79–150、L153–224。
- Composer：`composer.ts` L99–132。
- 暗色变量：`styles.css` L1–86；Tailwind `--tw-*` 默认值 L108–126；亮色变量 L1153–1214；亮色零散覆盖延续到 L1302 / L1705 / L1793 / L3337 / L3588 / L3632。
- 当前断点（待收敛）：L791 / L799 / L838（980、700）；L1040（720）；L1414（760）；L2344 / L2455 / L2743 / L2766 / L2822 / L2982 / L3482 / L3656（768）；L2959（min-width 769）。

---

## 2. 命名与词汇表

| 场景 | 用 | 禁用 |
|---|---|---|
| 产品名 | AI 记忆中枢 | 星辰、记忆地图、记忆单元 |
| Dashboard Tab 文案 | 洞察 | 仪表盘、记忆地图 |
| Dashboard 页标题 | 统计 | 你的记忆地图 |
| 数据来源 | API 对话、导入历史 | 向量切片、自动向量化、增量索引 |
| 模型提供商 | DeepSeek / Kimi / 自定义 | Ollama、Claude 直连、书生 |
| 移动端 Tab | 对话 / 洞察 / 设置（阶段 2 结构） | 记忆、大脑 |

平台白名单 9 个（`src/web/app-settings.ts` L14–24）：deepseek、chatgpt、claude、gemini、kimi、doubao、yuanbao、qwen、glm。
提供商预设 3 个（`src/web/v4/types.ts` L114）：`deepseek | kimi | custom`。

---

## 3. Token 迁移表

### 3.1 暗色（替换 `styles.css` L1–86）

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
| `--bg-rgb` | `20 18 15` | `11 15 25` |
| `--fg-rgb` | `236 230 218` | `230 237 243` |
| `--muted-rgb` | `38 33 25` | `28 33 43` |
| `--muted-fg-rgb` | `138 128 113` | `110 118 129` |
| `--primary-rgb` | `220 38 38` | `77 107 254` |
| `--accent` | `#dc2626` | `#4D6BFE` |
| `--accent-soft` | `rgba(220,38,38,.12)` | `rgba(77,107,254,.08)` |
| `--accent-strong` | `#ef4444` | `#3F5BE8` |
| `--border-rgb` | `120 108 92` | `48 54 61` |
| `--ambient-1/2`、`--glow-a..d`、`--accent-glow` | 红金光斑 / 流光环 | 全部删除 |
| `--code-bg` / `--code-glow` | `#0b0a08` / 红光 | `#0D1117` / 删除 |
| `--md-code-bg` | `#0b0a08` | `#0D1117` |
| `--md-code-text` | `#d8d0c2` | `#E6EDF3` |
| `--md-inline-bg` | `#241f18` | `#1C212B` |
| `--md-inline-border` | 宣纸线 | `#30363D` |
| `--md-inline-text` | `#e6a25c` | `#E6EDF3` |
| `--md-table-head` | `#241f18` | `transparent` |
| `--md-border` | 宣纸线 | `#30363D` |
| `--md-quote-bg` | `rgba(38,33,25,.72)` | `#161B22` |
| `--surface-input` | `#15120f` | `#10151F` |
| `--bubble-user` | `#3d2f28` | `#4D6BFE` |
| `--bubble-user-text` | `#ffffff` | `#EEF2FF` |
| `--bubble-ai` | `rgba(236,230,218,.03)` | `#161B22` |
| `--bubble-ai-text` | `#d8d0c2` | `#E6EDF3` |
| `--text-on-accent` | `#ffffff` | `#EEF2FF` |
| `--toast-bg` | `#1f2937` | `#1C212B` |
| `--toast-text` | `#ffffff` | `#E6EDF3` |
| `--toast-border` | `rgba(255,255,255,.1)` | `#30363D` |
| `--toast-shadow` | 双层重阴影 | `0 4px 20px rgba(0,0,0,.25)` |
| `--shadow-sm/md/lg/xl` | 多层投影 | 删除（改 `none` 或直接移除引用） |
| `--focus-ring` | 红色 3px | `0 0 0 2px rgba(77,107,254,.35)` |
| `--radius-sm / --radius / --radius-lg` | 8 / 12 / 16 | 8 / 12 / 24（24 只给 Composer） |
| `--sidebar-width` | `286px` | `260px`，新增 `--sidebar-width-collapsed: 64px` |
| `--green / --orange / --danger` | 保持 | `#3FB950 / #D29922 / #F85149`（危险色不再借用主色） |

**新增变量**：`--elevated` `#1C212B`、`--input-bg` `#10151F`、`--code-text` `#E6EDF3`、`--primary-soft` `rgba(77,107,254,.08)`、`--overlay` `rgba(1,4,9,.72)`、`--shadow-overlay` `0 4px 20px rgba(0,0,0,.25)`。
`--info` 当前是 `var(--accent-strong)`，换色后自动跟随，无需单独改。

### 3.2 亮色（重写 `styles.css` L1153–1214）

| Token | 值 |
|---|---|
| `--bg` | `#F7F8FA` |
| `--bg-rgb` / `--fg-rgb` | `247 248 250` / `17 24 39` |
| `--panel` / `--elevated` / `--input-bg` / `--sidebar` | `#FFFFFF` |
| `--panel-soft` | `#F3F4F6` |
| `--border` / `--border-soft` | `#E5E7EB` / `#F0F1F3` |
| `--border-rgb` | `229 231 235` |
| `--text` / `--text-dim` / `--text-muted` | `#111827` / `#6B7280` / `#9CA3AF` |
| `--muted-rgb` / `--muted-fg-rgb` | `243 244 246` / `156 163 175` |
| `--primary-rgb` | `77 107 254` |
| `--accent` / `--accent-strong` | `#4D6BFE` / `#3F5BE8` |
| `--accent-soft` | `rgba(77,107,254,.08)` |
| `--danger` | `#DC2626` |
| `--green` / `--orange` | `#1A7F37` / `#9A6700` |
| `--ambient-*` / `--glow-*` / `--accent-glow` / `--code-glow` | 全部删除 |
| `--code-bg` / `--md-code-bg` | `#161B22`（代码块保持深色） |
| `--md-code-text` | `#E6EDF3` |
| `--md-inline-bg` / `--md-inline-border` / `--md-inline-text` | `#F3F4F6` / `#E5E7EB` / `#111827` |
| `--md-table-head` | `transparent` |
| `--md-border` | `#E5E7EB` |
| `--md-quote-bg` | `#F3F4F6` |
| `--surface-input` | `#FFFFFF` |
| `--bubble-user` / `--bubble-user-text` | `#4D6BFE` / `#EEF2FF` |
| `--bubble-ai` / `--bubble-ai-text` | `#FFFFFF` / `#111827` |
| `--text-on-accent` | `#EEF2FF` |
| `--window` / `--chrome` 类硬编码 | 统一改为变量或删除 |
| `--shadow-overlay` | `0 4px 16px rgba(0,0,0,.06)` |
| `--focus-ring` | `0 0 0 2px rgba(77,107,254,.25)` |

亮色零散覆盖（L1216–1302、L1705、L1793、L3337、L3588、L3632）中的 `rgba(73, 80, 87, …)` 银灰硬编码，逐步替换为 `var(--border)` / `var(--panel-soft)` / `var(--text-muted)`，随对应 WP 处理。

### 3.3 Tailwind

- [ ] `tailwind.config.cjs`：`primary.foreground` 从 `#ffffff` 改为 `#EEF2FF`。
- [ ] 保留 `corePlugins: { preflight: false }` 与 `styles.css` L108–126 的 `--tw-*` 默认变量块（`-translate-y-1/2`、ring、shadow 依赖它）。
- [ ] 语义色继续走 `rgb(var(--*-rgb) / <alpha-value>)`，不新增独立色板。

---

## 4. 断点与响应式

| 目标断点 | 用途 | 现状 |
|---|---|---|
| `max-width: 1024px` | 侧栏自动折叠为 64px | 现为 980px（L791） |
| `max-width: 768px` | 单列移动布局、隐藏桌面侧栏、移动 Tab 栏 | 已存在多处（L2344/2455/2743/2766/2822/2982/3482/3656） |
| 清理 | 700（L799/838）、720（L1040）、760（L1414）、`min-width: 769`（L2959） | 合并进 1024/768 两档 |

折叠宽度统一由 `--sidebar-width-collapsed: 64px` 驱动，替换 `#app.is-sidebar-collapsed { --sidebar-width: 56px; }`（L201）的硬编码。

---

## 5. 工作包

### 阶段 1

#### WP0 基础层（必须先做，只动 token 层）

- [ ] 替换 `styles.css` L1–86 暗色变量为 3.1 表。
- [ ] 重写 L1153–1214 亮色变量为 3.2 表，删除旧银灰主色。
- [ ] 拆分 `--danger`：暗 `#F85149` / 亮 `#DC2626`，确保删除、错误、停止不变蓝。
- [ ] 删除 `--ambient-1/2`、`--glow-a..d`、`--accent-glow`、`--code-glow` 及其全部引用；`#app` 背景只剩纯色 `var(--bg)`，移除 `radial-gradient`（L159–160 一带）。
- [ ] 阴影：卡片、侧栏、输入框 `box-shadow: none`；仅弹窗、抽屉、Toast、浮层保留 `--shadow-overlay`。
- [ ] `--sidebar-width: 260px`，新增 `--sidebar-width-collapsed: 64px`。
- [ ] 断点收敛：980→1024，700/720/760→768，删除 769 孤立档。
- [ ] 删除本轮可安全移除的旧 `!important`；本轮不新增任何 `!important`。
- [ ] `tailwind.config.cjs`：`primary.foreground` → `#EEF2FF`。
- [ ] 校验：`npm run typecheck` + `npm run build:web` 双绿；`rg "#14120f|#0b0a08|#f8f9fa|rgba\(220, 38, 38" src/web/v4/styles.css` 仅剩危险色。

#### WP1 侧栏（`sidebar.ts`）

- [ ] 260px 展开 / 64px 折叠；折叠只留 Logo、新建图标、搜索图标、模型状态点。
- [ ] 分组：置顶 + 按月份，组头 12px/500，可折叠。
- [ ] 条目两行：标题 13px 截断；第二行左侧 API / IMPORT 标签，右侧 `日期 · 消息数`，两端对齐不重叠。
- [ ] 选中：左侧 3px `--primary` 竖条 + `--primary-soft`。
- [ ] 分支：子项缩进 16px + 1px 竖线；父项显示分支数。
- [ ] 底部：导入历史、设置、模型状态（绿/红/灰）+ 模型名。
- [ ] 搜索框：16px 图标绝对定位 + `padding-left: 34px`。
- [ ] 保留全部 `data-action` 与 `data-id`。

#### WP2 Tab 栏（`main.ts` L632–693）

- [ ] 高 48px，横向滚动。
- [ ] 类型图标（SVG）：阅读 / 对话 / 检索；后接标题，`max-width: 220px` 省略。
- [ ] 关闭按钮 16px；激活态 2px 主色下划线 + 主色 8% 底。
- [ ] 切换保留各自滚动位置（现有逻辑不动，只加容器 class）。
- [ ] 删除文本 `📖 / 💬` 等 Emoji 前缀。

#### WP3 消息区（`chat-area.ts`）

- [ ] 用户气泡：右对齐、`--primary` 底、`#EEF2FF` 字、12px 圆角右下 0、85%。
- [ ] AI 气泡：左对齐、`--panel` 底、1px 边框、12px 圆角左下 0、85%。
- [ ] 头像 32px；移动 28px。
- [ ] 思考折叠：12px 次要色，展开最大 240px 内部滚动。
- [ ] 引用胶囊：`来自《标题》`，最多 3 枚 + “…”；点击跳转逻辑不改。
- [ ] 版本切换 `< 1/2 >`；元信息 `模型 · tokens · 日期`。
- [ ] 操作浮条：无底色无边框，hover 淡入，图标 16px。
- [ ] 流式光标 + 停止后「已停止」。
- [ ] Markdown 表格透明底 + 1px 边框；代码块深色卡片 + 语言标签 + 复制 + 横滑（`markdown.ts` 不改，只改 CSS）。

#### WP4 Composer（`composer.ts` L99–132）

- [ ] 左右 16px、底部 16px；24px 圆角；桌面 100–260px；移动 44px–20vh。
- [ ] 底栏左：模型 select、记忆开关、模板；右：发送 / 红色停止。
- [ ] 发送键 32×32、圆角 8；生成中只换颜色与图标，不换文案。
- [ ] 占位文案：`继续这段记忆，或直接问一个问题…`。
- [ ] 错误 banner 位于输入框上方，1 行 12px + 重试。
- [ ] 删除「回答由 AI 生成」类文案（若有）。
- [ ] 移动端 `padding-bottom: calc(8px + env(safe-area-inset-bottom))`。

#### WP5 Dashboard 最小壳（`main.ts` L1074–1139）

- [ ] 头部文案：eyebrow 改 `INSIGHT / LOCAL MEMORY` 保留，`<h1>`「你的记忆地图」→「统计」，副标题改为数据口径说明。
- [ ] 统计卡固定四项：对话数 / 消息数 / 正文字符 / 活跃天，数字 24px tabular。
- [ ] 9 平台胶囊 + 选中态；平台名称只允许真实 9 个。
- [ ] 热力图容器与空态重画；`buildHeatmapOption` 只改颜色常量与字号，聚合逻辑不动（C2）。
- [ ] 词云 `buildWordCloudOption` 只改颜色常量与字号，去紫色 / 旧 GitHub 蓝（C2）。
- [ ] 空态仅在 `conversations.length === 0` 时出现。
- [ ] 删除 `v1.0.x` / `星辰视觉规范` 角标。

#### WP5b 阶段 1 移动端 token

- [ ] 只收颜色 / 圆角 / 阴影 / `env(safe-area-inset-*)`；不改移动端布局结构。
- [ ] 底栏、抽屉、操作表按新 token 着色，Emoji 图标留给 WP9。

### 阶段 2

#### WP6 检索结果

- [ ] 摘要区加载态（三点 + 文案），完成后整段出现（后端非流式，不伪造逐字流）。
- [ ] 本地片段引用卡：标题、3 行截断、score、平台、日期、箭头。
- [ ] 无结果文案 +「直接问模型」主按钮。
- [ ] 命中跳转阅读 Tab 并滚动定位（复用现有 search 逻辑）。

#### WP7 桌面设置（`index.html` L140–227）

- [ ] 改为 4 组：账户与授权 / 数据与安全 / 数据接入 / 外观与偏好。
- [ ] 账户与授权：状态、机器码、激活码、激活按钮、四类错误文案（接 `license.ts`，不改逻辑）。
- [ ] 数据与安全：存储路径 + 更换目录、备份/恢复、回收站（3 天）。
- [ ] 数据接入：提供商卡（DeepSeek / Kimi / 自定义；测试连接、启用、编辑、删除）；导入 JSON/ZIP。**删除 9 平台开关（C3）**。
- [ ] 外观与偏好：主题三态、Token 用量。
- [ ] 删除「书生 / Ollama / Claude 直连 / 自动向量化 / 增量索引」等不存在的项。
- [ ] 卡片 1px、12px、无阴影；危险按钮红描边。
- [ ] 保留窗口原生控制，不新增假三键。

#### WP8 移动端结构（`index.html` L362–480）

- [ ] 底部 3 Tab：对话 / 洞察 / 设置；图标 20px + 11px，激活仅变色。现状是 2 Tab + 二级洞察页，需把洞察提升为一级 Tab。
- [ ] 顶部与底部 `env(safe-area-inset-*)`。
- [ ] M1 对话首页：单列卡片 + 历史抽屉 + 长按操作。
- [ ] M2 直连：88% 气泡、贴键盘输入框、停止键。
- [ ] M3 阅读：全屏正文、毛玻璃返回、提问浅底 + 3px 左竖线、代码块横滑、底部 Composer、阅读/对话胶囊。
- [ ] M4 洞察：搜索、平台胶囊、词云、热力图、扫码 FAB。
- [ ] M5 设置：单列卡片流，禁止顶部横向 Tab。
- [ ] M6 扫码：取景框、权限失败文案、下载进度（接 `mobile-sync.ts` / `lan-sync.ts`）。

### 收尾

#### WP9 图标

- [ ] `icons.ts` 补齐所需 SVG：copy / trash / branch / sparkles / search / settings / plus / chevron / book / chat / stop / qr / folder / download / upload / check / alert。
- [ ] 全仓 `rg "📖|💬|⚡|📌|⚠|✨|📷|⚙️|📋|🗑|📄|🧾|📝|☑|💾|📤|📥" src/web` 结果应为 0。
- [ ] 全仓 `rg "material-symbols|Material Symbols" src/web` 结果应为 0。
- [ ] 平台图标仅 9 个真实平台，移除 Ollama / LibreChat / Perplexity。

#### WP10 验收

- [ ] `npm run typecheck`
- [ ] `npm run build:web`
- [ ] `npm run dev:web` 后实测 1440×900 与 390×844。
- [ ] 暗色 / 亮色 / 跟随系统 三态切换无残留旧色。
- [ ] 点击路径：新建对话 → 发送 → 停止 → 分支 → 导出 → 搜索 → 设置 → 主题 → 移动 Tab。
- [ ] 控制台无报错；IndexedDB 数据未被清空。
- [ ] 对照 `DESIGN.md` 第 12 节 15 条验收清单逐条勾选。

---

## 6. 设计屏 → 代码落点

| 屏 | 主要文件 | 关键函数 / 区块 |
|---|---|---|
| D1 统计（洞察） | `main.ts` | L1074–1139 Dashboard 模板 + `refreshDashboard()` |
| D2 阅读页 | `main.ts` + `chat-area.ts` + `markdown.ts` | L1145–1194 对话面板；消息渲染；大纲 L1195–1247 |
| D3 直连对话 | `chat-area.ts` + `composer.ts` | L79–224；Composer L99–132 |
| D4 检索结果 | `main.ts` + `search.ts` | `refreshSearchPanel()` L777–845 + 引用卡 |
| D5 设置 | `index.html` L140–227 + `main.ts` L2004–2023 | 设置弹窗与事件 |
| M1–M6 | `index.html` L362–480 + `main.ts` `setMobileView()` L2599–2611 | 移动设置 / 移动 Tab / 移动视图切换 |
| 图标 | `icons.ts` / `platform-icons.ts` | SVG 工厂 |

---

## 7. 风险与清理顺序

1. **`--accent` 一色两用**：当前红色既当主色又当危险色。必须先拆 `--danger`，否则删除、错误、停止会全部变蓝。
2. **旧 CSS 的 `!important` 与移动端覆盖块**：先删旧规则再加新规则，避免新样式被覆盖；本轮新增 0 条 `!important`。
3. **`mask-composite` 流光边框**：随 `--glow-*` 一起删除，不再沿用。
4. **Tailwind base 缺失**：保留 `styles.css` L108–126 的 `--tw-*` 默认变量声明，否则 `-translate-y-1/2`、ring、shadow 工具类失效。
5. **硬编码宽度**：全仓搜 `286px`、`w-72`、`w-[260px]`，统一到 `--sidebar-width`；折叠态 56px → 64px。
6. **纯白**：`#ffffff` 仅允许作亮色面板底与开关圆点；文字与按钮前景统一 `#EEF2FF`。
7. **不动业务逻辑**：`db.ts / data.ts / api.ts / memory.ts / fork.ts / export.ts / import.ts / license.ts / sync-import.ts / types.ts` 只读引用，不重写实现。
8. **不动 Rust / Tauri**：`src-tauri/` 不在本轮范围内。

---

## 8. 执行顺序与提交

1. WP0 → typecheck / build 双绿 → `feat(ui): wp0 token replacement`。
2. WP1 侧栏 + WP2 Tab → 桌面壳层截图对照。
3. WP4 Composer + WP3 消息区 → 对话主链路可用。
4. WP5 Dashboard 最小壳 + WP5b 移动 token。
5. 阶段 1 验收（WP10 精简版）→ 合 `master` + tag `v4.1.0-ui`。
6. 阶段 2：WP6 → WP7 → WP8 → WP9 → WP10 全量验收。

每完成一个 WP 打一次勾，并在对应页面截图留档；未通过验收不进入下一个 WP。
