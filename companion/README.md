# 桌面中转服务（Companion Bridge）

这是一个**零依赖 Node.js 回环服务**，实现与 Tauri 客户端相同的本地通信协议，供当前版本直接运行：

- 只监听 `127.0.0.1:34567`，不暴露局域网；
- 不记录对话正文到日志，只把加密请求解密后保存到 `companion/data/`；
- 网页版和扩展都通过它完成“扩展 → 桌面 → 网页”的数据流。

## 启动

```bat
start-bridge.bat
```

或：

```bash
node companion/server.mjs
```

启动后：

- 浏览器扩展 Popup 只有一个「读取并发送」按钮，点击后全量读取并 AES 加密发送；
- 扩展在 AI 回复完成、DOM 稳定 3 秒后自动静默增量同步当前会话；
- 网页版顶栏出现“桌面客户端已连接”，点击「⇅ 同步」把最新数据作为新来源导入。

## 协议

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 存活检查 |
| GET | `/api/session` | 返回一次性会话 `token` 和 AES-256-GCM `key`（base64） |
| POST | `/api/import` | 扩展发送 `{ token, fileName, iv, data }`，`data` 是 AES-GCM 密文（base64） |
| GET | `/api/latest` | 网页版读取最近一次导入 |

AES-GCM 的 IV 为 12 字节，密文尾部 16 字节为 auth tag；密钥只在当前进程内存中，重启服务后旧密文无法再解。

## Tauri 封装

构建机当前没有 MSVC C++ 构建链，因此本轮没有产出 `.msi`/`.exe`。完整的 Tauri 2.0
源码已放在 `src-tauri/`：Rust 原生 HTTP 服务、AES-256-GCM 解密、`companion-import`
事件都已实现；安装 Rust + Visual Studio Build Tools 后执行：

```powershell
cd src-tauri
cargo tauri build
```

详见 `src-tauri/README.md` 与 `companion/TAURI.md`。Node 服务与 Tauri 版协议一致，
`/api/session`、`/api/import`、`/api/latest` 保持不变。

## 安全边界

- 服务没有鉴权以外的远程防护，**不要改成监听 0.0.0.0**；
- `/api/latest` 只适合本机网页读取；
- 商用发布前建议把 CORS 收紧到扩展 ID 与 `127.0.0.1` 页面，并给 `/api/latest` 也加上会话令牌校验。
