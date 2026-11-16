# E1 · `out\probe` 清理竞态（最高频）

**症状**（原文）：

```
Failed to clean up ...\target\release\build\<crate>-<hash>\out\probe: 目录不是空的。 (os error 145)
```

**触发条件**

- 只发生在工作区内的 `src-tauri/target`；
- 每次失败的 crate 会轮换：`thiserror`、`anyhow`、`proc-macro2` 都出现过；
- 每轮在 9 秒左右复现，像随机，其实是时间敏感的竞态。

**根因**

rustc 的探针编译结束后删除 `out\probe` 目录，删除瞬间该目录被安全软件扫描或系统句柄占用，导致非空目录删除失败。

**正解**

把 `CARGO_TARGET_DIR` 移出工作区：

```powershell
$env:CARGO_TARGET_DIR = "$env:LOCALAPPDATA\Temp\ds-build\target-<ver>"
$env:CARGO_BUILD_JOBS = "2"
```

**试过无效**

| 做法 | 结果 |
|---|---|
| 失败后原地 `Remove-Item -Recurse` 再重试 | 连续 4 轮，每轮 9 秒内复现 |
| `[System.IO.Directory]::Delete($p, $true)` 清理后重试 | 同样失败 |
| 非沙箱执行（`dangerouslyDisableSandbox`） | 同样失败 |

**判据**

- 构建日志不再出现 `out\probe` 或 `os error 145`；
- 产物落在 `%CARGO_TARGET_DIR%\release\bundle\` 下。

**关联**：配置文件 `src-tauri/tauri.conf.json`（无需改动）、§3.1 配方、§3.4 重试策略。
