# ADR 0001：壁纸使用独立 IndexedDB，且只支持静态图片

- 状态：Accepted（2026-11-18）
- 范围：v4.2 静态壁纸个性化
- 相关：`REQUIREMENTS.md` R28 / R29 / C14 / C15；`IMPLEMENTATION.md` §12.5

## 背景

壁纸是一张用户图片，需要在本机长期保留，并在桌面与移动两个 shell 之间共用同一份设置。现有持久化有三条边界：

1. `database.json` 由 Rust 读写，只承载会话、附件索引与设置；附件 blob 在 `ai-memory-v4` 的 `conversation_attachments`。
2. `db.ts` 的 `ai-memory-v4` 已有 v3 schema；改它会牵动附件、同步、备份与迁移。
3. 壁纸不是对话数据，不参与检索、导出、手机同步；它只是本机外观偏好。

同时，壁纸只能是静态图片：项目 CSP 为 `media-src 'none'`，视频壁纸不可用；视频还会带来解码、首帧、播放队列与性能问题。

## 决策

- 壁纸图片存**独立** IndexedDB `ai-memory-wallpaper`，object store `wallpapers`，只保留一条自定义记录。
- `AppSettings.appearance.wallpaper` 只存 `mode / source / builtinId / imageId / veil`，不存 blob、base64 或 objectURL。
- `db.ts` 与 `database.json` 的既有 schema、字段语义、Rust command 全部不改。
- 只支持静态图片；不做视频、播放队列、自动轮播、WE 壁纸库、桌面壁纸同步。
- 壁纸不进入备份 zip、导出与手机同步；跨设备缺失时回落内置壁纸纹理。

## 后果

- 旧数据零迁移；壁纸库打不开或配额满时，只降级外观，不影响对话主链路。
- 替换壁纸必须显式删除旧记录，否则独立库会积累孤儿 blob。
- 用户换设备后壁纸不会跟过去；设置页与文档必须写明这是本机偏好，避免「备份能恢复壁纸」的错误预期。
- 未来若要做壁纸库或多图轮播，需要重新评估单条记录约束与清理策略，而不是直接扩这个库。
