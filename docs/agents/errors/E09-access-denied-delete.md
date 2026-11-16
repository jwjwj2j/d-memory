# E9 · 某些目录删不动（Access Denied）

**症状**

```
Remove-Item : 对路径“<dir>”的访问被拒绝。
```

同时 ACL 看起来完全允许：

```
Authenticated Users:(OI)(CI)(M)   # Modify
```

非沙箱执行同样失败。

**根因（按概率排序）**

1. **完整性级别 / 受控文件夹访问**：安全软件或系统策略阻止进程写入某些路径，ACL 无法体现；
2. 目录同时被其他进程占用（编辑器索引、杀软扫描、资源管理器预览）；
3. 目录本身是其他卷/容器的挂载点或重解析点。

**排查顺序**

```powershell
# 1) 看完整性标签与重解析点
(Get-Item <dir> -Force).Attributes
icacls <dir>
# 2) 找占用进程
Get-Process | Where-Object { $_.Path -like '<drive>:\*' } | Select-Object Id, ProcessName, Path
# 3) 试清空再删
robocopy <emptyDir> <dir> /MIR /R:0 /W:0
```

**正解**

- 需要管理员权限的操作（Windows 更新缓存、`$Recycle.Bin`、`D:\` 根下受保护目录）→ 交给用户在管理员终端执行：
  ```powershell
  Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile','-Command','Remove-Item <dir> -Recurse -Force'
  ```
- 只是"删不干净"→ 用 `robocopy /MIR` 先清空再删目录；
- 若为安全软件拦截 → 不要尝试绕过，改到可写路径（如 `E:` 下工作区）操作。

**判据**：`Test-Path <dir>` 返回 `False`，且父目录可正常写入。

**不要做**：修改 ACL 授予 Everyone 权限；关闭安全软件；反复重试同一删除命令。
