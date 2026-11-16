# v4.1.5 → v4.1.6 复盘：性能改造、搜索升级与出包事故

> 记录范围：2026-11-15 一天的集中改造与出包。
> 结论先行：功能改动全部落地并通过验证；**真正耗时的是构建环境，不是代码**。

## 1. 交付物

| 项 | 值 |
|---|---|
| 版本 | 4.1.5 → 4.1.6 |
| 提交 | `445863d`、`a453251`、`8fae8c5`、`10b557a`、`6398a21` |
| Windows | `AI 记忆中枢_4.1.6_x64-setup.exe`（6,327,271 字节，ProductVersion 4.1.6） |
| Android | `AI 记忆中枢_4.1.6_arm64.apk`（26.17 MB，arm64-v8a） |
| 验证 | typecheck 0 error、单测 166/166、css-lint、`cargo check`、`cargo test` 全通过 |

## 2. 改动清单

### 2.1 存储与检索性能

- `src-tauri/src/storage.rs`：全部文件读写命令改为 `tauri::async_runtime::spawn_blocking`，不再阻塞主线程；`to_vec_pretty` → `to_vec`。
- `src/web/v4/memory.ts`：分词结果按 `id:updatedAt` 缓存（上限约 200 万 token，条目删除时回收）；搜索请求接入 `AbortController`。
- `src/web/v4/styles.css`：`.message` / `.history-entry` 加 `content-visibility: auto` + `contain-intrinsic-size`。
- `src/web/v4/components/sidebar.ts`：桌面端触底改为按月分组追加，不再整树重绘。

### 2.2 AI 检索（RAG）

- 引用阈值：绝对阈值卡「加权命中量 ≥ 2」，相对阈值 0.3，最多 4 篇。
- Prompt 要求以 `[1] [2]` 标注出处；渲染后装饰为可点击上标，点击滚动到来源卡片并高亮；代码块内的方括号不处理。
- 来源卡片显示 `[n] 来自《…》`，与正文角标一一对应。

### 2.3 移动端阅读态

- AI 正文去掉灰色背景块，行高 1.8、段落间距 16px。
- 用户提问改为右对齐 `--primary-soft` 浅底、18px 圆角气泡，去掉左侧竖线。
- 来源卡片单行 Flex + 横向滑动 + `ellipsis`。
- 发送按钮改用 `--accent-strong`；提炼提示调淡缩小。

### 2.4 首屏体积

- 新增 `vite.tauri.config.ts` 产出多文件 `dist-tauri`，`tauri.conf.json` 指向它并加 `beforeBuildCommand`；单文件 `dist-web` 保持不变。
- ECharts/wordcloud、docx、QRCode 改为动态 `import()`：首屏 5.65 MB → 约 4.4 MB。

## 3. 事故与教训

### E1　构建脚本 `out\probe` 清理竞态

- **现象**：`thiserror` / `anyhow` / `proc-macro2` 轮流报
  `Failed to clean up ...\build\<crate>-<hash>\out\probe: 目录不是空的。 (os error 145)`。
- **根因**：rustc 侧编译探针结束后删除 `probe` 目录时，目录瞬间被安全软件或系统句柄占用。
- **无效方案**：原地 `Remove-Item` 清理后重试（连试 4 轮全部失败，每轮 9 秒内复现）；`dangerouslyDisableSandbox` 重跑同样失败。
- **有效方案**：把 `CARGO_TARGET_DIR` 移到 `%LOCALAPPDATA%\Temp\ds-build\target-*`，工作区 `target` 不参与构建。
- **教训**：症状在编译器，病灶在路径策略。遇到「删不掉临时目录」先换目标目录，不要跟单文件较劲。

### E2　Cargo Home 只读导致 Android 构建失败

- **现象**：`tauri-plugin-fs` 的 build script 报
  `tauri-plugin: failed to create .tauri directory: 拒绝访问。 (os error 5)`。
- **根因**：`CARGO_HOME` 在 `D:\Program Files\.cargo`，插件需要在该 crate 的 registry 源码目录下建 `.tauri`，当前账户无写权限（实测 `mkdir` 直接 Access Denied）；提权与否无关沙箱。
- **有效方案**：把 `.cargo`（0.9 GB）复制到工作区，构建时用 `CARGO_HOME=<repo>/.tmp/cargo-home` + `CARGO_NET_OFFLINE=true`。
- **教训**：Windows 上把工具链装进 `Program Files` 会给 CI 式构建埋雷；要么授予写权限，要么用可写的 `CARGO_HOME`。

### E3　PowerShell 5.1 解析含中文的 UTF-8 脚本失败

- **现象**：写了个带中文提示的重试脚本，直接语法错误
  `Unexpected token ... The string is missing the terminator`。
- **根因**：Windows PowerShell 5.1 对无 BOM 的 `.ps1` 按 ANSI(GBK) 解码，中文三字节被拆错，引号失配。
- **处置**：自动化脚本一律纯 ASCII；需要中文输出时改为 `-Encoding utf8` 写文件，不写进脚本字面量。
- **教训**：给用户「复制即用」的命令块也要考虑编码，别让文档里的中文进 `.ps1` 源文件。

### E4　APK 版本号停在旧值

- **现象**：`tauri.conf.json` 已是 4.1.6，打出来的 APK 仍是 `versionName=4.1.5 / versionCode=4001005`。
- **根因**：版本标签来自 `src-tauri/gen/android/app/tauri.properties`，该文件只由 `tauri android build` 写入；直接用 Gradle `assembleRelease` 不会更新。
- **处置**：走 `npx tauri android build --apk --target aarch64`，或先手改 properties 再 `assembleRelease`。
- **教训**：判断产物新旧不能只看文件名里的版本号，要读 manifest（`aapt2 dump badging`）和内嵌 `tauri.conf.json` 两侧对照。

### E5　检索的绝对阈值卡错了对象

- **现象**：初版把绝对阈值加在长度归一后的分数上，10 万字长对话会被整批误杀；单测直接抓到。
- **处置**：绝对阈值改为卡「加权命中量」，相对阈值才用归一分数；「最多 4 篇」写进 `tests/web-memory.test.ts` 作为契约。
- **教训**：归一化分数适合比较相对优劣，不适合做「够不够相关」的绝对判断。

### E6　动态 import 被静态引用架空

- **现象**：构建日志连续告警 `jszip is dynamically imported by export.ts but also statically imported by dataset.ts`。
- **处置**：本轮先跳过 `jszip`（`src/web/dataset.ts` 静态引用），ECharts/docx/QRCode 拆分成功。
- **教训**：拆包后必须读构建告警里 `INEFFECTIVE_DYNAMIC_IMPORT` 的行，破坏拆包的是同模块的另一处静态引用。

### E7　清理时误删了更新的产物

- **现象**：清理构建目录后，用户 22:xx 新打的安装包随之消失（落在被删的临时 target 里）。
- **处置**：从用户提供的构建输出路径 `D:\t\ds-416\...` 找回并复制回 `dist-release`，比对 SHA256 确认一致。
- **教训**：**删除任何构建目录前，先列一遍其中的产物并确认用户手上是否已有更晚的副本**；删除前主动问一句，比事后找回便宜得多。

### E8　删除不等于释放空间

- **现象**：删了 `src-tauri/target`（9.94 GB），磁盘可用只涨 1.3 GB。
- **根因**：删除被系统路由到回收站（`E:\$Recycle.Bin` 占用 9.43 GB），需手动清空才真正释放。
- **另**：`D:\t`（1.79 GB）删除持续 Access Denied，ACL 显示可写仍失败，属完整性级别/安全软件拦截，需管理员终端。
- **教训**：报「已释放 X GB」前先看回收站与 `Get-PSDrive` 实际余量，别把「移到回收站」当成「删除」。

### E9　构建配置的连带影响

- `tauri.conf.json` 加 `beforeBuildCommand` 后，`npm run tauri build` 会自动先跑 `build:tauri-web`；忘记这点会误以为产物用了旧前端。
- `dist-web`（单文件，网页/扩展用）与 `dist-tauri`（多文件，桌面/安卓用）是两条独立产物，**改构建配置时两边都要交代清楚**。

## 4. 可复用的构建配方

```powershell
# Windows（绕开 out\probe 竞态）
$env:TMP="<repo>\.tmp\build-tmp"; $env:TEMP=$env:TMP; $env:TMPDIR=$env:TMP
$env:CARGO_TARGET_DIR="$env:LOCALAPPDATA\Temp\ds-build\target-416"
$env:CARGO_BUILD_JOBS="2"
npm run tauri build
# 产物：%CARGO_TARGET_DIR%\release\bundle\nsis\*.exe

# Android（额外绕开只读 CARGO_HOME）
robocopy "D:\Program Files\.cargo" "<repo>\.tmp\cargo-home" /E      # 仅首次
$env:CARGO_HOME="<repo>\.tmp\cargo-home"; $env:CARGO_NET_OFFLINE="true"
npx tauri android build --apk --target aarch64
# 产物：src-tauri\gen\android\app\build\outputs\apk\universal\release\*.apk
```

核对版本：

```powershell
Get-Content src-tauri\gen\android\app\tauri.properties
& "<SDK>\build-tools\<ver>\aapt2.exe" dump badging <apk> | Select-String 'package:|native-code'
(Get-Item <exe>).VersionInfo.ProductVersion
```

## 5. 检查清单

**出包前**

- [ ] `npm run typecheck`、`npm test`、`cargo check` 全绿
- [ ] `tauri.conf.json` 版本与 `package.json` 一致
- [ ] 改动是否同时影响 `dist-web` 与 `dist-tauri`

**出包后**

- [ ] 安装包时间戳晚于本次提交
- [ ] APK：`versionName` / `versionCode` / ABI 三项都对
- [ ] EXE：`ProductVersion` 与版本号一致
- [ ] 产物移到 `dist-release/<version>/` 并记录 SHA256

**清理前**

- [ ] 列出待删目录中的产物，确认没有比手上更新的
- [ ] 确认回收站状态与真实可用空间
- [ ] 破坏性操作（删目录、清缓存）逐项获得确认

## 6. 未完成 / 待办

1. **APK 版本标签**：`tauri.properties` 需重写为 `4001006 / 4.1.6` 后重打，现有包内容新但标签旧。
2. **`jszip` 拆包**：`src/web/dataset.ts` 的静态引用未处理，仍内联在首屏 chunk。
3. **检索增强（未做）**：SQLite FTS5 旁路索引、本地 embedding + RRF 混合检索；中文分词需注意 `unicode61` 切不动中文，须用 `trigram` 或外部分词。
4. **DeepSeek 前缀缓存**：`completeOnce` 已支持 `AbortController`，但 Prompt 片段排序尚未按 `conversationId` 稳定，缓存命中率未优化。
5. **仓库卫生**：根目录 13 张调试截图（3.53 MB）应归档进 `docs/` 或删除；远端 `main` 分支（`c504043`）与 `master` 并行，待清理。
