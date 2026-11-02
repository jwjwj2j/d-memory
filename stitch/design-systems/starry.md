---
name: Starry Memory Hub
colors:
  surface: '#0B0F19'
  surface-dim: '#0B0F19'
  surface-bright: '#1C212B'
  surface-container-lowest: '#0B0F19'
  surface-container-low: '#10151F'
  surface-container: '#161B22'
  surface-container-high: '#1C212B'
  surface-container-highest: '#222833'
  on-surface: '#E6EDF3'
  on-surface-variant: '#8B949E'
  inverse-surface: '#E6EDF3'
  inverse-on-surface: '#0B0F19'
  outline: '#30363D'
  outline-variant: '#3D444D'
  surface-tint: '#4D6BFE'
  primary: '#4D6BFE'
  on-primary: '#EEF2FF'
  primary-container: '#1A2440'
  on-primary-container: '#C9D4FF'
  inverse-primary: '#4D6BFE'
  secondary: '#8B949E'
  on-secondary: '#0B0F19'
  secondary-container: '#21262D'
  on-secondary-container: '#C9D1D9'
  tertiary: '#8B949E'
  on-tertiary: '#0B0F19'
  tertiary-container: '#21262D'
  on-tertiary-container: '#C9D1D9'
  error: '#F85149'
  on-error: '#0B0F19'
  error-container: '#3B1512'
  on-error-container: '#FFB4AB'
  primary-fixed: '#1A2440'
  primary-fixed-dim: '#3F5BE8'
  on-primary-fixed: '#DCE4FF'
  on-primary-fixed-variant: '#A9B8FF'
  secondary-fixed: '#21262D'
  secondary-fixed-dim: '#30363D'
  on-secondary-fixed: '#E6EDF3'
  on-secondary-fixed-variant: '#8B949E'
  tertiary-fixed: '#21262D'
  tertiary-fixed-dim: '#30363D'
  on-tertiary-fixed: '#E6EDF3'
  on-tertiary-fixed-variant: '#8B949E'
  background: '#0B0F19'
  on-background: '#E6EDF3'
  surface-variant: '#1C212B'
typography:
  headline-xl:
    fontFamily: system-ui
    fontSize: 20px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.01em
  headline-lg:
    fontFamily: system-ui
    fontSize: 20px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.01em
  headline-md:
    fontFamily: system-ui
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 27px
    letterSpacing: 0em
  headline-sm:
    fontFamily: system-ui
    fontSize: 15px
    fontWeight: '600'
    lineHeight: 22px
    letterSpacing: 0em
  body-lg:
    fontFamily: system-ui
    fontSize: 15px
    fontWeight: '400'
    lineHeight: 26px
    letterSpacing: 0em
  body-md:
    fontFamily: system-ui
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 24px
    letterSpacing: 0em
  body-sm:
    fontFamily: system-ui
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 21px
    letterSpacing: 0em
  label-md:
    fontFamily: system-ui
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 18px
    letterSpacing: 0em
  label-sm:
    fontFamily: system-ui
    fontSize: 11px
    fontWeight: '500'
    lineHeight: 15px
    letterSpacing: 0em
  code-sm:
    fontFamily: ui-monospace
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 21px
    letterSpacing: 0em
rounded:
  sm: 0.375rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1.5rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 0.75rem
  gutter-md: 1rem
  margin: 1rem
  margin-lg: 1.5rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 0.75rem
  space-lg: 1rem
  space-xl: 1.5rem
---

## Brand & Style
AI 记忆中枢的星辰主题。高频使用的 AI 生产力终端与本地无感记忆库，视觉参照 Linear / GitHub 暗色 / Notion：冷峻、克制、高信息密度。

- 纯色平面，无渐变、无光斑、无玻璃炫光。
- 层级只靠 1px 边框、底色深浅、字重建立，不靠阴影。
- 唯一允许的阴影：`0 4px 20px rgba(0,0,0,0.25)`，仅用于弹窗、抽屉、Toast、浮层。
- 双主题只换颜色变量，结构、尺寸、间距与冬季完全一致。

## Colors
- 页面底 `#0B0F19`；面板 `#161B22`；悬浮层 `#1C212B`；输入框底 `#10151F`。
- 边框 `#30363D`，1px；强调边框 `#3D444D`。
- 主文字 `#E6EDF3`；次文字 `#8B949E`；弱文字 `#6E7681`。
- 主色 `#4D6BFE`，hover `#3F5BE8`；选中底 `rgba(77,107,254,0.08)`；焦点环 `rgba(77,107,254,0.35)`。
- 危险 `#F85149`；成功 `#3FB950`；警告 `#D29922`。
- 代码块底 `#0D1117`，仅用于代码块。
- 禁止纯黑 `#000000`、纯白 `#FFFFFF` 作为文字或按钮前景。
- 禁止 `#284adf`、`#bac3ff`、`#f9f9ff`、`#12131b`、`#6366F1`、`#4648d4`、`#c0c1ff`、`#0b1326` 及任何紫色系。

## Typography
- 字体栈：system-ui, -apple-system, "Segoe UI", Roboto, sans-serif。禁止 Geist / Inter / JetBrains Mono 作为正文。
- 正文 15px / 26px；紧凑正文 14px；列表标题 13px/500；次要信息 12px；标签 11px。
- 页面标题 20px/600；卡片标题 15px/600。
- 数字统一 tabular-nums。

## Layout
- 桌面 1440×900；侧栏 260px，可折叠 64px，1px 右边框。
- 列表项两行：标题单行截断；第二行左侧 API / IMPORT 标签，右侧日期与消息数，两端对齐不重叠。
- 选中项：左侧 3px 主色竖条 + 主色 8% 底。
- 桌面 Tab 栏高 48px，Tab 使用 SVG 书本 / 对话 / 搜索图标 + 「阅读 / 对话 / 检索」文字 + 标题，超长省略。
- 移动 390×844，底部 Tab 对话 / 洞察 / 设置，尊重 safe-area。

## Components
- 卡片 12px 圆角、1px 边框、无阴影；按钮 8px 圆角；标签 6px；输入框 24px。
- 输入框：桌面左右 16px 边距、100–260px 自适应；移动 44px 起、最高 20vh；底栏左模型切换 / 记忆开关 / 模板，右发送；生成中变红色停止。
- 用户气泡右对齐、主色底、`#EEF2FF` 文字、12px 圆角右下直角、最大 85%；AI 气泡左对齐、`#161B22` 底、`#E6EDF3` 文字、1px 边框、12px 圆角左下直角。
- 代码块深底浅字，语言标签 + 复制按钮 + 横向滚动。
- Toast 深底浅字、1px 边框、圆角 8px、底部居中，带撤销时停留 5s。

## Icons
只用内联 SVG（Lucide 线性，stroke 1.5–1.75，16–20px）。禁止 Material Symbols、图标字体、Emoji、彩色实心图标块。

## Data Rules
平台只允许 9 个：DeepSeek、ChatGPT、Claude、Gemini、Kimi、豆包、元宝、通义千问、GLM。禁止 Ollama、LibreChat、Perplexity 等不存在平台。页面不得出现书架 Tab、云同步、社区、订阅付费墙。

## Do Not
无渐变按钮、彩虹词云、重阴影、大圆角气泡、Emoji、紫色、`rounded-2xl` 通吃、侧栏「默认继承」下拉、输入框顶到屏幕边缘。
