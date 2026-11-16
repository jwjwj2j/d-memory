# E8 · 删除不等于释放空间

**症状**

删除 `src-tauri/target`（9.94 GB）后，磁盘可用空间只增加约 1.3 GB。

**根因**

1. 普通 `Remove-Item` 在 Windows 上按策略把文件移入**回收站**，目录项仍在 `$Recycle.Bin` 占用空间；
2. 不同删除 API 行为不一致：`Remove-Item` 走回收站，`robocopy /MIR` 与 `[IO.Directory]::Delete` 直接删除；
3. 之后即便手动清空回收站，也要等系统完成异步清理。

**正解**

- 需要立即释放空间时用"真删"路径：
  ```powershell
  robocopy <emptyDir> <target> /MIR /R:0 /W:0    # 先清内容
  Remove-Item <target> -Recurse -Force
  ```
- 报"已释放"前必须核对实际余量：
  ```powershell
  Get-PSDrive C,E | Select-Object Name, @{n='FreeGB';e={[math]::Round($_.Free/1GB,1)}}
  (Get-ChildItem 'E:\$Recycle.Bin' -Recurse -Force -ErrorAction SilentlyContinue |
    Measure-Object Length -Sum).Sum / 1GB
  ```
- 回收站只能由用户手动清空；agent 不得代为操作或请求恢复权限。

**判据**：`Get-PSDrive` 的 Free 增量与预期删除量相当（差异 < 10%）。

**关联**：§7 环境事实、§8 协作约定。
