# AI 记忆中枢 · Memory Terminal V4.0

**拥有个人深度记忆的 AI 生产力终端。**

它不做花哨 Agent。它只做一件事：把 API 对话与导入的全部历史放在同一个本地记忆库里，在聊天时静默调用最近上下文，在回答结束后自动沉淀为新资产。

> 默认私有：数据只写入本机 IndexedDB；API Key 只保存在本机，不经过任何中转服务，也不启动本地 HTTP 服务。

![全局洞察](docs/v4-dashboard.png)

![继续追问](docs/v4-chat.png)

## 核心能力

- **统一数据流**：API 生成与 JSON/ZIP 导入的对话统一为 `UniversalConversation`，写入 IndexedDB。
- **无感入库**：流式回答结束即保存；自动刷新对话列表、全局洞察的统计、热力图和关键词云。
- **无感上下文继承**：继续一段旧对话时默认带最后 10 条消息，输入框上方显示“上下文已连接（最近 N 条）”。
- **超长上下文防爆**：当前对话超过 8000 字时，输入框上方出现“是否先提炼摘要以节省 API 费？”；确认后先摘要再回答，回答仍追加到旧记录。
- **挂载历史记忆（RAG）**：输入框上方 `🧠 挂载历史记忆` 默认开启；发送时在本地用 TF-IDF 检索最相关的 2 篇旧对话，把摘要拼入 System Prompt；回答下方显示 `📎 已参考 N 篇本地记忆`，点击即可在当前标签打开旧记录。
- **提示词模板**：悬停 AI 回复可 `💡 提取为模板`，调用 API 生成通用 System Prompt 并存入 IndexedDB；输入框上方 `⚡ 模板` 可一键填入。
- **新手与防呆**：空库洞察页提供「导入历史 / 加载内置示例记忆」引导；401/429 显示明确错误与官方充值链接；删除对话二次确认并支持 10 秒撤销；切换标签保留输入草稿。
- **IDE 工作台**：顶部可拖拽窗口；左侧 `+ 新建对话`、搜索、时间折叠历史、底栏导入/设置，支持侧边栏折叠为 56px 图标栏；右侧多标签页，支持关闭、拖拽排序和 KeepAlive 状态保留。
- **数据安全**：设置页显示当前数据目录，桌面端可通过系统目录选择器更换；更换时询问是否迁移旧数据，并写入本地 JSON 快照。
- **双主题**：暗色/亮色/跟随系统，聊天、侧栏、设置、热力图与词云同步换肤，无白底白字。
- **意图搜索**：在左侧搜索框输入较长问题，自动开「AI 搜索」标签，先检索本地记忆片段，再交给当前 Provider 总结。
- **长输入体验**：输入框最小高度 100px、可垂直拖拽；流式生成时按钮变为红色「停止生成」。
- **聊天气泡**：用户消息靠右蓝紫气泡，AI 靠左深色/浅色气泡，旁边显示 You/AI 标识。
- **两类标签**：标签 A 固定为“全局洞察”；标签 B+ 为对话/阅读。
- **本地洞察**：365 天热力图、TF-IDF 关键词云、消息/字符/活跃天统计。
- **历史导入**：支持 DeepSeek 等平台官方 JSON、本工具导出 ZIP；旧数据只需导入一次。
- **没有扩展中转**：V4 不启动 `127.0.0.1:34567`，不依赖 Chrome 扩展；此前扩展产物仅作为历史兼容代码保留，不参与运行。

![阅读与上下文](docs/v4-conversation.png)

![终端设置](docs/v4-settings.png)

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

配置只保存在本机，JSON 结构如下（`localStorage` 的 `ai-memory-v4-settings` 键）：

```json
{
  "providers": [
    {
      "id": "provider-...",
      "preset": "deepseek",
      "alias": "DeepSeek 主力",
      "baseUrl": "https://api.deepseek.com",
      "apiKey": "sk-...",
      "model": "deepseek-chat",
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

Tauri 桌面端保留本机文件能力（导入历史、导出备份），但 **V4 不再启动 companion HTTP 服务**：

- 没有 `/api/session`、`/api/import`、`/api/latest`；
- 没有 Chrome 扩展到本地的数据中转；
- 所有数据读写都走 IndexedDB 与 Tauri 文件命令。

Windows V4 发布物见 `release/`（portable + NSIS setup + SHA256SUMS）；V4 暂未发布 Android 端，旧 Android 1.13 UI 不属于本次交付。

## 数据与架构

```
src/web/v4/
├── types.ts      UniversalConversation / UniversalMessage / TabState / AppSettings
├── db.ts         IndexedDB v2: conversations + prompt_templates
├── api.ts        OpenAI-compatible streaming + one-shot summary
├── import.ts     JSON / ZIP → UniversalConversation
├── memory.ts     本地分词 + TF-IDF 记忆检索
├── demo.ts       内置示例记忆
├── main.ts       terminal UI, tabs, RAG, templates, undo, auto-save
└── styles.css    #0d1117 极客暗色 IDE 视觉
```

数据流：

```
API 流式回答 ──┐
               ├── UniversalConversation ── IndexedDB ── 历史/搜索/洞察
导入 JSON/ZIP ─┘                                      │
                                                      └─ 下次追问：最后 10 条 / 摘要
```

## 验证

- `npm run typecheck` 通过；
- `npm test`：17 个测试文件 / 112 个用例通过；
- `npm run build:web`：单文件网页，约 4.97 MB（gzip 1.78 MB）；
- 浏览器 CDP 验收：空库 onboarding、加载内置示例记忆、新建对话、RAG 引用卡、模板提取/调用、删除 + 撤销、标签切换均通过；
- 本地 OpenAI 兼容测试服务验证：流式发送 → 自动保存 → 刷新页面后数据仍在；截图见 `docs/v4-*.png`。

## 边界

- API Key 存在本机浏览器/应用存储中；请使用自己的设备与账号。
- 本工具不代理、不转发、不上传任何对话。
- 旧版扩展与 companion 代码不再由 V4 启动；如需从浏览器采集历史，先导出为 JSON 再导入。
