# Tauri 2.0 封装（源码已提供，未编译验证）

当前构建机没有 MSVC C++ 构建链，所以没有产出 `.msi`/`.exe`。完整的 Tauri 2.0
工程在仓库 `src-tauri/`：

- `tauri.conf.json`：加载 `../dist-web` 单文件网页，关闭 devtools；
- `src/lib.rs`：Rust 原生 HTTP 服务监听 `127.0.0.1:34567`，AES-256-GCM 解密，
  写入 `app_data_dir/latest.json`，并 emit `companion-import` 事件；
- `capabilities/default.json`：Tauri v2 权限声明。

安装 Rust stable + Visual Studio Build Tools（C++ 桌面开发）后：

```powershell
npm run build:web
cd src-tauri
cargo tauri dev
cargo tauri build
```

## 与 Node 中转的关系

`companion/server.mjs` 是零依赖 Node 同协议实现，方便未安装 Rust 的机器直接运行：

```powershell
start-bridge.bat
```

两者都提供：

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 存活检查 |
| GET | `/api/session` | 会话 token + AES-256-GCM key |
| POST | `/api/import` | 扩展发来的 `{ token, fileName, iv, data }` |
| GET | `/api/latest` | 网页版读取最近一次导入 |

扩展和网页只认 `http://127.0.0.1:34567`，不关心本地进程是 Node 还是 Tauri。
Tauri 版额外把导入事件推给 WebView，网页 `setupTauriBridge()` 收到后自动同步，
不需要用户再点「同步」。

## 安全边界

- 只监听 `127.0.0.1`，不监听公网；
- `/api/session` 返回的 key 仅用于本机加密传输，Tauri 进程不落盘明文 key；
- 不记录对话正文日志；
- Tauri 窗口 `devtools: false`，前端 `tauri.ts` 额外禁用右键/F12。
