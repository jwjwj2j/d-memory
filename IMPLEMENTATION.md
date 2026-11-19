# 设计落地实现清单（v4.1.0-ui 历史施工单）

> **2026-11-19 覆盖说明**：本文记录 v4.1.0-ui 的施工顺序、DOM 结构与优先级裁决，仍可作为历史参考；但代码地图、行号、文件规模、`GLOSSARY.md` / `docs/adr/` 是否存在的判断已被 v4.3 与能力主线推翻。当前代码位置、术语、壁纸边界以 `docs/adr/0007-wallpaper-plugin-surface.md`、`docs/adr/0008-source-display-without-inline-marks.md`、`GLOSSARY.md` 与 `src/web/v4` 为准。本文不重写全文。
>
> 目标：把 `stitch/` 的「星辰 / 冬季」双主题落到现有 v4 前端。
> 原则：只改 DOM 结构、CSS、图标与文案；不改数据、API、存储、导入导出等 TS 业务逻辑；不引入 React。
> 视觉口径以 `stitch/design-systems/*` 与 `stitch/screens/` 基准图为准；与 `REQUIREMENTS.md` 冲突时，业务口径以 `REQUIREMENTS.md` 为准，视觉优先级仍按本文「规范优先级与冲突裁决」执行。

基线：分支 `feat/ui-v5`，起点提交 `chore: baseline before ui v5`。
历史规模（v4.1.0-ui 时）：`main.ts` 3368 行、`styles.css` 3689 行、`index.html` 485 行、`components/` 三件共 1416 行。**当前规模已因壁纸 v4.3 与新增组件变化，不要按这些行号定位。**

---

## 0. 已确认的决策（不再讨论）

**节奏**

1. **全盘落地**（Q1）：D1–D5 桌面 + M1–M6 移动全部按 stitch 实现。“先桌面后移动”只是施工顺序，不再是交付边界；仍一 WP 一 commit。
2. Dashboard 全量：统计卡、9 平台胶囊（含真实筛选）、热力图、词云、最近记忆、空态；`buildHeatmap` 聚合与 ECharts 交互逻辑不动，只加可选 `platform` 只读筛选（Q7）。
3. 移动端全量结构改造（Q9）：3 个一级 Tab + 全屏阅读 + 扫码沿用 `lan-sync`。

**范围与词汇**

4. 删除全部臆造能力与词汇：记忆地图 / 记忆单元 / 向量切片 / 自动向量化 / 增量索引 / Ollama / Claude 直连 / `v1.0.4` 角标 /「敬请期待」占位。全仓无对应实现代码（embedding 相关 grep 仅命中一条 CSS 注释）。
5. 命名：产品名保留「AI 记忆中枢」；`dashboard` Tab 名 **洞察**，页标题 **统计**；`TabState.kind` 扩为四种：`dashboard | conversation | search | settings`（Q6，R14 同步更新）。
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
15. 全量验收通过 → 合回 `master` + tag `v4.1.0-ui`；不引入 Playwright。
16. 验收：逐屏肉眼对照 `stitch/screens/` 基准图 + `REQUIREMENTS.md` 口径 + `npm run typecheck` + `npm run build:web` 双绿。

**追加裁决（用户已确认）**

- **C2**：允许修改 `buildHeatmapOption` / `buildWordCloudOption` 里的**颜色常量与字号**，必须去掉紫色与旧 GitHub 蓝，换成 `#4D6BFE` 体系；聚合逻辑不动。
- **C3**：删除设置页「9 平台开关」。
- 导入幂等已验证：`import.ts` 用 `import:<platform>:<sessionId>` 稳定 id 去重，无需额外处理。

**第二轮裁决（Q6–Q10，2026-11-02 用户确认）**

17. 设置从弹窗改为 Tab：新增 `settings` kind，桌面与移动共用；R14 改为四类。
18. 平台胶囊必须有真实行为：只读派生函数加可选 `platform` 参数，联动统计卡 / 热力图 / 最近记忆；不改聚合口径与存储。
19. 最近记忆纳入洞察页：`memoryRefs` 最多的 3 条，点击跳阅读 Tab；无数据隐藏整卡；删除「查看全部归档」假链接。
20. 移动端 M1–M6 全做，一级 Tab 改「对话 / 洞察 / 设置」；M2 只作对话内直连态；扫码沿用 `lan-sync`。
21. stitch 未覆盖页（回收站、提供商编辑、分支/模板、激活、Token 明细）只套 token 与组件语言，保留业务结构。

**第三轮裁决（逐屏重建，2026-11-02 用户确认）**

22. 接受「逐屏重建、放弃打补丁」：允许新增页面级 DOM 与 CSS，数据层（`data.ts` / `db.ts` / schema / Tauri command）不碰。
23. M1 改为列表首页：启动进列表；列表承担历史入口，抽屉只留扫码同步与导入历史。
24. M5 按 stitch 卡组重做：主题 / 模型提供商 / 本地数据存储 / 数据与安全 / 数据与记忆导出 / 会话回收站 / 记忆洞察 / 账户与本地授权；模型提供商必须填真实能力（DeepSeek / Kimi / OpenAI 兼容），禁止假项。
25. D2 桌面阅读改为三栏：左侧导航、中间无气泡正文、右侧常驻大纲；大纲必须始终可见（无提问时显示空态）。
26. D1 一次性补齐：内容区 1240px 居中、中心「回忆」搜索真实触发检索、统计卡图标、热力格 10px、词云填满卡片、示例数据扩到 20 条。
27. Q6 有意差异保留：产品名「AI 记忆中枢」、页标题「统计」、删除的旧版假链接（v1.0.4 / 查看全部归档）不恢复；选择模式与 AI 搜索图标保留。

**规范优先级与冲突裁决（2026-11-02 文档对照结论）**

- 业务规则：`REQUIREMENTS.md` > 本文件 > `README.md` / `docs/HANDOFF.md` / `docs/ANDROID.md`（后三者是历史记录）。
- 视觉口径：`stitch/design-systems/*` + `stitch/screens/` > README 里的 v4.0 Tailwind 写法。
- 已被本轮作废的历史约束（已在源文档就地标注）：
  - `docs/HANDOFF.md` §5 第 5 条：侧栏不得显示消息数/分支数 → **作废**（WP1 两行列表需要）。
  - `docs/ANDROID.md` §5：移动端「书架」Tab、阅读→书架返回链 → **作废**（Q9 统一为对话 / 洞察 / 设置）。
  - `README.md` §Tailwind：`rounded-2xl`、`bg-blue-600`、Emoji 标签与 `🍴` → **作废**（改用 12px 圆角、`#4D6BFE`、SVG）。
- `AGENTS.md` 的 `.scratch` issue 约定只约束新建 issue / ticket；本特性沿用根目录产品文档，不新建 `.scratch/*/spec.md`。
- `GLOSSARY.md` / `docs/adr/` 当前不存在（`docs/agents/domain.md` 允许缺失时静默）；术语以 `REQUIREMENTS.md` 第 2 节为准，不阻塞执行。
- CI 口径（`.github/workflows/ci.yml`）：`typecheck` + `test` + `build:web` + `build:chrome` + `build:firefox`；每 WP 至少三绿（typecheck / test / build:web），WP10 跑齐 CI 五项。
- `docs/HANDOFF.md` 历史修补记录中的移动端发送键 56×56 / 圆角 18px 是旧视觉，按 stitch「发送键 32×32 / 圆角 8」执行。
- `docs/HANDOFF.md` 的「全局兜底 CSS 必须留在 `styles.css` 末尾」仍是有效实现约束，WP 改动不得移动或删除该段。

**第四轮文档对照（2026-11-02，实施前审计）**

对照范围：`REQUIREMENTS.md`、本文件、`AGENTS.md`、`docs/agents/*`、`README.md`、`docs/HANDOFF.md`、`docs/ANDROID.md`、`DESIGN.md`，以及 `tsconfig.json` / `vitest.config.ts` / `package.json`。`GLOSSARY.md` 与 `docs/adr/` 不存在，按 `docs/agents/domain.md` 静默处理，术语以 `REQUIREMENTS.md` 第 2 节与本文件第 2 节为准。

发现并已处置的冲突：

1. **R19 vs 第三轮裁决 23**：R19 写「手机同步仅在设置页」，裁决 23 要求移动抽屉保留扫码。→ R19 改为「设置页数据与安全 + 移动端抽屉」两处入口。
2. **R14 / R17 vs M5 全屏页**：R14 / R17 写「移动端与桌面共用同一 Tab / 入口」，实际 M5 是独立全屏视图。→ 改为「共用同一份设置状态」，桌面 Tab 行为不变。
3. **规则 9「本轮禁止新增 `!important`」vs 本轮新增样式**：M5、M1 列表、D2 阅读块曾新增 `!important`。→ 全部移除，改用 ID / 结构选择器提权；既有全局 `[hidden]` 兜底与既有强制层保持不变。
4. **README v4.0 历史口径**：56px 折叠、聊天气泡、侧栏底部手机同步、底栏导入/设置。→ README 顶部加覆盖说明，不改写历史段落。
5. **docs/HANDOFF.md 视觉/交互口径**：气泡、大纲出现条件、主题色等与现行实现不符。→ 顶栏加覆盖说明，业务约束仍以 `REQUIREMENTS.md` 为准。
6. **DESIGN.md 占位内容**：C1 记为「空」，实际含无意义字符。→ 改为三份事实源的入口页，不再承载设计细节。
7. **AGENTS.md `.scratch` 约定**：本特性不新建 issue / ticket，沿用根目录产品文档，无实际冲突。
8. **测试与代码规范**：`tsc --noEmit`、`vitest run`、三个构建；本轮改动均为 DOM / CSS / 文案，无新增派生函数，因此不新增单测。第四轮候选 A/B 新增了纯函数模块，已补 `insights-view.test.ts` / `message-ops.test.ts`。
9. **版本号**：`package.json` 仍为 `4.0.0`，UI 里程碑用 tag `v4.1.0-ui` 标记，两者不冲突。
10. **`stitch/fix-prompts.md`（参考提示词）D5 vs C3**：提示词要求「9 个平台启用开关」，C3 明确删除。→ 提示词降级为非规范文档，已加差异声明，C3 生效。
11. **参考提示词 D5 四组 vs M5 八卡组**：桌面设置仍为四组，移动 M5 为八卡组，手机同步归入数据类分组。→ 已在 `REQUIREMENTS.md` §6 与 R19 分列两端口径。
12. **参考提示词 D1「你的记忆地图」vs Q6「统计」**：Q6 有意差异保留，标题用「统计」；已在提示词顶部标注。

结论：以上冲突均已就地解决，无遗留阻塞，可继续功能实现。

**第四轮第二批实现记录（2026-11-02，已完成）**

- ✅ M2：AI 卡页眉统一为「模型 · 推理完成 · N tokens · 时间」（停止时改「已停止」）；单条消息缺 model 时回退 `conversation.model`，缺 usage 时不伪造 token；移动对话态改为卡内页眉；Composer 工具栏去 Tailwind `!` 类，发送键统一 32×32 / 圆角 8。
- ✅ M3：桌面与移动阅读态加 CSS 计数器章节编号（01…）、章节分隔线与杂志式段落节奏；手机「目录」浮层复用大纲数据，点击跳转后自动收起。
- ✅ M4：洞察页新增周期筛选（全部 / 近 7 / 30 / 365 天，仅前端状态，热力图固定 365 天不跟随）、数据源占比卡（按对话数统计 API / 导入，只读派生）、关键词分布卡（TF-IDF Top 8 单色阶条形）、热力图「较少 → 较密集」纯 HTML 五级图例；桌面与手机回忆搜索框均支持回车提交，手机提交后自动收起洞察浮层。
- ✅ D2 收尾：用户标签改为「用户 · 日期」（导入链路没有导入时间戳，不写「导入于」以避免假时间），并移除重复时间；AI token 文案改为「推理完成 · N tokens」。
- ✅ 手机发送键 56×56 / 圆角 18 的旧规则已删除，按 stitch 32×32 / 圆角 8 执行；`styles.css` 末尾全局兜底段未移动。
- 验证：typecheck / test（20 files · 130 tests）/ build:web / build:chrome / build:firefox 全绿；截图 `visual-audit/r4-*.png`。

**第四轮第三批（2026-11-02，视觉收口 + 架构深化）**

- ✅ 移动阅读态（M3）**撤销去气泡设计**：用户提问右对齐蓝底白字气泡，AI 回答左对齐深灰/面板色气泡，与桌面气泡语言一致；章节编号与目录保留。
- ✅ D1 统计卡：上下内边距 20 / 22px、内部间距 16px，数字与脚注拉开呼吸感。
- ✅ 移动扫码 FAB：改为底部居中、Tab 栏上方 16px；`#mobile-insights .mobile-page-body` 底部留白 100px。
- ✅ 架构候选 A：新增 `src/web/v4/components/insights-data.ts`（纯派生：筛选 / 统计 / 数据源占比）与 `insights-view.ts`（`createInsightsView` 接管关键词、ECharts option 与双端图表生命周期）。`main.ts` 删除 6 个 option builder、关键词缓存与两套图表实例，只保留 mount、筛选状态、最近记忆与胶囊同步。
- ✅ 架构候选 B：删除 composer 对 `[data-messages]` 的直接 `insertAdjacentHTML` + `hardenCodeBlocks`，消息渲染统一走 `refreshConversationPanel → chatArea.renderMessages`；删除逻辑抽到 `src/web/v4/message-ops.ts`（`messagePairRange` / `removeMessages`），单删保留问答对语义、批量删保留精确索引语义，批量删除补齐 `updatedAt`、try/catch、侧栏与洞察刷新。
- ✅ 新增 `tests/message-ops.test.ts`（10 条）：问答对范围、越界/孤儿回答、范围删除、精确删除、空选择。
- ✅ 新增 `tests/insights-view.test.ts`（9 条）：平台/周期筛选、统计口径、数据源占比。
- 验证：typecheck / test（22 files · 149 tests）/ build:web / build:chrome / build:firefox 全绿。

**第四轮待实现清单（已列出，尚未执行，现全部落地）**

- M2：AI 卡内模型头与 token 计量；Composer 工具栏对齐 stitch。
- M3：杂志式文章排版（编号章节、目录）。
- M4：周期筛选、数据源占比、关键词分布卡、搜索入口。
- D2：AI 模型 / token 元信息移入卡片页眉；用户 `YOU` 文案与 stitch「用户（导入于…）」对齐。
- `docs/HANDOFF.md` 历史修补记录中的移动端发送键 56×56 / 圆角 18px 是旧视觉，按 stitch「发送键 32×32 / 圆角 8」执行。
- `docs/HANDOFF.md` 的「全局兜底 CSS 必须留在 `styles.css` 末尾」仍是有效实现约束，WP 改动不得移动或删除该段。

---

## 1. 代码地图（实际行号）

| 文件 | 职责 | 本次是否修改 |
|---|---|---|
| [src/web/index.html](src/web/index.html) | 侧栏、桌面设置弹窗、移动设置页、移动 Tab 的静态 HTML（485 行） | 改结构 / 文案 |
| [src/web/v4/main.ts](src/web/v4/main.ts) | 入口、主题、Tab、Dashboard、对话面板、事件绑定（3368 行） | 改模板字符串与渲染，不改业务调用 |
| [src/web/v4/components/sidebar.ts](src/web/v4/components/sidebar.ts) | 侧栏渲染（613 行） | 改结构与样式 |
| [src/web/v4/components/chat-area.ts](src/web/v4/components/chat-area.ts) | 消息气泡、流式、空态、多选（276 行） | 改结构与样式 |
| [src/web/v4/components/composer.ts](src/web/v4/components/composer.ts) | 输入框、模型切换、记忆、模板、发送/停止（527 行） | 改结构与样式 |
| [src/web/v4/components/insights-data.ts](src/web/v4/components/insights-data.ts) | 洞察纯派生：筛选 / 统计 / 数据源占比 | 新增（候选 A） |
| [src/web/v4/components/insights-view.ts](src/web/v4/components/insights-view.ts) | 双端洞察视图：关键词、ECharts option、图表生命周期 | 新增（候选 A） |
| [src/web/v4/message-ops.ts](src/web/v4/message-ops.ts) | 消息数组变更纯函数：问答对范围、范围/精确删除 | 新增（候选 B） |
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

> 说明：本表为第三轮起点的初始行号地图；第四轮候选 A 已把洞察派生与图表生命周期迁到 `components/insights-data.ts` / `insights-view.ts`，候选 B 已把消息删除纯逻辑迁到 `message-ops.ts`，下方旧行号仅作历史参考。

- 主题解析：`main.ts` L250–254（`resolvedTheme()` + `matchMedia`）；L256–267（`applyTheme()`）；L269–273（`setTheme()`）。默认 `system`。
- Tab 列表：`main.ts` L632–653（`renderTabs()`）、L655–693（`setActiveTab()`）；Tab 状态与 `DASHBOARD_TAB`：L80、L110。新增 `settings` kind 后，这三处与面板挂载需同时支持设置 Tab（Q6）。
- Dashboard 数据：`main.ts` L913–930（`buildDashboardStats()`），增加可选 `platform` 参数（Q7）。
- 热力图：`main.ts` L938–999（`buildHeatmapOption()`），筛选沿用同一 `platform` 参数，聚合口径不变。
- 词云：`main.ts` L1000–1073（`buildWordCloudOption()`）。
- 最近记忆：`messages.memoryRefs`（`types.ts` L49）派生，只读，新增 3 条选取函数（Q8）。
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
| 移动端 Tab | 对话 / 洞察 / 设置 | 记忆、大脑 |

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

- [x] `tailwind.config.cjs`：`primary.foreground` 从 `#ffffff` 改为 `#EEF2FF`。
- [x] 保留 `corePlugins: { preflight: false }` 与 `styles.css` L108–126 的 `--tw-*` 默认变量块（`-translate-y-1/2`、ring、shadow 依赖它）。
- [x] 语义色继续走 `rgb(var(--*-rgb) / <alpha-value>)`，不新增独立色板。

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

### 桌面端（先做）

#### WP0 基础层（必须先做，只动 token 层）

- [x] 替换 `styles.css` L1–86 暗色变量为 3.1 表。
- [x] 重写 L1153–1214 亮色变量为 3.2 表，删除旧银灰主色。
- [x] 拆分 `--danger`：暗 `#F85149` / 亮 `#DC2626`，确保删除、错误、停止不变蓝。
- [x] 删除 `--ambient-1/2`、`--glow-a..d`、`--accent-glow`、`--code-glow` 及其全部引用；`#app` 背景只剩纯色 `var(--bg)`，移除 `radial-gradient`（L159–160 一带）。
- [x] 阴影：卡片、侧栏、输入框 `box-shadow: none`；仅弹窗、抽屉、Toast、浮层保留 `--shadow-overlay`。
- [x] `--sidebar-width: 260px`，新增 `--sidebar-width-collapsed: 64px`。
- [x] 断点收敛：980→1024，700/720/760→768，删除 769 孤立档。
- [x] 删除本轮可安全移除的旧 `!important`；本轮不新增任何 `!important`。
- [x] `tailwind.config.cjs`：`primary.foreground` → `#EEF2FF`。
- [x] 校验：`npm run typecheck` + `npm run build:web` 双绿；`rg "#14120f|#0b0a08|#f8f9fa|rgba\(220, 38, 38" src/web/v4/styles.css` 仅剩危险色。

#### WP1 侧栏（`sidebar.ts` + `index.html` L43–126）· **返工**

- [x] 260px 展开 / 64px 折叠；折叠只留 Logo、新建图标、搜索图标、模型状态点。
- [x] 「＋ 新建对话」改 Primary：主色底、`var(--text-on-accent)` 文字、高 36px、圆角 8；折叠态 36×36 主色块。
- [x] 搜索框高 32px，图标 16px 绝对定位 + `padding-left: 34px`；「用 AI 搜索」收进搜索框右侧图标（Q3），不再独立成行。
- [x] 品牌：`AI` 文字方块改为纯 SVG 图标 + 文案「AI 记忆中枢」；折叠态只留图标。
- [x] 分组：置顶 + 按月份，组头 12px/500，可折叠；「选择模式」收进历史区头部图标（Q3）。
- [x] 条目两行：标题 13px 截断；第二行左侧 API / IMPORT 标签，右侧 `日期 · 消息数`，两端对齐不重叠。
- [x] 选中：左侧 3px `--primary` 竖条 + `--primary-soft`。
- [x] 分支：子项相对父卡片缩进 16px（子项水平 padding 归零 + `margin-left:16px` + 1px 竖线）；父项显示分支数。
- [x] 页脚：只留 导入历史 / 设置 / 模型状态点 + 模型名；**手机同步移入设置页**（Q3）。
- [x] 模型状态：行内「灰点=未配置 / 绿点=已配置 / 红点=连接失败」+ 模型名，删除带边框盒子。
- [x] 保留全部 `data-action` 与 `data-id`。

#### WP2 Tab 栏（`main.ts` L632–693）

- [x] 高 48px，横向滚动。
- [x] 类型图标（SVG）：阅读 / 对话 / 检索；后接标题，`max-width: 220px` 省略。
- [x] 关闭按钮 16px；激活态 2px 主色下划线 + 主色 8% 底。
- [x] 切换保留各自滚动位置（现有逻辑不动，只加容器 class）。
- [x] 删除文本 `📖 / 💬` 等 Emoji 前缀。

#### WP3 消息区（`chat-area.ts`）

- [x] 用户气泡：右对齐、`--primary` 底、`#EEF2FF` 字、12px 圆角右下 0、85%。
- [x] AI 气泡：左对齐、`--panel` 底、1px 边框、12px 圆角左下 0、85%。
- [x] 头像 32px；移动 28px。
- [x] 思考折叠：12px 次要色，展开最大 240px 内部滚动。
- [x] 引用胶囊：`来自《标题》`，最多 3 枚 + “…”；点击跳转逻辑不改。
- [x] 版本切换 `< 1/2 >`；元信息 `模型 · tokens · 日期`。
- [x] 操作浮条：无底色无边框，hover 淡入，图标 16px。
- [x] 流式光标 + 停止后「已停止」。
- [x] Markdown 表格透明底 + 1px 边框；代码块深色卡片 + 语言标签 + 复制 + 横滑（`markdown.ts` 不改，只改 CSS）。

#### WP4 Composer（`composer.ts` L99–132）

- [x] 左右 16px、底部 16px；24px 圆角；桌面 100–260px；移动 44px–20vh。
- [x] 底栏左：模型 select、记忆开关、模板；右：发送 / 红色停止。
- [x] 发送键 32×32、圆角 8；生成中只换颜色与图标，不换文案。
- [x] 占位文案：`继续这段记忆，或直接问一个问题…`。
- [x] 错误 banner 位于输入框上方，1 行 12px + 重试。
- [x] 删除「回答由 AI 生成」类文案（若有）。
- [x] 移动端 `padding-bottom: calc(8px + env(safe-area-inset-bottom))`。

#### WP5 Dashboard 全量（`main.ts` L1074–1139）

- [x] 头部文案：eyebrow `INSIGHT / LOCAL MEMORY` 保留，`<h1>` 改「统计」，副标题写数据口径；删除 `v1.0.x` / `星辰视觉规范` 角标。
- [x] 统计卡固定四项：对话数 / 消息数 / 正文字符 / 活跃天，数字 24px tabular。
- [x] 9 平台胶囊 + 选中态（主色 8% 底 + 1px 主色边框）；只允许真实 9 个平台。
- [x] **胶囊筛选行为**（Q7）：选中后统计卡 / 热力图 / 最近记忆实时过滤；`buildDashboardStats` / `buildHeatmapOption` 增加可选 `platform` 参数，聚合口径与存储不动。
- [x] 热力图容器与空态重画；5 级色阶（0 / 15% / 30% / 50% / 80%），`buildHeatmapOption` 只改颜色常量与字号（C2）。
- [x] 词云 `buildWordCloudOption` 只改颜色常量与字号，单色阶、去紫色 / 旧 GitHub 蓝（C2）。
- [x] **最近记忆卡**（Q8）：新增只读派生函数，取 `memoryRefs` 最多的 3 条，显示标题 / 平台 / 日期 / 引用条数，点击打开阅读 Tab；无数据时整卡隐藏；**不画「查看全部归档」**。
- [x] 空态仅在 `conversations.length === 0` 时出现。
- [x] 删除「记忆单元 / 向量切片数 / 连续记录」等臆造指标。

#### WP5b 移动端 token（并入 WP8）

- [x] 移动端颜色 / 圆角 / 阴影 / 安全区统一由 WP8 一并处理，不再单列提交。

### 设置与移动端（后做）

#### WP6 检索结果

- [x] 摘要区加载态（三点 + 文案），完成后整段出现（后端非流式，不伪造逐字流）。
- [x] 本地片段引用卡：标题、3 行截断、score、平台、日期、箭头。
- [x] 无结果文案 +「直接问模型」主按钮。
- [x] 命中跳转阅读 Tab 并滚动定位（复用现有 search 逻辑）。

#### WP7 设置页（`index.html` L140–227）· **改为 Tab**

- [x] 新增 `settings` kind（Q6）：桌面「设置」入口打开设置 Tab，不再开弹窗；移动端 M5 复用同一入口；`renderTabs()` / `setActiveTab()` / 面板挂载同步支持。
- [x] 结构：左侧保留 260px 应用侧栏；内容区左侧 200px 分组菜单，右侧卡片区最大宽 720px。
- [x] 桌面分组菜单四项：账户与授权 / 数据与安全 / 数据接入 / 外观与偏好；当前项主色 8% 底 + 3px 主色竖条。移动 M5 不适用此四组，按 WP8 的八卡组执行。
- [x] 账户与授权：状态、机器码（复制）、激活码、激活按钮、四类错误文案（接 `license.ts`，不改逻辑）。
- [x] 数据与安全：存储路径 + 更换目录 / 打开目录、备份与恢复、回收站（3 天）。
- [x] 数据接入（桌面）：提供商卡（DeepSeek / Kimi / 自定义；测试连接、启用、编辑、删除）；导入 JSON/ZIP；**新增「手机同步」卡**（原页脚入口迁入，接 `lan-sync`，Q3）。**删除 9 平台开关（C3）**。移动端同一能力放进 M5「数据与安全」卡组。
- [x] 外观与偏好：主题三态、Token 用量（单色阶条形）。
- [x] 删除「书生 / Ollama / Claude 直连 / 自动向量化 / 增量索引」等不存在的项。
- [x] 卡片 1px、12px、无阴影；危险按钮红描边；自动保存，不画「保存全部更改」。
- [x] 保留窗口原生控制，不新增假三键。

#### WP8 移动端结构（`index.html` L362–480）

- [x] 底部 3 个一级 Tab：对话 / 洞察 / 设置；图标 20px + 11px，激活仅变色（Q9）。现状 2 Tab + 二级洞察页，需把洞察升为一级、设置复用 `settings` 入口。
- [x] 顶部与底部 `env(safe-area-inset-*)`。
- [x] M1 对话首页：单列卡片；启动即进入列表；历史入口由列表承担，抽屉只留扫码同步 / 导入历史与长按操作。
- [x] M2 直连：作为对话内状态实现（88% 气泡、贴键盘输入框、停止键），**不单开页面**（Q9）。
- [x] M3 阅读：全屏正文、毛玻璃返回、提问浅底 + 3px 左竖线、代码块横滑、底部 Composer、阅读/对话胶囊。
- [x] M4 洞察：搜索、平台胶囊（含真实筛选）、词云、热力图、扫码 FAB。
- [x] M5 设置：真正全屏的系统设置页（不是弹窗）；卡组 = 界面主题 / 模型提供商（真实 DeepSeek、Kimi、OpenAI 兼容）/ 本地数据存储 / 数据与安全 / 数据与记忆导出 / 会话回收站 / 记忆洞察与统计 / 账户与本地授权 + 页脚系统规格；禁止顶部横向 Tab。
- [x] D2 桌面阅读：三栏（侧栏 / 无气泡正文 / 常驻大纲）；大纲始终可见，编号连续；正文用户提问不再使用气泡。
- [x] M6 扫码：取景框、权限失败文案、下载进度（接 `mobile-sync.ts` / `lan-sync.ts`）；沿用现有入口，不新建流程。

### 收尾

#### WP9 图标

- [x] `icons.ts` 补齐所需 SVG：copy / trash / branch / sparkles / search / settings / plus / chevron / book / chat / stop / qr / folder / download / upload / check / alert。
- [x] 全仓 `rg "📖|💬|⚡|📌|⚠|✨|📷|⚙️|📋|🗑|📄|🧾|📝|☑|💾|📤|📥" src/web` 结果应为 0。
- [x] 全仓 `rg "material-symbols|Material Symbols" src/web` 结果应为 0。
- [x] 平台图标仅 9 个真实平台，移除 Ollama / LibreChat / Perplexity。

#### WP10 验收

- [x] `npm run typecheck`
- [x] `npm test`
- [x] `npm run build:web`
- [x] `npm run build:chrome`
- [x] `npm run build:firefox`
- [x] `npm run preview:web` 后实测 1440×900、1000×900、390×844 三档。
- [x] 每 WP 交付暗色 / 亮色双截图，覆盖 1440 / 1000 / 390；截图放在 `visual-audit/`（已 gitignore）。
- [x] 暗色 / 亮色 / 跟随系统 三态切换无残留旧色。
- [x] 点击路径：新建对话 → 发送 → 停止 → 分支 → 导出 → 搜索 → 设置 Tab → 主题 → 平台胶囊筛选 → 移动 3 Tab → 扫码。
- [x] 控制台无报错；IndexedDB 数据未被清空。
- [x] 对照 `stitch/screens/` 基准图与 `REQUIREMENTS.md` R1–R20 逐条勾选。

---

## 6. 设计屏 → 代码落点

| 屏 | 主要文件 | 关键函数 / 区块 |
|---|---|---|
| D1 统计（洞察） | `main.ts` | L1074–1139 Dashboard 模板 + `refreshDashboard()` |
| D2 阅读页 | `main.ts` + `chat-area.ts` + `markdown.ts` | L1145–1194 对话面板；消息渲染；大纲 L1195–1247 |
| D3 直连对话 | `chat-area.ts` + `composer.ts` | L79–224；Composer L99–132 |
| D4 检索结果 | `main.ts` + `search.ts` | `refreshSearchPanel()` L777–845 + 引用卡 |
| D5 设置 | `index.html` L140–227 + `main.ts` | `settings` Tab（Q6）+ 200px 分组菜单 + 手机同步卡 |
| M1–M6 | `index.html` L362–480 + `main.ts` `setMobileView()` L2599–2611 | 3 个一级 Tab / 全屏阅读 / 视图切换 |
| 图标 | `icons.ts` / `platform-icons.ts` | SVG 工厂 |

**基准截图**（已入库，替代空的 `DESIGN.md`）：

- `stitch/screens/d1-starry-dark.png`（暗色基准，对应 `.tmp/stitch-v3/d1_6`）
- `stitch/screens/d1-winter-light-a.png`（亮色基准 A，对应 `d1_2`）
- `stitch/screens/d1-winter-light-b.png`（亮色基准 B，对应 `d1_8`）

截图中的 `v1.0.x` 角标与「记忆地图」等旧词**一律不采用**，文案与命名以 `REQUIREMENTS.md` 为准。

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

1. 回写 `IMPLEMENTATION.md` + `REQUIREMENTS.md` R14 + 基准图入库 → `docs: lock stitch ui decisions`。
2. WP1 侧栏返工（含 Q3 四项）→ WP2 复核 → 双绿 + 截图。
3. WP3 消息区 → WP4 Composer。
4. WP5 Dashboard 全量（含 Q7 胶囊筛选、Q8 最近记忆）。
5. WP6 检索结果 → WP7 设置 Tab（D5 + 手机同步卡）。
6. WP8 移动端 M1–M6（3 个一级 Tab）。
7. WP9 图标清理 → WP10 全量验收 → 合 `master` + tag `v4.1.0-ui`。

每完成一个 WP 打一次勾，交暗色 / 亮色双截图（1440 / 1000 / 390）并保持 typecheck + test + build:web 三绿；未通过验收不进入下一个 WP。

---

## 9. 设计符合度修复（2026-11-14）

**基线裁决（Q1）**：双轨制。`DESIGN.md v1.0` 管视觉口径，本文件的 Q 决策可合法覆盖它；Stitch `code.html` 只作结构参考，不作为验收物（其内嵌 Material Symbols、假 `v1.0.4` 角标本身违反规范）。

**本轮只修可证明缺陷（Q2）**：

1. AI 气泡边框：删除 `.message / .message-body / .message-content` 上的 `border: 0 !important`，只保留 `box-shadow: none !important`，恢复 `.message.is-assistant .message-content` 的 1px 边框。
2. 对话页标题：移除模板里的 `!text-[30px] !font-light !leading-[1.12]`，回到 `.conversation-head h1` 的 20px / 600 / 1.4。
3. 文本字形图标：`☰`、`＋`、`导出 ▾` 全部替换为内联 SVG（菜单 / 加号 / chevron-down）；文字按钮统一挂 `.has-icon` 保证垂直居中。

**确定性检查（Q3）**：新增 `stylelint.config.mjs` + `scripts/css-lint.mjs`，规则为「Token 块外禁止十六进制色」「禁止 `!important`」「禁止 `linear-gradient`」。既有违规由 `stylelint-baseline.json` 冻结（59 / 224 / 3），`npm run lint:css` 只拦新增；修完一批用 `npm run lint:css:update` 收紧。CI 在 `typecheck` 之后执行。

**收尾（2026-11-14，第二轮）**：激活页移除紫色渐变 logo、渐变按钮、玻璃态遮罩与卡片、光晕阴影，改为 `--overlay` / `--panel` / `--accent` / `--shadow-overlay`；弹窗圆角 24 → 12px，图标按钮 5 → 8px，许可证输入框改 24px；亮色 `--green/--orange` 对齐 `#16A34A` / `#B45309`；滚动条与 `icon-button` 悬浮底色改中性 Token；移除 `var(--danger, #f85149)` 的硬编码兜底。基线随后归零（见 §11）。

---

## 10. 架构重构决策记录（v4.1.0）

1. **洞察视图抽离（候选 A）**：新增 `components/insights-data.ts`（纯派生：筛选 / 统计 / 数据源占比）与 `components/insights-view.ts`（关键词、ECharts option、桌面与手机图表生命周期）。动机是桌面洞察 Tab 与手机 M4 共用同一套口径，原先 `main.ts` 里两份 option builder 与关键词缓存重复；结果 `main.ts` 只保留挂载、筛选状态与最近记忆。
2. **消息删除语义纯函数化（候选 B）**：新增 `components/message-ops.ts`。单删保留问答对语义，批量删保留精确索引语义，两者统一处理 `updatedAt`、错误捕获与刷新触发；`main.ts` 只负责调用、落库、重渲染。
3. **消息写权收拢**：`composer.ts` 不再直接写消息 DOM，消息渲染统一走 `chat-area.ts`。实测全量渲染无闪烁，因此没有新增 `appendMessage` 增量接口。
4. **设计 Token 确定性检查**：`stylelint.config.mjs` + `scripts/css-lint.mjs` + `stylelint-baseline.json`，规则与基线策略见 §9；CI 在 `typecheck` 之后执行。
5. **验收基线双轨制**：`DESIGN.md v1.0` 管视觉口径，本文件 Q 决策可合法覆盖；Stitch `code.html` 仅作结构参考，不作为验收物。
6. **断点收敛**：只保留 1024（侧栏折叠）与 768（单列移动）两档；769 仅作为 768 的互补边界用于桌面专属规则；700 孤立档已并入 768。

---

## 11. CSS 债务清零（2026-11-14）

`stylelint-baseline.json` 置为 `{}`，三条规则进入零容忍，CI 不再有冻结额度。

- **`!important`：224 → 0**。其中 3 处做了特异性补偿而不是加回强制：`#app .sidebar.sidebar`（压过后置移动抽屉位移）、`.composer-toolbar .template-button.template-button`（压过后置 `display:inline-flex`）、末尾兜底新增 `#app [hidden]`。其余规则本身已具高特异性（`#app[...]`、`html[data-theme]`），直接删除即可。
- **Token 块外 hex：53 → 0**。按语义映射到 `--warning` / `--text-muted` / `--panel-soft` / `--border` / `--accent` / `--danger` / `--green` 等；深浅色阶用 `color-mix()` 派生；二维码底色新增 `--qr-bg` 并放入两个 Token 块。
- **`linear-gradient`：1 → 0**。`.workspace-actions` 的渐隐遮罩改为纯色 `var(--bg)`。
- **配套修复**：删除 `conversation-head` 模板上的 `!bg-transparent !border-0 !shadow-none` 工具类，让 768 断点下的阅读模式头部背景重新生效；`.button.primary:hover` 改回 `--accent-strong`。

**验证**：strict stylelint 0 warning、typecheck、149 用例、build:web 全绿；预览环境桌面 1440 与 390 宽度冒烟通过（侧栏 260px、三 Tab、移动底部 Tab 栏、无横向溢出）。

---

## 12. v4.2.0 落地口径（2026-11-18）

> 本节只写「新东西落在哪、按什么顺序落」，不改 §5 的旧 WP 编号；v4.1 的 WP0–WP10 已收口。

### 12.1 模型与旧名迁移

- `types.ts`：`DEFAULT_DEEPSEEK_MODEL = "deepseek-flash"`，`DEFAULT_API_CONFIG` 与 `PROVIDER_PRESETS.deepseek` 全部引用它；新增 `LEGACY_DEEPSEEK_MODELS`（`deepseek-chat` / `deepseek-reasoner` → `deepseek-flash`）。
- `main.ts:normalizeProvider`：仅当 `preset === "deepseek"` 时迁移模型名；`custom` 部署的模型名原样保留。
- `api.ts` 的兜底模型名同步为 `deepseek-flash`；`index.html` 两个模型占位符、`demo.ts` 预置数据同步。
- 不迁移：`src/core/deepseek-db.ts` 里的 `deepseek-chat` 是**导入用的 IndexedDB 库名**，与 API 模型无关，禁止改。

### 12.2 能力落点（新增文件）

| 文件 | 职责 |
|---|---|
| `src/web/v4/tools.ts` | `search()` / `fetchUrl()` / `ocr()` / `tts()` / `asr()` 五个端点的请求与错误归一（`/v1/tools/*`） |
| `src/web/v4/audio.ts` | WAV 编码（16 kHz / 16-bit / mono）、TTS Blob 缓存与**朗读分段顺序合成**、录音采集与上限控制 |
| `src/web/v4/capabilities.ts` | 提供商能力判定（`isDeepSeekProvider`）、开关读取与默认值 |
| `components/source-cards.ts` | 来源卡渲染（消费 `server_tool_calls` + `annotations` 合并集合）；正文不挂联网角标 |
| `components/tool-trace.ts` | 深度搜索时间线（消费 `server_tool_event`，按 step 聚合） |

- `api.ts:streamCompletion` 扩展 `tools / thinking / imageParts`，SSE 分支新增 `server_tool_event`（增量）、`annotations` + `server_tool_calls`（收尾）、`usage.server_tool_use`；旧调用签名保持默认关闭，Kimi / 自定义提供商行为不变。
- 真实载荷形状见 `.scratch/deepseek-suite-and-personalization/probe/findings.md`（本机实测，2026-11-18）。

### 12.3 视觉落点

- 新视觉 `index`（INDEX 索引馆）的 token 命名空间为 `--paper-* / --ink-* / --rule-* / --accent-*`，与旧 `--bg / --panel / --text` 并存；切换靠 `html[data-visual="index|legacy"]`。
- 个性化维度写 `html[data-accent] / [data-paper] / [data-density] / [data-corners] / [data-motion] / [data-wallpaper="off|soft|native"]`，由 `AppSettings.appearance` 驱动。
- 壁纸只属于 `index`：`legacy` 仅作旧配置兼容层，不渲染壁纸层，也不提供入口；不新增第二套壁纸样式。
- 新规则一律追加在 `styles.css` 末尾、强制层之后；选择器优先级按 `.agents/skills/chat-ui-kit/SKILL.md` 的公式书写。
- 三条 lint 不动：无 hex（颜色只进 token 块）、无 `!important`、无 `linear-gradient`；纸纹用 `radial-gradient` 点阵且颜色取 `var()`。
- 双端同时验收：1440×900 / 1024 / 768 / 390×844，暗亮各一遍。

### 12.4 数据字段

- `AppSettings` 增加 `appearance` 与 `capabilities`（均带默认值，`normalizeSettings` 补齐；必须保留 `appearance.wallpaper`，不能只白名单三字段）。
- `UniversalMessage` 增加可选 `sources / toolTrace / ocr / audio`；`UniversalAttachment` 增加可选 `mime / kind / pages`。
- `UsageStats` 增加可选 `toolCalls`（search / fetch / ocr / asr / tts），只记次数。
- 附件仍走 `db.ts:putAttachment`，不改 `database.json` 既有字段语义，不新增 Rust command。

### 12.5 壁纸存储与边界（静态图片，v4.3 已扩展）

> 本条是 v4.2 的显式例外：优先于 §1「不碰 db.ts / 存储 schema」的 v4.1 旧约束；不改既有库，只新增独立库。v4.3 已把单图扩为图库 + 队列，以下为当前口径。

- 图片存独立 IndexedDB `ai-memory-wallpaper` v2：`wallpapers`（完整图）+ `thumbs`（320px 长边缩略图），keyPath `id`；自定义图库最多 24 张，旧 v1 单条记录可读。
- `AppSettings.appearance.wallpaper` 存 `mode / source / builtinId / imageId / queue / queueEnabled / queueIndex / queueDurationMin / veilLight / veilDark / blur / brightness / scale / headerQuickToggle`，**不存 blob / base64 / objectURL**；`mode` 取 `off|soft|native`，`source` 取 `builtin|upload`。
- 10 张内置照片随包提供；队列只服务自定义图，最多 24 项，默认 2 分钟一张、1–10 可调、循环、拖拽排序、点选跳播、单项移除、清空。
- `src/web/v4/db.ts` 与 `database.json` 一行不改；壁纸不进入附件表、不进入备份 zip、不进入手机同步。
- 新增文件：`wallpaper-store.ts`、`wallpaper.ts`、`wallpaper-image.ts`、`wallpaper-queue.ts`、`builtin-wallpapers.ts`；控件 HTML 共用，表面规则按 `data-shell` 分叉。
- 失败口径套用 E12：库不可用/配额满 → 回落内置壁纸 + 持久错误提示；坏图、超限、解码失败分别给独立文案。
- 验收：桌面重启后设置仍在；删图/清空同时回收 full 与 thumb；`ai-memory-v4` 既有数据不变；`legacy` 仅旧配置夹具可读、不塌。

### 12.6 执行顺序

Phase 0 探针/迁移/文档 → Phase 1 视觉（概念板 → token → 组件 → 双端 → 外观设置）→ Phase 2 联网 → Phase 3 图片/OCR → Phase 4 语音 → Phase 5 终验。**当前执行顺序以批准的《DeepSeek 能力主线执行方案 v2》为准：M0 文档/票面校准 → S1–S6。**
每批结束跑：`npm run lint:css`、`npm run typecheck`、`npm test`、`npm run build:web`、`npm run build:tauri-web`；S6 另跑 `build:chrome` 与 `build:firefox`。



