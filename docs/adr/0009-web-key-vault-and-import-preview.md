# ADR 0009：Web 端 API Key 存独立加密仓，设置导入先预览再写入

- 状态：Accepted（2026-11-19）
- 范围：Web 端（非 Tauri）API Key 持久化；设置导入导出 v2
- 相关：`REQUIREMENTS.md` R32 / C16–C18；`GLOSSARY.md` 加密密钥仓 / 导入预览；票据 06；`.scratch/model-security-context/spec.md`

## 背景

旧方案把 Web 端 Key 放 `sessionStorage`，只保证不跨标签页长期落盘，但同源脚本仍可直接读到明文。新要求是升级到系统钥匙串或加密存储。

Web 端没有系统钥匙串 API；可选路径只有：

1. 继续 `sessionStorage`：实现简单，但明文可读，不满足新要求。
2. 用 Web Crypto 加密后写 `localStorage`：密文与主密钥同处一个可读存储，同源脚本可同时取走，等于没加密。
3. 用 IndexedDB 存 non-extractable `CryptoKey` + AES-GCM 密文：脚本能读到密文与密钥句柄，但不能导出密钥原文；这是浏览器里能做到的较高水位。
4. 做成原生端专属能力：Web 预览直接不可用，伤害面太大。

同时，设置导入需要跨版本兼容，且用户必须在写入前知道哪些字段会变、哪些 Key 会保留。

## 决策

- Web 端 Key 存**独立** IndexedDB `ai-memory-v4-secure`（v1，仓 `vault`）：
  - `master-key` 存 `crypto.subtle.generateKey({name:"AES-GCM",length:256}, false, ["encrypt","decrypt"])` 生成的 non-extractable `CryptoKey`；
  - `api-keys` 存 `{iv, cipher, updatedAt}`，明文只在内存中短暂存在。
- 旧 `sessionStorage["ai-memory-v4-api-keys"]` **只读一次**用于迁移；迁移成功后删除；无法加密落库时只保留本次会话内存，**不再回写明文**。
- 不碰 `db.ts`、`database.json`、Rust command；原生端继续使用加密 `config.json`。
- 密钥仓不进入备份、设置导出、手机同步；换设备后 Key 必须重填。
- 设置文件 schema 升到 v2：接受 v1/v2，拒绝 v3；v1 自动补齐模型参数默认值、外观与能力块。
- 导入前必须展示预览：新增/更新的 provider、变化字段、不导入项、保留 Key 数量、默认模型、主题、外观、能力开关；用户确认后才写入。
- Key 规则固定：设置文件不含 Key；同 provider id 保留本机 Key；新增 provider 的 Key 为空。

## 后果

- 同源脚本仍可读取 IndexedDB 中的密文与 `CryptoKey` 句柄，但无法导出密钥原文；这不是系统钥匙串，安全上限由浏览器决定。
- 浏览器不支持 `crypto.subtle` 或 IndexedDB 被禁用时，Key 只在本次页面会话有效，刷新即失效；这是有意的 fail-closed，不回退到明文。
- 旧 `sessionStorage` 明文会在首次启动迁移后被删除；若迁移失败也会删除，避免明文长期留存。
- E12 的「IndexedDB 不可用顶部报错」约束对话主库；密钥仓不可用不影响对话读写，只影响 Key 跨刷新保存，因此不阻塞主链路。
- 设置导入是少数需要确认框的写操作；其余设置仍即时生效、自动保存。
