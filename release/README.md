# AI 记忆中枢 · V4.0 发布物

- `AI-Memory-Center-4.0.0-windows-x64-portable.exe`：免安装便携版。
- `AI-Memory-Center-4.0.0-windows-x64-setup.exe`：NSIS 安装版。
- `SHA256SUMS.txt`：两份 Windows 产物的 SHA-256。

## 说明

- V4 是桌面端 IDE 单页：本地 IndexedDB 记忆库、API 对话、无感上下文继承、标签页、洞察。
- 不再启动 Chrome 扩展 companion HTTP 服务（无 34567 端口）。
- 旧版 Android 1.13 移动 UI 不属于本发布包；V4 的移动端适配尚未作为本次桌面交付内容。
- 安装包未做 Authenticode 商业证书签名，Windows SmartScreen 可能提示；请核对 SHA-256。

构建：`CARGO_TARGET_DIR=E:\t npm run tauri build -- --bundles nsis`（短 target 目录规避 Windows 长路径/ring 编译问题）。
