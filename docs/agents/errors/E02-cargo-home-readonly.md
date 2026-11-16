# E2 · `tauri-plugin` 建不出 `.tauri`（Android 专属）

**症状**（原文）：

```
tauri-plugin: failed to create .tauri directory: 拒绝访问。 (os error 5)
```

出现在 `tauri-plugin-fs` 等插件的 build script 阶段，桌面端构建不会触发。

**根因**

Tauri 的移动端插件在 **crate 源码目录**（位于 `CARGO_HOME/registry/src/...` 下）创建 `.tauri` 配置目录。本机 `CARGO_HOME` 在 `D:\Program Files\.cargo`，对当前账户只读——直接在目标目录 `mkdir` 也是 Access Denied，与沙箱、提权都无关。

**正解**

把 Cargo Home 复制到可写位置，构建时指过去：

```powershell
robocopy "D:\Program Files\.cargo" "<repo>\.tmp\cargo-home" /E    # 仅首次，约 0.9GB
$env:CARGO_HOME        = "<repo>\.tmp\cargo-home"
$env:CARGO_NET_OFFLINE = "true"
```

**为什么必须离线标志**

复制后的 registry 索引可用，但 cargo 默认仍会尝试更新；`CARGO_NET_OFFLINE=true` 避免把时间耗在网络探测上。

**判据**

- `npx tauri android build --apk --target aarch64` 越过 build script 阶段进入编译；
- 产物出现在 `src-tauri\gen\android\app\build\outputs\apk\universal\release\`。

**不要做**：给 `Program Files\.cargo` 加 Everyone 写权限（扩大攻击面，且会被后续安装覆盖）；也不要删除该目录。

**关联**：§3.2 配方、§7 环境事实。
