# 项目记忆 · AI 必读

> 这是给 agent 的操作记忆，不是给新人看的介绍。命令与脚本名以 `package.json` 为准，本文只写环境里查不到的东西：**为什么这样做、哪里会炸、怎么判对错**。
> 覆盖版本：4.2.0｜最后校准：2026-11-19

## 0. 何时读这份

| 你要做的事 | 直接跳到 |
|---|---|
| 打 Windows 包 / Android 包 | §3、§5 |
| 遇到构建报错（尤其 `os error 145`、`拒绝访问`） | §4 |
| 改检索、引用、Prompt | §6 |
| 升版本号、发版 | §2 第 4–6 条、§5 |
| 清理磁盘、删构建目录 | §8、§4 E7–E9 |
| 复现「产物是不是最新」的判断 | §5.3 |

## 1. 一句话地图

**AI 记忆中枢 (Memory Terminal)**：Tauri 2 桌面 + 安卓应用，前端是**原生 TypeScript + DOM**（不是 React/Vue），把多平台 AI 对话导入本地记忆库，聊天时用本地 TF-IDF 检索片段注入 Prompt，并在正文用 `[1] [2]` **记忆标签**标注本地记忆出处；联网来源走消息底部的**来源卡**，正文不挂联网角标。

```
src/web/v4/            前端主实现（main.ts 入口、memory.ts 检索、citations.ts 记忆标签、components/）
src-tauri/src/         Rust 后端（storage.rs 读写 database.json / config.json / usage_stats.json）
wasm-tfidf/            WASM 版 TF-IDF（独立 crate）
companion/             浏览器扩展与桥接（server.mjs）
vite.tauri.config.ts   → dist-tauri（多文件，Tauri 桌面/安卓用）
vite.web.config.ts     → dist-web（单文件，网页/扩展用）
tests/                 vitest，含检索阈值的契约测试
```

## 2. 硬不变量（改代码前必须知道）

1. **数据本机**：桌面端主数据是 `database.json`，Key 加密存在 `config.json`；Web 端 Key 加密存在独立 IndexedDB 仓。都不经过中转。手机同步只在用户主动打开时临时起局域网 HTTP。
2. **费用/价格统计已彻底移除**，任何改动都不要把它加回来。
3. **两条产物链是独立的**：`dist-web`（`vite-plugin-singlefile`，一个 HTML）与 `dist-tauri`（多 chunk，ECharts/docx/QRCode 动态加载）。改任何前端代码都要问一句：两条链都成立吗？
4. **版本三处一致**：`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`。`Cargo.lock` 里本包版本靠 `cargo build` 自动跟上，不一致会多出一条"锁文件漂移"的 diff。
5. **Android 版本标签不在上面三处**：`versionName` / `versionCode` 来自 `src-tauri/gen/android/app/tauri.properties`，**只有 `tauri android build` 会重写它**。
6. **产物不入库**：`release/` 只有 README；发布包放 `dist-release/<version>/`（该目录未被 `.gitignore` 覆盖，提交前看清 `git status`）。
7. **检索阈值的语义不可混用**：绝对阈值卡「加权命中量」，相对阈值才卡归一化分数。把绝对判断加在归一分数上会误杀长对话（有单测守着）。
8. **Web 端 Key 只在加密仓**：独立 IndexedDB `ai-memory-v4-secure` + non-extractable AES-GCM 主密钥；`sessionStorage` 只作旧数据迁移来源。没有 `crypto.subtle` / IndexedDB 时只留内存，**不要新增任何明文持久化回退**。原生端仍走加密 `config.json`。

## 3. 构建配方（照抄即可）

### 3.1 Windows 安装包（NSIS）

```powershell
cd <repo>
$env:TMP              = "<repo>\.tmp\build-tmp"
$env:TEMP             = $env:TMP
$env:TMPDIR           = $env:TMP
$env:CARGO_TARGET_DIR = "$env:LOCALAPPDATA\Temp\ds-build\target-<ver>"
$env:CARGO_BUILD_JOBS = "2"
npm run tauri build
```

**为什么**：工作区 `src-tauri/target` 会触发 `out\probe` 清理竞态（§4 E1）；`CARGO_BUILD_JOBS=2` 压低内存峰值，避免 `LNK1102`。

**产物**：`%CARGO_TARGET_DIR%\release\bundle\nsis\AI 记忆中枢_<ver>_x64-setup.exe`

### 3.2 Android APK（arm64）

```powershell
robocopy "D:\Program Files\.cargo" "<repo>\.tmp\cargo-home" /E     # 仅首次，约 0.9GB
$env:TMP              = "<repo>\.tmp\build-tmp"
$env:TEMP             = $env:TMP
$env:TMPDIR           = $env:TMP
$env:CARGO_HOME       = "<repo>\.tmp\cargo-home"
$env:JAVA_HOME        = "E:\jdk21"
$env:CARGO_NET_OFFLINE= "true"
$env:CARGO_TARGET_DIR = "$env:LOCALAPPDATA\Temp\ds-build\target-<ver>"
$env:CARGO_BUILD_JOBS = "2"
npx tauri android build --apk --target aarch64
```

**为什么**：`CARGO_HOME` 在 `D:\Program Files\.cargo`，不可写，插件 build script 建 `.tauri` 时会 `os error 5`（§4 E2）。复制一份到工作区是唯一不需要提权的解法。`JAVA_HOME` 必须指向 JDK 21：Gradle 8.7 不支持 Java 25，当前机器默认 `E:\Android Studio\jbr` 是 Java 25；`E:\jdk21` 已安装，`gradle.properties` 也写了 `org.gradle.java.home=E:/jdk21`，但启动器仍会按 `JAVA_HOME` 选 JVM。`ndkVersion` 已固定为机器上实际存在的 `26.2.11394342`，避免 AGP 默认 `26.1.10909125` 的 CXX1104 警告。

**产物**：`src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release.apk`

### 3.3 完成判据（三步都过才算成功）

```powershell
# 1) 版本来源
Get-Content src-tauri\gen\android\app\tauri.properties     # 期望 4002000 / 4.2.0
# 2) Android manifest
$bt = (Get-ChildItem 'E:\Sdk\build-tools' -Directory | Sort-Object Name -Descending)[0].FullName
& (Join-Path $bt 'aapt2.exe') dump badging <apk> | Select-String 'package:|native-code'
#    期望 versionName='4.2.0'、versionCode='4002000'、native-code: 'arm64-v8a'
# 3) Windows 版本资源
(Get-Item <exe>).VersionInfo.ProductVersion   # 期望 4.2.0
```

### 3.4 重试策略（何时必须停）

同一错误连续出现 ≥ 2 次就**换策略**，不要再原样重跑。判断依据只看日志关键字：

- 含 `out\probe` / `os error 145` → 换 `CARGO_TARGET_DIR`，不要继续清理重试（实测 4 轮全败，每轮 9 秒复现）。
- 含 `拒绝访问` / `os error 5` → 查是不是在写 `D:\` 或 `Program Files`；沙箱与提权都无解时改用可写副本。
- 含 `LNK1102` → 降 `CARGO_BUILD_JOBS`。
- 其他错误 → 立刻停，读完整栈，不要盲试。

## 4. 失败目录（索引）

每条错误独立成文件，含**错误原文、根因、正解命令、试过无效的做法、验证判据**。遇到报错先按关键词定位，再打开对应文件；不要凭印象改配置。

| 编号 | 报错关键词 | 一句话处置 | 文件 |
|---|---|---|---|
| E1 | `out\probe`、`os error 145` | 工作区 `target` 不可用 → `CARGO_TARGET_DIR` 移出工作区 | [E01](errors/E01-probe-race.md) |
| E2 | `.tauri`、`os error 5`、Android 构建 | `CARGO_HOME` 只读 → 复制可写副本 + 离线 | [E02](errors/E02-cargo-home-readonly.md) |
| E3 | `string is missing the terminator`、中文 `.ps1` | PowerShell 5.1 编码 → 脚本纯 ASCII | [E03](errors/E03-powershell-encoding.md) |
| E4 | APK `versionName` 不变 | Gradle 不写 `tauri.properties` → 走 CLI | [E04](errors/E04-apk-version-label.md) |
| E5 | 长对话片段被丢弃、检索召回差 | 绝对阈值卡归一分数 → 改卡加权命中量 | [E05](errors/E05-retrieval-threshold.md) |
| E6 | `INEFFECTIVE_DYNAMIC_IMPORT` | 同模块仍有静态引用 → 逐条清零 | [E06](errors/E06-ineffective-dynamic-import.md) |
| E7 | 「最新产物不见了」 | 删构建目录前先列产物、先确认 | [E07](errors/E07-deleted-newer-artifact.md) |
| E8 | 删了但空间没涨 | 进了回收站 → 真删并核对 `Get-PSDrive` | [E08](errors/E08-recycle-bin-space.md) |
| E9 | 删除 `访问被拒绝` | 完整性级别/占用 → 提权或 `robocopy /MIR` | [E09](errors/E09-access-denied-delete.md) |
| E10 | `未能找到路径…的一部分` | 超长路径 → `robocopy` 清空再删 | [E10](errors/E10-long-path-delete.md) |
| E11 | `frontendDist ... doesn't exist`、CI `rust` job 失败 | CI 构建的产物链与 `frontendDist` 不一致 → 改构建脚本 | [E11](errors/E11-frontenddist-mismatch.md) |

新增错误时：按同一模板创建 `errors/E<NN>-<slug>.md`，并在此表补一行（编号只增不复用）。

## 5. 产物与校验

### 5.1 命名与位置

| 平台 | 文件名 | 归档位置 |
|---|---|---|
| Windows | `AI 记忆中枢_<ver>_x64-setup.exe` | `dist-release/<ver>/` |
| Android | `AI 记忆中枢_<ver>_arm64.apk` | `dist-release/<ver>/` |

### 5.2 交付四要素

给用户的每个包必须同时给出：**绝对路径、字节数、时间戳、版本证据（ProductVersion / versionName+versionCode / ABI）**。缺一项就等于没说清。

### 5.3 「是不是最新」的判定顺序

1. `git log -1` 拿提交时间；
2. 产物时间戳晚于该提交；
3. 读**包内**证据（`aapt2 dump badging` / `VersionInfo` / 内嵌 `tauri.conf.json`），不看文件名里的版本；
4. 文件多份时比 SHA256，确认不是改名复制。

> 实例：某个 APK 内容已是 4.1.6（内嵌配置可证），但 manifest 仍报 4.1.5 —— 只看文件名会漏。

### 5.4 SHA256

复制产物后立刻比对源与目标的哈希；建议在 `dist-release/<ver>/SHA256SUMS` 留档。

## 6. 检索与 Prompt 资产

### 6.1 System Prompt 原文

`src/web/v4/memory.ts` · `buildMemorySystemPrompt()`（约 L257–270）：

```text
你拥有用户的本地历史记忆。下面是从用户过去记录中检索出的参考材料，它们可能相关，也可能不完整。请优先利用这些材料保持连续性；如果材料与问题无关，不要强行引用或编造。

参考以下我过去的记录：
[记忆 1]《标题》
片段正文
[记忆 2]《标题》
片段正文

回答要求：
1. 只要用到了某条材料，就在对应句子末尾用 [1]、[2] 这样的编号标注出处，编号必须与上面的条目一一对应；
2. 没用到的材料不要标注，也不要复述；
3. 编号只能来自上面给出的条目，不要编造不存在的编号。
```

设计意图：显式允许「无关就不引用」，这是解决「拿《PyCharm》凑数回答《卡拉马佐夫》」的关键句；第 3 条防编号幻觉。

### 6.2 阈值常量（`memory.ts`）

| 常量 | 值 | 语义 |
|---|---|---|
| `MIN_SPECIFIC_HITS` | 2 | 至少命中 2 个"具体词"才参与 |
| `MIN_ABSOLUTE_WEIGHT` | 2 | 加权命中量的**绝对**下限 |
| `RELATIVE_SCORE_FLOOR` | 0.3 | 相对当前最高分的下限 |
| `MAX_REFERENCES` | 4 | 单次最多注入 4 篇 |
| `MAX_CACHED_TOKENS` | 2,000,000 | 分词缓存上限，超限整表清空 |

缓存键是 `id`，失效依据 `updatedAt`；删除对话时同步回收。

### 6.3 记忆标签装饰（`citations.ts`）

- 在 **Markdown 渲染之后**把本地记忆的 `[n]` 替换成可点的记忆标签（`message-ref-pill` / `data-cite-index`）；
- 编号上限 = 本条消息实际本地记忆条数，越界不装饰；
- 代码块内的 `[1]` 原样保留；
- **联网来源不进入正文角标**：`annotations` 只用于来源卡合并与越界丢弃，正文不改写；来源卡取 `server_tool_calls[].calls[].sources` 与 `annotations` 合并集合，流结束一次性挂载。

### 6.4 已知缺口

- `jszip` 仍被 `src/web/dataset.ts` 静态引用，未进动态 chunk（E6）。
- 未做 FTS5 旁路索引与本地 embedding；若要上，注意 SQLite `unicode61` 切不动中文，需 `trigram`（3.34+，`<3` 字查询退化）或外部分词 + 自定义 tokenizer。
- DeepSeek 上下文缓存按**前缀完整匹配**。2026-11-20 起：本地记忆不再拼成第一条 system（那样每轮前缀都变），而是并入当轮 user 正文（`src/web/v4/request-context.ts` 的 `composeRequestMessages`，顺序为历史→压缩→角色归一→并入记忆→追加 user）；记忆候选按 `conversationId` 稳定排序。剩余的命中率影响因素是同一轮的历史本身是否被改写（编辑/删除/重试会换前缀），不再由记忆注入位置造成。用量侧 `normalizeUsage` 已解析 `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens`，设置页与消息脚注展示命中率。
- 摘要与大纲的预算截断走码点（`text-boundary.ts` 的 `sliceByCodePoints`），不要再用 `String.slice` 切用户正文；否则 emoji 会被切成半个代理对。
- 自动摘要受 `capabilities.autoSummary` 与 `capabilities.summaryFrozen` 双重控制；生成期间若对话条数或末条消息 id 变化，本次结果丢弃（`summary.ts` 的 `isSummaryContextStale`），只看消息不看 `updatedAt`，避免改标题等无关操作误丢已付费摘要。用户发新消息时会主动 abort 正在生成的摘要。手动「立即摘要」与 `/compact` 不受冻结影响。
- 长期记忆条目存在 `settings.memoryEntries`（不是 IndexedDB 独立表）：常驻/关键词、主/次关键词、`before`/`after`、总预算 2000 字。它们和检索片段一起并入当轮 user，不新增 system；`after` 条目拼在提问之后。
- 对话级参数存在 `conversation.params`（`Partial<ModelParameters>`）与 `conversation.systemPrompt`。合并走 `resolveModelParameters(provider, overrides)`，缺省项继续继承提供商；系统提示固定放请求最前，`continueMessage` 也带它。
- 流式渲染的尾段修补在 `stream-repair.ts`：只补最后一块的围栏/强调/行内代码/半截链接，半截图片隐藏；追加帧用 `plainStreamTail` 去裸标记，整段重排与最终帧仍用 `renderMarkdown`。
- 输入区预算指示不走「历史 + 草稿」的粗算，而是用 `composeRequestMessages` 组装最终消息后估算，包含长期记忆、滚动摘要、对话系统提示与压缩结果；输入时 120ms 合并一次。它不含自动检索片段，tooltip 已注明。

## 7. 本机环境事实（换机器需重新验证）

| 事实 | 影响 |
|---|---|
| `CARGO_HOME = D:\Program Files\.cargo`，只读 | Android 构建必须用可写副本（E2） |
| 工作区 `target` 被安全软件扫描 | 必须把 `CARGO_TARGET_DIR` 移出工作区（E1） |
| `D:\` 部分目录写入被拒 | 需要管理员或改用 E: 下路径 |
| 默认 shell 是 PowerShell 5.1 | 脚本纯 ASCII（E3） |
| Android SDK 在 `E:\Sdk`（`local.properties` 可确认） | `aapt2` 在 `E:\Sdk\build-tools\<ver>\aapt2.exe` |
| 删除默认进回收站 | 空间不会立刻释放（E8） |

## 8. 协作约定（由来与剩余观察）

前五条已升级为 `AGENTS.md` 的 **Working constraints**（破坏性操作先出清单、按配方构建、错误先查索引、产物证据、交付四件套），此处不重复。以下保留这些约束背后的事实，以及尚未升级为约束的观察。

1. **模块化拆解优于一次性大改**。本轮把需求拆成四个模块、每模块跑 typecheck + 单测，执行几乎无歧义；这是"每模块有完成判据"的直接收益。
2. **提交文案给定就照抄**；没给定就一句话说清「为什么改」。
3. **不要在被要求「直接做」时省略安全步骤**，但也不要反复请示已经批准过的事——审批过一次的操作（如非沙箱重跑）不重复征求。
4. **判断"最新"要读包内证据**（已升级为约束第 2 条，见 §5.3 的判定顺序）。

## 9. 变更索引（4.1.5 → 4.1.6）

| 提交 | 内容 | 影响面 |
|---|---|---|
| `445863d` | 移动端阅读态重排、引用阈值、永久授权 | 前端 + 授权 |
| `a453251` | 桌面端消息底部死白、大纲对比度、图标命中区 | `styles.css` |
| `8fae8c5` | Cargo.lock 版本同步、去 Cargo.toml BOM | 构建元数据 |
| `10b557a` | 存储异步化、分词缓存、引用角标、移动端阅读态、首屏拆包 | 前后端 + 构建配置 |
| `6398a21` | 版本号 4.1.6 与发布文案 | 三处版本 |
| `baa0349` | `docs/RETROSPECTIVE.md` | 文档 |
| `aad7e3e` | `docs/SESSION-LOG.md` | 文档 |

## 9A. 变更索引（4.1.6 → 4.2.0）

| 批次 | 内容 | 影响面 |
|---|---|---|
| S2 | 来源卡与工具时间线、思考/联网开关门控、外链安全打开 | `api.ts`、`chat-area.ts`、`composer.ts`、`main.ts`、`styles.css` |
| S3 | 独立 Search/Fetch、网页来源与失败矩阵、能力开关 | `search.ts`、`fetch-page.ts`、`main.ts` |
| S4 | 图片失败回滚、三因图片门控、OCR 页级进度与版式剥离 | `image-gating.ts`、`ocr.ts`、`ocr-layout.ts`、`composer.ts` |
| S5 | 16 kHz WAV 录音、权限拒绝记忆、ASR 与一键整理 | `voice.ts`、`asr.ts`、`composer.ts` |
| 修复 | 手机设置页能力开关与自动朗读点击失效（面板外事件委托） | `main.ts` |
| 终验 | 版本 4.2.0、四尺寸 × 暗亮矩阵、构建产物 | 全仓 |

## 10. 术语（团队黑话）

- **探针竞态**：`out\probe` 删不掉（E1），指整套「工作区 target 不可用」的问题。
- **两条产物链**：`dist-web`（单文件）与 `dist-tauri`（多 chunk），改动要双验。
- **三处版本**：`package.json` / `tauri.conf.json` / `Cargo.toml`；Android 另有 `tauri.properties`。
- **加权命中量**：区分「相关」的绝对依据，不是归一分数。
- **配方**：可直接抄的构建/验证步骤，见 §3。

## 11. 自检（怀疑文档过期时跑一遍）

- [ ] `package.json`、`tauri.conf.json`、`Cargo.toml` 三处版本一致
- [ ] `tauri.properties` 与版本一致（或已知落后）
- [ ] `bundle\nsis\` 与 `bundle\android\` 里没有多版本混放
- [ ] `dist-release\<ver>\` 含两个包 + `SHA256SUMS`
- [ ] §4 的错误串仍能在本机复现（至少 E1/E2 的路径假设仍成立）
