# Chat UI 素材库

给「改 chat 前端」用的一组可复用素材：设计 token、风格包、图标集、结构说明、可视化预览。
**没有改动任何应用代码**——素材都放在 `design/chat-ui/`，挂不挂载由你决定。

## 目录

```
design/chat-ui/
├── README.md                  本文件：来源、用法、许可
├── chat-ui-anatomy.md         结构地图：DOM、样式归属、优先级链条、6 个配方、已知口径冲突
├── preview.html               自包含预览页：双主题 + 5 种风格切换 + 图标墙
├── tokens/
│   ├── starry.tokens.json     星辰（暗）设计系统 → 应用变量映射（机器可读）
│   └── winter.tokens.json     冬季（亮）设计系统 → 应用变量映射（机器可读）
├── variants/
│   └── chat-styles.css        4 套对话风格 + 1 个输入框密度开关（可直接粘进 styles.css）
├── concepts/
│   └── index-v42/             INDEX 索引馆视觉概念板（桌面/移动/组件墙，未接入应用）
└── icons/
    ├── LICENSE-lucide.txt     ISC 许可证原文
    ├── build-icons.py         从 svg/ 重建 sprite 与清单，可重复运行
    ├── chat-icons.svg         symbol sprite（24 个图标）
    ├── chat-icons.ts.fragment 可直接粘进 src/web/icons.ts 的 ICONS 条目
    ├── icons.json             图标清单 + 几何数据
    └── svg/                   24 个原始 SVG（Lucide 0.469.0）
```

## 来源

| 素材 | 来源 | 说明 |
| --- | --- | --- |
| token / 色板 / 字号 / 圆角 / 间距 | `stitch/design-systems/starry.md`、`winter.md` | 项目指定的视觉事实源（`DESIGN.md:4-6`） |
| 应用侧变量取值 | `src/web/v4/styles.css:1-86`、`1613-1672` | 与设计稿的差异已写进 JSON 的 `rules` / `chatSurface` |
| 聊天气泡与输入框的真实终态 | `styles.css:4891-4934`（强制层）、`4962-5018`（桌面阅读态）、`5245-5312`（移动端终段） | 桌面 ≥769px 由 4962 段改写：去头像、AI 卡片、用户右侧主色线引言块；手机走 4891 + 5245 |
| 图标 | `lucide-static@0.469.0`（ISC） | 与项目现有 `src/web/icons.ts` 同一套线性风格，stroke 2 / 24 viewBox |
| 结构说明里的行号 | master `4f6f64a`（4.1.6） | 行号会漂移，按选择器名检索重新定位 |

## 三种用法

### 1. 只换观感（最轻）

改 `styles.css:1-86`（暗）与 `1613-1672`（亮）的变量。
气泡形状分两端：桌面在 `4962-5018`（用户引言块 4979-4996、AI 卡片 4998-5003），手机在 `4898-4921` + `5265-5277`。
只改桌面，手机不变；反之亦然。

### 2. 挂一整包风格（可回滚）

把 `variants/chat-styles.css` 追加到 `styles.css` 末尾（5313 行之后，必须在强制生效层与移动端段之后），然后在 `#app` 上挂属性：

```js
document.getElementById("app")?.setAttribute("data-chat-style", "editorial"); // editorial | quiet | trace | compact
```

删掉属性即回基线。四套风格全部只用 `var()` 与 `color-mix()`，不含 hex、`!important`、渐变。

### 3. 加图标

把 `icons/chat-icons.ts.fragment` 的条目粘进 `src/web/icons.ts` 的 `ICONS`，键名补进 `IconName`。
不要装 `lucide` npm 包或图标字体：`dist-web` 是单文件产物，新依赖会直接进包，违反“无外部图标包”的约束。

## 预览页

`preview.html` 双击即开，无外部依赖（图标内联、字体用系统栈）。顶栏可切暗/亮与四套风格，
同一段对话会实时换装，便于先选后改。

## 参考研究（未落地）

- `reference/wallpaper-plugin.md`：拆解 `dsh-wallpaper-bg` 的页面内背景层、队列、上传校验与可读性补偿，并给出适配本项目的边界。**不含 WE 壁纸库 / 桌面壁纸同步**。

## 概念板（未落地）

`concepts/index-v42/` 放 v4.2 的「INDEX 索引馆」方向稿：灰纸底、窄体标题、等宽元数据、铜绿强调、打孔索引条。
三张自包含 HTML 可切主题与强调色，**只是评审稿**，没有改 `styles.css`，也不是第五套风格包。
强调色（铜绿/铁锈/靛蓝/赭石）与是否保留 legacy 视觉尚待拍板，详见该目录 README。

## 已知边界（都写进了 anatomy 文档）

- 移动端用户气泡由 `5265-5277` 的 ID 级选择器接管，桌面规则在 ≤768px 不生效。
- 存在两套引用角标（`1003` 的 `.citation` 与 `5209` 的 `.cite-mark`）。
- 移动端发送键规则 `5304` 用的 `.composer-send` 在组件里并不存在（实际是 `.send-button`）。
- 默认主题口径冲突：`DEFAULT_SETTINGS.theme="dark"` 与 R10 的 `system` 不一致，`index.html:2` 写死暗色。

## 许可

图标来自 Lucide，ISC License，原文见 `icons/LICENSE-lucide.txt`；再分发时保留该文件。
本目录其余文件为本仓库自有内容。
