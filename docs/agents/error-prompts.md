# 错误提示（派活前必读）

> 任何构建 / 打包 / 发版 / 删除任务开始前，先把 §0 的 pre-flight 块作为首条消息注入。
> 报错已经发生时，不要在这里找答案：按关键词查 `docs/agents/project-memory.md` §4 索引，再打开对应 `docs/agents/errors/E<NN>.md`。
> 通用版（换项目可直接复用）来自外部库 `jwjwj2j/deeperror`；本文件是它在本项目里的落地副本，含真实路径与命令。

## §0 Pre-flight 块（直接粘进首条消息）

```text
开始构建或删除之前，先逐条确认并输出"检查项 | 状态 | 实际值"表，缺一项先补齐：

1. CARGO_TARGET_DIR 必须指向工作区之外（%LOCALAPPDATA%\Temp\ds-build\target-<ver>），不许用 src-tauri/target。
2. TMP / TEMP / TMPDIR 三项一致，指向 <repo>\.tmp\build-tmp。
3. 出现 "out\probe" 或 "os error 145"：停止原地清理，改目标目录；同一错误不许重试第 3 次。
4. 出现 "os error 5" / "拒绝访问"：先判断是否在写受保护目录；Android 构建用可写 CARGO_HOME 副本。
5. 所有 .ps1 只写 ASCII；中文输出写文件，不写进脚本字面量。
6. 删除任何目录前，先列其中 exe/apk/msi 的路径、字节数、时间戳，并与 dist-release/<ver>/ 比对。
7. 报告"已释放空间"前，给 Get-PSDrive 前后 Free 值；变化过小先查回收站。
8. 产物交付必须给：绝对路径、字节数、时间戳、版本证据（ProductVersion / versionName+versionCode）。

全部"已确认"后再执行第一条命令。
```

## §1 本项目构建命令（照抄，勿自创）

**Windows NSIS**

```powershell
cd <repo>
$env:TMP              = "<repo>\.tmp\build-tmp"
$env:TEMP             = $env:TMP
$env:TMPDIR           = $env:TMP
$env:CARGO_TARGET_DIR = "$env:LOCALAPPDATA\Temp\ds-build\target-<ver>"
$env:CARGO_BUILD_JOBS = "2"
npm run tauri build
# 产物：%CARGO_TARGET_DIR%\release\bundle\nsis\*.exe
```

**Android APK（arm64）**

```powershell
robocopy "<cargo-home>" "<repo>\.tmp\cargo-home" /E      # 仅首次
$env:TMP              = "<repo>\.tmp\build-tmp"
$env:TEMP             = $env:TMP
$env:TMPDIR           = $env:TMP
$env:CARGO_HOME       = "<repo>\.tmp\cargo-home"
$env:CARGO_NET_OFFLINE= "true"
$env:JAVA_HOME        = "<jdk21>"
$env:CARGO_TARGET_DIR = "$env:LOCALAPPDATA\Temp\ds-build\target-<ver>"
$env:CARGO_BUILD_JOBS = "2"
npx tauri android build --apk --target aarch64
# 产物：src-tauri\gen\android\app\build\outputs\apk\universal\release\*.apk
```

为什么：`CARGO_HOME` 在受保护目录时插件建不出 `.tauri`（E2）；工作区 target 会触发 probe 竞态（E1）；`JAVA_HOME` 必须 JDK 21。

## §2 删除 / 清理清单（动手前必须输出）

```powershell
# 1) 待删目录里的产物
Get-ChildItem <dir> -Recurse -Include *.exe,*.apk,*.msi -ErrorAction SilentlyContinue |
  Select-Object LastWriteTime, Length, FullName
# 2) 发布目录基线
Get-ChildItem dist-release -Recurse -Include *.exe,*.apk | Select-Object LastWriteTime, FullName
# 3) 空间基线
Get-PSDrive E | Select-Object Used,Free
```

- 待删目录里存在比 `dist-release` 更新的产物 → **先停、先问**（E7）；
- 删除后报空间变化，必须给 1 与 3 的前后对比，并检查回收站（E8）；
- 超长路径用 `robocopy <emptyDir> <dir> /MIR /R:0 /W:0` 清空再删（E10）；
- 权限问题不改 ACL、不关安全软件（E9）。

## §3 审查输出格式

```text
只输出表格，不解释过程：
| 编号 | 检查项 | 结果(PASS/FAIL/UNKNOWN) | 证据 | 下一步 |

FAIL 必须给日志原文；无法验证写 UNKNOWN；全部 PASS 前不许说完成。
```

## §4 与本项目记忆的关系

- 本文件 = **怎么派活**（提示与顺序）；
- `docs/agents/project-memory.md` = **事实与配方**（硬不变量、版本、产物校验）；
- `docs/agents/errors/E<NN>.md` = **单条报错的完整档案**。

三者不重复：提示里只写祈使句，细节指向后两者。
