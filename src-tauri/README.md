# Tauri 2.0 桌面端

本目录是 Tauri 2.0 桌面端源码。构建需要 **Rust + MSVC C++ Build Tools + WebView2 Runtime**；
本机已通过 `cargo check`，但缺少 MSVC `link.exe`，尚不能链接出 exe。`tauri.conf.json` 故意把
`app.windows` 设为 `[]`，主窗口在 `src/lib.rs` 的 `setup()` 中显式创建，以便在创建
WebView2 前选择可写的数据目录（见下方“启动失败 os error 5”）。

## 前置条件

1. Rust stable（`rustup default stable`）
2. Visual Studio Build Tools 2022，勾选「使用 C++ 的桌面开发」（需提供 link.exe）
3. WebView2 Runtime（Windows 10/11 通常已内置）
4. Node.js 20+，先构建前端：

```powershell
npm run build:web
# 产物：dist-web/index.html
```

## 开发/构建

```powershell
cd src-tauri
cargo tauri dev
cargo tauri build
```

`tauri.conf.json` 的 `frontendDist` 指向 `../dist-web`，直接加载现有的单文件网页。

## 启动失败 `os error 5`（拒绝访问）

Tauri 2.12.5 的内部顺序是：**先按 `app.windows` 建窗口/WebView2，再执行 `.setup`**。
因此如果默认 WebView2 数据目录 `%LOCALAPPDATA%\com.deepseek.organizer`（或其中的
`EBWebView`）不可写、被旧进程占用或被安全软件拦截，会在 `.setup` 之前抛出：

```text
thread 'main' panicked at tauri-2.12.5\src\app.rs:1444:11:
Failed to setup app: 拒绝访问。 (os error 5)
```

本项目的处理方式：

- `tauri.conf.json` 的 `app.windows` 为空，主窗口改由 `src/lib.rs` 的 `setup()` 创建；
- `choose_webview_dir()` 先测试 `%LOCALAPPDATA%\com.deepseek.organizer\EBWebView` 是否
  可创建/可写；失败则回退到 `%TEMP%\deepseek-organizer-webview`；
- `app_data_dir()` 不可写时也回退到 `%TEMP%\deepseek-organizer-data`；
- 启动日志写入 `%LOCALAPPDATA%\DeepSeekOrganizerLogs\startup.log`，
  panic/backtrace 写入同目录 `panic.log`。

排查时先看日志：

```powershell
Get-Content "$env:LOCALAPPDATA\DeepSeekOrganizerLogs\startup.log"
Get-Content "$env:LOCALAPPDATA\DeepSeekOrganizerLogs\panic.log"
```

正常情况下应看到：

```text
=== deepseek-organizer start ===
webview data dir: C:\Users\<用户>\AppData\Local\com.deepseek.organizer\EBWebView
window created: main
starting companion server
setup complete
```

如果出现 `webview data dir not writable, fallback ...`，说明已自动回退，仍可启动；
可进一步检查 `%LOCALAPPDATA%\com.deepseek.organizer` 的 ACL/占用情况。

## 原生窗口与通知（1.10）

- 主窗口在 `src-tauri/src/lib.rs` 的 `WebviewWindowBuilder` 上设置 `.decorations(false)`，
  实现无边框；`tauri.conf.json` 的 `app.windows` 仍为空，避免在 `.setup()` 之前创建
  WebView2（这是修复 os error 5 的关键）。
- 前端顶栏的空白区域带 `data-tauri-drag-region`，可按住拖动窗口；右上角三个自绘按钮
  （最小化 / 最大化/还原 / 关闭）通过 `window.__TAURI__.window.getCurrentWindow()` 调用原生 API。
- 同步完成时调用 `@tauri-apps/plugin-notification` 弹出 Windows 原生通知；浏览器版
  自动隐藏窗口按钮并降级为 Web Notification。
- `src-tauri/capabilities/default.json` 已授予 `core:window:allow-start-dragging`、
  `allow-minimize`、`allow-toggle-maximize`、`allow-is-maximized`、`allow-close` 与
  `notification:default`。

## 反调试

- `WebviewWindowBuilder::devtools(false)` 关闭 WebView 开发者工具；F12/右键拦截由
  `src/web/tauri.ts` 完成。
- 前端 `src/web/tauri.ts` 在检测到 `window.__TAURI__` 后禁用右键菜单、F12、
  Ctrl+Shift+I/J/C、Ctrl+U；浏览器版不会禁用这些快捷键。
- 商业发布建议再用 `javascript-obfuscator` 处理构建产物，见
  `scripts/obfuscate-web.mjs`。

## 本地服务

`src-tauri/src/lib.rs` 在 `setup` 中启动 `127.0.0.1:34567` 的 HTTP 服务：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查 |
| GET | `/api/session` | 返回本次启动生成的 token（旧客户端兼容 key 字段） |
| POST | `/api/import` | 接收扩展明文 `conversations`（兼容旧加密 `iv/data`），写 `latest.json` |
| GET | `/api/latest` | 供网页版“一键同步”读取 |

`/api/import` 成功后通过 Tauri Event `companion-import` 通知前端；网页端在
`setupTauriBridge()` 里监听该事件并调用 `syncFromCompanion()`。

## 数据位置

- 业务数据：Tauri `app_data_dir()/latest.json`（默认 `%APPDATA%\com.deepseek.organizer`）；
- WebView2 缓存：默认 `%LOCALAPPDATA%\com.deepseek.organizer\EBWebView`，不可写时回退到
  `%TEMP%\deepseek-organizer-webview`；
- 启动/崩溃日志：`%LOCALAPPDATA%\DeepSeekOrganizerLogs\startup.log` 与 `panic.log`。

Rust 端只监听 `127.0.0.1`，不监听公网、不记录对话正文。
