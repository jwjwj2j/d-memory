# E7 · 清理时删掉了更新的产物

**事故经过**

1. 构建产物散落在临时 target 与 `src-tauri/target` 两处；
2. 对方在临时目录手动重新打过一次包（时间更晚、内容更新）；
3. 我按"清理构建缓存"删除了 `src-tauri\target` 与 `%LOCALAPPDATA%\Temp\ds-build`；
4. 用户发现手上的包变旧，而新包已随目录消失（进回收站，需人工还原）。

**根因**

把"构建目录"默认为可随时丢弃的缓存，默认了"最新的产物一定已复制到发布目录"——这一步没有被验证。

**规则（删前必做）**

```powershell
# 1) 列出待删目录里的产物
Get-ChildItem <dir> -Recurse -Include *.exe,*.apk,*.msi -ErrorAction SilentlyContinue |
  Select-Object LastWriteTime, Length, FullName
# 2) 与发布目录比对时间戳
Get-ChildItem dist-release -Recurse -Include *.exe,*.apk | Select-Object LastWriteTime, FullName
```

- 若待删目录里存在**比 `dist-release` 更新**的产物 → 先确认用户是否需要，再动手；
- 若不确定 → **先问**。

**判据**：`dist-release\<ver>\` 中的产物时间戳 ≥ 待删目录中任何同类产物。

**教训**：破坏性操作的确认成本远低于事后找回。清理前出清单，是本项目协作约定的第 1 条（§8）。
