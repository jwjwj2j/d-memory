# UI 与视觉调研（修订版）：从「个人辨识度」转向「整体人性化」

> **修订说明（2026-11-18）**：第一版把「个人风格」理解为品牌辨识度 / 换肤个性化，推荐 Archive + editorial，**被用户明确否决**：「你的不行呀。我要的是人性化的 ui 设计（不是换一个就显示个性化了，是整体的显示）」。本版以**人性化（human-centered）的整体呈现**为唯一评估口径：不是加一个个性化开关，而是全产品所有界面默认就对人友好。第一版的推荐结论作废；现状盘点与对比度数据仍然有效。
>
> 调研日期：2026-11-18 ｜ 基线：master `4f6f64a`（2026-11-17）
> 范围：`stitch/design-systems/*`、`design/chat-ui/*`、`src/web/v4/styles.css`、`.scratch/deepseek-suite-and-personalization/concepts/*`、`REQUIREMENTS.md`、`IMPLEMENTATION.md`；新增概念稿 `.scratch/humanized-ui/concepts/人性化整体概念.html`。
> 方法：先读代码与设计文档确认现状；关键色对按 WCAG 相对亮度公式实算；Chrome 1440×900 实跑目验（preview.html 四风格 + 新概念稿各态）；外部结论只追一手来源（W3C / MDN / Primer / Butterick / ISO / Apple HIG）。
> 原则：凡无法用一手来源坐实的，标「观察」或「需实测」。本文只做调研与概念验证，**未改任何应用代码**。

---

## 1. 视觉事实源与现状（带证据）

### 1.1 口径链条

| 层 | 文件 | 内容 |
| --- | --- | --- |
| 入口 | `DESIGN.md:3-9` | 视觉口径统一以 `stitch/design-systems/*` + `stitch/screens/` 为准 |
| 业务 | `REQUIREMENTS.md:4` | 业务规则本文档优先；v4.2.0 已锁定（2026-11-18） |
| 执行 | `IMPLEMENTATION.md:62-65` | 业务：REQUIREMENTS > IMPLEMENTATION > 历史文档；视觉：stitch > README 旧写法 |

### 1.2 当前落地的是「星辰 / 冬季」双主题，不是 Archive

- 暗色 token：`src/web/v4/styles.css:1-98`（`:root`，`color-scheme: dark`，注释「星辰主题：冷调深色底座」）。
- 亮色 token：`styles.css:1628-1693`（`[data-theme="light"]`，注释「冬季主题：雪白底 + 中性灰阶」）。
- 在 `src/` 全量检索 `data-chat-style|data-accent|archive|纸纹`：**0 命中**。即四套风格包未挂载、Archive 未实现、个性化开关不存在。
- 桌面阅读态现位于 `styles.css:4930-4994`：头像隐藏（4934）、用户提问 = 浅灰引言块 + 右侧 3px 主色线（4955-4972）、AI 回答 = 面板底 1px 边卡片 + 页眉（4974-4991）、消息间距 28px（4993）。
- 移动端 ≤768px 终段在 `styles.css:5290+`，注释「豆包式版式：顶栏三块 / AI 正文去卡片 / 输入框左胶囊右圆钮」；用户气泡浅底 18px 圆角（5240-5253）。live 版两端都已在向「去卡片、文档化」演进。
- `design/chat-ui/chat-ui-anatomy.md` 行号已漂移（其自述按选择器检索）；本文行号为本次实读值。

### 1.3 设计语言与硬约束

- 星辰 / 冬季共同语言（`starry.md:131-176`、`winter.md:131-176`）：纯色平面、无渐变无玻璃；层级只靠 1px 边框 + 底色深浅 + 字重；阴影仅浮层；单一主色 `#4D6BFE`；system-ui 字体栈；Lucide 线性内联 SVG；**禁紫色、禁 Emoji、禁渐变按钮、禁重阴影、禁 `rounded-2xl` 通吃**。星辰自述「视觉参照 Linear / GitHub 暗色 / Notion：冷峻、克制、高信息密度」（starry.md:132）。
- lint 三条硬规则（`design/chat-ui/README.md:53`、`chat-ui-anatomy.md` §4、`stylelint.config.mjs`）：token 块外禁 hex、禁 `!important`、禁 `linear-gradient`。
- 单文件产物约束：不引外部图标包 / 图标字体 / 新 UI 框架（`REQUIREMENTS.md:146`、`design/chat-ui/README.md:58`）。
- v4.2.0 个性化口径（R28 / C12 / C13 / Q13）：默认 `index`（INDEX 索引馆）视觉，`legacy` 仅作旧配置兼容层、不提供 UI 回退入口；个性化维度 = 主题 / 强调色 / 纸纹 / 密度 / 圆角 / 动效 / 壁纸，即时生效两端同步，尊重 `prefers-reduced-motion`；纸纹用 `radial-gradient` 点阵且颜色取 `var()`；四套旧变体仅作参考素材，`index` 不复用其选择器。
- **R10 冲突**：需求要求主题三态默认 `system`，现状写死 `dark` 且不监听系统换肤（anatomy §8）。人性化口径下这是必须修的点，不是可选项。

---

## 2. 风格全景（项目里实际存在的全部「风格」）

| # | 名字 | 状态 | 一句话定位 | 证据 |
| --- | --- | --- | --- | --- |
| 1 | **starry 星辰**（暗） | 已落地，默认 | 冷峻工程终端，类 GitHub 暗色 / Linear | `starry.md`；`styles.css:1-98` |
| 2 | **winter 冬季**（亮） | 已落地 | 冷白工作台，1px 钢灰边 + 单蓝 | `winter.md`；`styles.css:1628-1693` |
| 3 | 基线桌面阅读态 | 已落地 | 无头像、AI 卡片、用户主色线引言块 | `styles.css:4930-4994` |
| 4 | **editorial 信纸式** | 素材，未挂载 | AI 去容器像文档，720px 居中、15px/1.9 | `variants/chat-styles.css:26-68` |
| 5 | **quiet 低对比** | 素材，未挂载 | AI 极浅底、用户改描边，蓝色只留给操作 | `variants/chat-styles.css:70-107` |
| 6 | **trace 细线分层** | 素材，未挂载 | 两侧全描边零填充，边框承担全部层级 | `variants/chat-styles.css:109-147` |
| 7 | **compact 紧凑** | 素材，未挂载 | 间距 22→18、行高 1.7、字号 14，一屏更多轮 | `variants/chat-styles.css:149-184` |
| 8 | composer `tight` 密度 | 素材，正交开关 | 输入壳 24→12px 圆角、字号 14 | `variants/chat-styles.css:186-196` |
| 9 | **archive / index 索引馆** | v4.2.0 锁定方向，概念稿 | 暖纸底 + 编号 / 细线 / 打孔 + 纸纹；「私人对话索引馆」 | `.scratch/deepseek-suite-and-personalization/concepts/*`；R28/Q13 |

Archive 概念稿细节（`concepts/desktop-1440-index.html:8-28`、`components-index.html`、三张 shots）：亮色纸底 `#e7e5df / #f2f0e9 / #fbfaf6`、墨 `#191b1b`；暗色 `#0f1213 / #15191a`、墨 `#e7e5de`；四强调色铜绿 `#1e6b5a`（默认）/ 铁锈 `#9c4a2f` / 靛蓝 `#33518c` / 赭石 `#8a6a1f`；记忆点 = 目录式编号条目、记录编号 `DS-2611-0417`、打孔索引条、账本式消息行、用户消息左竖线批注；组件墙哲学「编号、细线、打孔」；纸纹 3px 点阵 ≤12% 只铺大底；display 窄体重字重、元信息全等宽小字号宽字距；正文 15px/1.85、`max-width:68ch`。

---

## 3. 对比度实测（WCAG 相对亮度公式，本次计算）

判定阈值（W3C WCAG 2.2 SC 1.4.3）：正文 ≥ **4.5:1**；大字号（≥24px，或 ≥18.5px 粗体）≥ **3:1**；计算值不取整。

### 3.1 现成主题与 Archive 概念稿（30 组）

| 主题 | 色对 | 比值 | AA 正文判定 |
| --- | --- | --- | --- |
| starry | 正文 E6EDF3 / 底 0B0F19 | 16.21 | ✅ |
| starry | 正文 E6EDF3 / 面板 161B22 | 14.64 | ✅ |
| starry | 次文字 8B949E / 面板 | 5.62 | ✅ |
| starry | 弱文字 6E7681 / 面板 | 3.77 | ❌（仓库已另设 `--text-meta` 兜底） |
| starry | meta 9AA4AE / 面板 | 6.83 | ✅ |
| starry | 链接 3F5BE8 / 底 | 3.53 | ❌（`a{color:var(--accent-strong)}`，styles.css:155） |
| 双主题 | 气泡字 EEF2FF / 蓝底 4D6BFE | 3.87 | ❌ 15px/600 不算大字号 |
| winter | 正文 111827 / 底 F7F8FA | 16.69 | ✅ |
| winter | 次文字 4B5563 / 白 | 7.56 | ✅ |
| winter | 弱文字 6B7280 / 白 | 4.83 | ✅ |
| winter | 链接 3F5BE8 / 白 | 5.42 | ✅ |
| archive 亮 | 墨 191b1b / 纸底 e7e5df | 13.73 | ✅ |
| archive 亮 | 墨 191b1b / 面板 f2f0e9 | 15.17 | ✅ |
| archive 亮 | 次墨 444a48 / 纸底 | 7.19 | ✅ |
| archive 亮 | 弱字 6c7270 / 纸底 | 3.90 | ❌ |
| archive 亮 | 弱字 6c7270 / 面板 | 4.30 | ❌ |
| archive 亮 | 弱字 6c7270 / 亮面板 fbfaf6 | 4.70 | ✅（贴线） |
| archive 亮 | 铜绿 1e6b5a / 亮面板 | 6.08 | ✅ |
| archive 亮 | 铁锈 9c4a2f / 亮面板 | 5.85 | ✅ |
| archive 亮 | 靛蓝 33518c / 亮面板 | 7.46 | ✅ |
| archive 亮 | 赭石 8a6a1f / 亮面板 | 4.83 | ✅（贴线） |
| archive 亮 | 发送键字 fbfaf6 / 铜绿底 | 6.08 | ✅ |
| archive 亮 | 发送键字 fbfaf6 / 赭石底 | 4.83 | ✅（贴线） |
| archive 暗 | 墨 e7e5de / 底 0f1213 | 14.93 | ✅ |
| archive 暗 | 次墨 bec3bf / 面板 15191a | 9.91 | ✅ |
| archive 暗 | 弱字 8b928e / 面板 | 5.57 | ✅ |
| archive 暗 | 铜绿 74c2ab / 底 | 9.00 | ✅ |
| archive 暗 | 铁锈 d98b6c / 底 | 7.04 | ✅ |
| archive 暗 | 靛蓝 8fa8dd / 底 | 7.90 | ✅ |
| archive 暗 | 赭石 d2b36a / 底 | 9.31 | ✅ |

### 3.2 人性化概念稿 token（15 组，本次新增实算）

| 模式 | 色对 | 比值 | AA 正文判定 |
| --- | --- | --- | --- |
| 亮 | 墨 22271F / 底 F2F3F0 | 13.68 | ✅ |
| 亮 | 墨 22271F / 面板 FBFBF9 | 14.71 | ✅ |
| 亮 | 次墨 4A5244 / 面板 | 7.85 | ✅ |
| 亮 | 弱字 5F685A / 底 | 5.22 | ✅ |
| 亮 | 弱字 5F685A / 面板 | 5.61 | ✅ |
| 亮 | 强调字 2C5C44 / 面板 | 7.45 | ✅ |
| 亮 | 强调字 2C5C44 / 强调软底 E2EEE6 | 6.47 | ✅ |
| 亮 | 发送键字 FBFBF9 / 松绿 3E7B5C | 4.83 | ✅ |
| 亮 | 用户泡字 22271F / 强调软底 E2EEE6 | 12.78 | ✅ |
| 暗 | 墨 EDEFE8 / 底 1C201B | 14.24 | ✅ |
| 暗 | 墨 EDEFE8 / 面板 242922 | 12.80 | ✅ |
| 暗 | 弱字 9AA394 / 面板 | 5.68 | ✅ |
| 暗 | 强调字 A9D8BC / 面板 | 9.35 | ✅ |
| 暗 | 用户泡字 EDEFE8 / 强调软底 2E3B31 | 10.14 | ✅ |
| 暗 | 发送键字 242922 / 松绿 8FC7A8 | 7.70 | ✅ |

### 3.3 生产 INDEX token（C 路线，2026-11-18 实算）

| 模式 | 色对 | 比值 | AA 正文判定 |
| --- | --- | --- | --- |
| 亮 | 正文 `#191b1b` / 纸底 `#e7e5df` | 13.73 | ✅ |
| 亮 | 弱文字 `#565c59` / 面板 `#f2f0e9` | 6.00 | ✅ |
| 亮 | 铜绿 `#1e6b5a` / 面板 | 5.57 | ✅ |
| 亮 | 主按钮字 `#fbfaf6` / 铜绿底 | 6.08 | ✅ |
| 亮 | 铁锈 `#9c4a2f` / 面板 | 5.36 | ✅ |
| 亮 | 靛蓝 `#33518c` / 面板 | 6.83 | ✅ |
| 亮 | 赭石 `#7d5f18` / 面板 | 5.23 | ✅ |
| 暗 | 正文 `#e7e5de` / 底 `#0f1213` | 14.93 | ✅ |
| 暗 | 弱文字 `#9aa19d` / 面板 `#15191a` | 6.71 | ✅ |
| 暗 | 铜绿 `#74c2ab` / 面板 | 8.47 | ✅ |
| 暗 | 主按钮字 `#0f1213` / 铜绿底 | 9.00 | ✅ |
| 暗 | 铁锈 `#d98b6c` / 面板 | 6.63 | ✅ |
| 暗 | 靛蓝 `#8fa8dd` / 面板 | 7.43 | ✅ |
| 暗 | 赭石 `#d2b36a` / 面板 | 8.77 | ✅ |

> 生产亮色赭石由概念稿 `#8a6a1f` 下调为 `#7d5f18`：原值对 `--panel` 仅 4.42:1，不满足小字号强调字 4.5 门槛；新值对面板 5.23、对纸底 4.73。

**关键发现**

1. **winter 是唯一全数达标的现成主题**（当年把 `#9CA3AF` 2.5:1 降档成 `#6B7280` 才过，`styles.css:1642-1647` 注释）。
2. **starry 三处软肋**：弱文字 3.77、正文链接 3.53、蓝底白字气泡 3.87。
3. **archive 亮色弱字 `#6c7270` 在纸底/面板上 3.9–4.3:1 不达标**，而它恰恰用于 10px 等宽元信息——最该达标的地方。
4. **人性化概念稿 15 组全达标**，最低 4.83（发送键），弱字最低 5.22——把「弱文字也必须达标」当作硬门槛，而不是事后补丁。

---

## 4. 人性化的判定准则（一手来源 → 可检查条款）

| 一手来源 | 它说了什么 | 翻译成本产品的可检查条款 |
| --- | --- | --- |
| ISO 9241-210:2019（2025 复审仍现行）https://www.iso.org/standard/77520.html | 交互系统的以人为本设计：理解用户/任务/环境、用户参与、以人为中心的评估、迭代、多学科视角 | **H0 整体性**：人性化是全过程全界面的属性，不是某个开关或某套皮肤；评估要覆盖对话/洞察/设置/空态/移动端全部状态 |
| Apple HIG · Design principles https://developer.apple.com/design/human-interface-guidelines/design-principles | Purpose（有意图、聚焦最重要的事）；Agency（用户掌控、可预期、可撤销）；Responsibility（安全与隐私、透明、不伤害）；Familiarity（沿用已知模式、全设计一致） | **H1 说人话**（Purpose 的表达层）：界面用日常语言，不用机构/工程黑话；**H3 用户掌控**（Agency）：默认跟随系统、删除可撤销、每个开关解释为什么；**H4 安全透明**（Responsibility）：本机存储/备份/隐私在界面里明说；**H5 一致熟悉**（Familiarity）：桌面与手机同一套语言与控件模式 |
| W3C WCAG 2.2 SC 1.4.3 https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html | 正文 4.5:1、大字号 3:1，不取整 | **H2 看得不累**：弱文字也 ≥4.5:1；正文 ≥16px、行高 ≥1.7 |
| Butterick · Line length https://practicaltypography.com/line-length.html | 平均行长 45–90 字符（2–3 个字母表） | **H2**：中文正文 ≤ 约 40 全角字/行（概念稿 780px 容器 / 16px ≈ 44 全角字含标点，正文实际 ≤40） |
| MDN · prefers-reduced-motion https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion | 该设置服务前庭障碍用户，跨浏览器可用 | **H6 温和反馈**：状态变化有可见回应；动效尊重系统减弱动态设置 |

> 说明：H1–H6 是本文把上述一手原则**翻译**成的产品检查条款（模型解释），不是标准原文。Apple HIG 该页其余原则（offset 4459 之后）未读，本文只引用已读的四条。

---

## 5. 用人性化口径重评现成风格

| 风格 | H1 说人话 | H2 看得不累 | H3/H4 掌控与透明 | H5 整体一致 | 人性化结论 |
| --- | --- | --- | --- | --- | --- |
| starry | 弱：自述「冷峻、克制、高信息密度」，工程终端语言 | 正文优；链接 3.53 / 气泡 3.87 不达标 | 现状无解释文案、主题写死 dark | 好 | 合格的夜间工具底，**不是人性化方向** |
| winter | 中：中性冷白工作台，无温度也无黑话 | **全达标** | 同上缺失 | 好 | 可读性最稳的底座；人性化要靠文案与反馈层补，**换色补不出来** |
| editorial | 中高：信纸/文档气质，接近「读一份信」 | 优（720px、1.9、去容器噪音） | 不覆盖 | **只覆盖聊天区** | 现成素材里最接近人性化阅读的一档，但**不满足「整体」** |
| quiet | 中 | 亮色 AI 边界过弱（目验），消息边界靠猜 | 不覆盖 | 亮暗不一致 | 违反 H2/H5，不人性化 |
| trace | 弱：工程审阅语言 | 弱对比屏偏平，层级全押 1px 线 | 不覆盖 | 中 | 小众可选，不作默认 |
| compact | 中 | 14px/1.7 长文拥挤 | 应作为用户可选密度（H3） | 中 | **降级为密度选项**，不作独立风格 |
| archive / index | **弱：编号 / 打孔 / 账本 / 等宽元信息是机构档案语言**——把私人对话编成 `DS-2611-0417` 卷宗，是「被归档」而非「被陪伴」 | 暗色优；亮色弱字 3.9–4.3 不达标，且用于 10px 等宽元信息 | 开关已画但无解释文案 | 概念稿内一致 | **品牌辨识度最高，但整体人性化不成立**——第一版推荐被否决的根因 |

目验记录（Chrome 1440×900，`design/chat-ui/preview.html` 暗/亮两态）：editorial 长回答最像读文档、色块噪音最低；quiet 亮色 AI 容器与白底区分度过低；trace 整屏偏平；compact 同屏轮次多但长回答拥挤；基线信息完整度最高。

**结论：项目里现成的九种风格，没有一种是「整体人性化」的完整答案。** 它们要么只覆盖聊天区（editorial/quiet/trace/compact），要么是工具语言（starry/winter），要么是机构语言（archive）。人性化必须作为一层**贯穿全产品的语言与行为**来做，而不是再挑一套皮肤。

---

## 6. 概念稿：整体人性化方向（已实跑验证）

**方向一句话**：柔和日光灰绿底 + 单一松绿强调 + 系统 humanist 无衬线 + 正文 16px/1.85 + 全产品人话文案 + 每个开关解释为什么 + 温和可撤销反馈 + 本机隐私明说。「大胆花在一处」= **产品处处像人一样说话**（时段问候、说人话的洞察、带撤销的反馈），其余全部安静克制。

**产物**：`.scratch/humanized-ui/concepts/人性化整体概念.html`（单文件、内联 CSS/JS、无外部依赖、无 emoji、内联 SVG 图标与 favicon、focus-visible、prefers-reduced-motion、viewport 合规）。

**覆盖的整体状态**（对应 H0）：

- 桌面对话：书架式人话侧栏（「你置顶的 / 最近」）、顶栏三 tab + 「只在本机」chip + 自动保存行、用户松绿软泡、AI 卡（「DeepSeek 的回答 · 用了 4 秒」+「想了想 · 3 步」可展开 + 来源卡「读原文」+ 文字操作行）、sticky 输入区（能力 chips + 「只存在这台电脑上」）。
- 桌面洞察：时段问候标题（「下午好。过去 30 天，你留下了 1,284 段对话。」）、人话统计（「约等于 7 本书」「连续 42 天没断」）、每格一天的热力图（「点一格，回到那天的对话」）、单色词云（「字越大，问得越多」）、常翻记忆列表。
- 桌面设置：三组（外观与阅读舒适度 / 数据与安全 / 模型与能力），**每行一句解释为什么**；主题三态默认跟随系统；字号/密度即时生效；隐私 reassurance 面板明说本机存储与手动备份。
- 空态：不是一句「暂无数据」，而是引导（导入 / 看示例）+ 说明数据只在本机。
- 手机 390×844：同一套语言的三屏（对话列表 / 阅读 / 设置）+ 底部三 tab + safe-area；列表页带「扫码同步只在局域网里发生」reassurance。
- 反馈：toast 带「撤销」（删除 → 「已移到回收站 · 3 天内可找回」）。

**token**（hex 全部位于 `:root` / `[data-theme="dark"]` token 块内）：

- 亮：bg `#F2F3F0`、panel `#FBFBF9`、panel-2 `#FFFFFF`、ink `#22271F`、ink-2 `#4A5244`、muted `#5F685A`、line `#DFE2D9`、accent `#3E7B5C`、accent-ink `#2C5C44`、accent-soft `#E2EEE6`、danger `#B3402F`。
- 暗：bg `#1C201B`、panel `#242922`、panel-2 `#2C322A`、ink `#EDEFE8`、ink-2 `#C4CABD`、muted `#9AA394`、line `#363C33`、accent `#8FC7A8`、accent-ink `#A9D8BC`、accent-soft `#2E3B31`、danger `#E08A76`。
- 变化圆角：卡 18 / 泡 18 / 钮 12 / 输入 16（不做统一圆角通吃）；正文 16px/1.85、元信息 13px（不用 10px 等宽）。

**实跑验证记录（Chrome 1440×900，本次）**：

- 暗色对话、亮色对话、亮色洞察、亮色设置、手机阅读态均截图目验成立；空态切换（live `display:none` / empty `block`）与 toast（含撤销按钮）经脚本断言通过。
- 问候按小时写入（14 时 → 「下午好」），热力图 182 格生成正常。
- console 仅一条表单字段缺 id/name 的 a11y 提示，已为三个输入补 id/name 修复；无 JS 报错。
- 发现并修复：sticky 输入区遮末条来源卡 → `.thread{padding-bottom:150px}`；手机框高于视口 → `height:min(844px, calc(100vh - 96px))`。
- 对比度 15 组全 AA（见 §3.2）。

**与仓库硬约束的兼容**：lint 三条满足（hex 仅在 token 块、无 `!important`、无 `linear-gradient`）；单文件无外部字体/图标包；禁紫/禁 emoji/禁渐变按钮/禁重阴影满足；R10 默认 `system` 由 `applyTheme("system")` + `matchMedia` 监听落实；R28 维度映射为主题/字号/密度/动效（强调色单一松绿＝克制，纸纹默认不启用）；C13 不复用四套旧变体选择器。

**落地路径建议**：方向获认可后按 implement-spec 拆 ticket——先 token + 文案层（全产品人话文案、开关解释、隐私 reassurance），再视图层（洞察/设置/空态/移动端），最后挂 lint 与两端同验。**本轮未改 `src/` 任何代码。**

---

## 7. 来源清单

**仓库内（本次实读）**

- `DESIGN.md:3-9`；`REQUIREMENTS.md` R10/R28、C12/C13、Q13、§6 不做清单；`IMPLEMENTATION.md:62-74`
- `stitch/design-systems/starry.md`、`winter.md`；`stitch/screens/d1-starry-dark.png`、`d1-winter-light-a.png`（目验）
- `src/web/v4/styles.css:1-98, 155, 1628-1693, 4930-4994, 5240-5319`
- `design/chat-ui/README.md`、`chat-ui-anatomy.md`、`variants/chat-styles.css`、`preview.html`（Chrome 目验）
- `.scratch/deepseek-suite-and-personalization/concepts/desktop-1440-index.html:8-28`、`mobile-390-index.html:289-290`、`components-index.html:221,405` + 三张 shots（目验）
- `.scratch/humanized-ui/concepts/人性化整体概念.html`（本次新建并实跑）

**外部一手来源**

- W3C WCAG 2.2 · Understanding SC 1.4.3：https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
- Butterick's Practical Typography · Line length：https://practicaltypography.com/line-length.html
- MDN · `prefers-reduced-motion`：https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion
- Primer · UI color system：https://primer.style/foundations/color/overview （starry「参照 GitHub 暗色」出自其自身文档 starry.md:132；灰阶对应为观察，未逐值核对官方色表）
- ISO 9241-210:2019 · Ergonomics of human-system interaction — Human-centred design for interactive systems：https://www.iso.org/standard/77520.html （2025 复审确认仍现行）
- Apple · Human Interface Guidelines · Design principles：https://developer.apple.com/design/human-interface-guidelines/design-principles （已读 Purpose / Agency / Responsibility / Familiarity 四原则）

**复现方法**

- 风格目验：双击 `design/chat-ui/preview.html`，顶栏切暗/亮与四套风格。
- 概念稿：双击 `.scratch/humanized-ui/concepts/人性化整体概念.html`，顶部评审条切亮/暗、三视图、空态、手机预览、演示反馈。
- 对比度：WCAG 相对亮度公式 `L = 0.2126R + 0.7152G + 0.0722B`（sRGB 线性化），比值 `(L1+0.05)/(L2+0.05)`；本文数值为公式计算，非屏幕实测。

## 8. 边界与未做

- 未改任何应用代码；概念稿未接真实数据（所有操作以 toast 明示「概念稿未接真实数据」），推荐不等于已实现。
- 第一版「Archive + editorial = 个人风格答案」的推荐**已作废**，仅保留其事实盘点与对比度数据。
- archive 亮色弱字修正值（~`#565c59`）为方向性建议，落地前需实算 ≥4.5:1。
- Apple HIG principles 页 offset 4459 之后的原则未读；本文只引用已读四条。
- 移动端「豆包式版式」与四套风格包的叠加效果未逐一目验（风格包用户气泡规则只作用于 ≥769px，见 `variants/chat-styles.css:21-22`）。