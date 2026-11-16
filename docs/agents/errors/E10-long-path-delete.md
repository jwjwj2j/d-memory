# E10 · 超长路径删不掉

**症状**（原文）：

```
Remove-Item : 未能找到路径“...\ChannelDeserializer$deserialize$1.dex”的一部分。
```

目录明明存在，`Remove-Item -Recurse -Force` 却逐个文件报"找不到路径"。

**根因**

Gradle/Android 构建产物里有超过 `MAX_PATH`（260 字符）的深层路径。`Remove-Item` 不启用长路径支持时，只能操作截断后的路径，于是"找不到"。

**正解（两步，都要）**

```powershell
# 1) 用 robocopy 清空（它支持长路径，/MIR 会把目标变成空目录镜像）
robocopy "<emptyDir>" "<targetDir>" /MIR /R:0 /W:0 /NFL /NDL /NJH /NJS

# 2) 再删空目录树
Remove-Item "<targetDir>" -Recurse -Force
```

`<emptyDir>` 可以是 `%TEMP%\empty-dir`（需先 `New-Item -ItemType Directory`）。

**备选**（PowerShell 7+ / 已开启长路径策略）：

```powershell
Remove-Item '\\?\<absolute-path>' -Recurse -Force
```

**判据**：`Test-Path <targetDir>` 返回 `False`。

**预防**：Android 构建目录（`src-tauri\gen\android\...`、Gradle 缓存）不要放在层级过深的路径下；构建前把 `TMP` 指到浅路径。

**关联**：§3.2 配方（`TMP` 指向工作区 `.tmp\build-tmp`）。
