# ADR 0013：ZIP 导入同时认 mapping 与 fragments，图片按 path → name → fileId 定位

- 状态：Accepted（2026-11-20）
- 范围：`src/web/dataset.ts`（ZIP 导入）、`src/core/official-export.ts`、`src/core/deepseek-adapter.ts`、`src/types.ts`
- 相关：`src/web/v4/import.ts`（写附件库）、`src/web/v4/components/chat-area.ts`（渲染）

## 背景

用户在移动端导入 DeepSeek 官方 ZIP 后，带图的对话看不见。排查出三处独立原因：

1. **ZIP 分片会话只认 `messages`/`chat_messages`**。官网「导出我的数据」是 `mapping` 树，ZIP 分片 `chat_sessions/<id>.json` 沿用了同一结构；`importDeepSeekZip` 里只调 `normalizeHistoryRecord`，拿不到 `messages` 就返回 null，整条会话计入 `skipped` 被静默丢弃。带图对话往往正是这类。
2. **`mapping` 解析器丢掉了附件定位信息**。`official-export.ts` 的 `collectAttachments` 只保留 `name`/`size`，把 `export_path`、`file_id`、`file_type` 全丢了；而 `deepseek-adapter.ts` 是保留 `export_path` 的。于是同一份包换个结构，图片原图就提不出来。
3. **移动端首页列表不随数据刷新**。`reloadConversations()` 只重绘桌面侧栏；移动端首页是另一套列表（`renderMobileHome`），导入完成后仍是旧列表，要切页或重启才看得到，用户只会判断「导入失败」。

## 决策

- ZIP 里的单条会话：先按 `messages`/`chat_messages` 归一化，失败且根节点有 `mapping` 时改用 `parseMappingConversation`（`official-export.ts` 导出）解析整棵活动分支。
- 附件定位信息一律保留到 `MessageAttachment`：`path`（export_path/path/file_path）、`fileId`（file_id/id）、`mime`（file_type/mime，`image/*` 同时置 `kind: "image"`）。
- 提取原图时按三种线索依次找包内条目：`path` → 原文件名 → `fileId`（`<fileId>.png` 或 `<fileId>` 本身）。图片判定不再依赖扩展名，`kind`/`mime` 说了算。
- `reloadConversations(render=true)` 在移动壳下补一次 `renderMobileHome()`。
- `setMobileView` 负责隐藏不属于当前视图的二级页（`#mobile-insights`、`#mobile-settings`）：从列表点开对话走的是 `setActiveTab → setMobileView("conversation")`，不能指望 `closeMobileInsights` 被调用。

## 后果

- 两种导出结构（`mapping` / `fragments`）现在都能导入，带图对话不再整条消失。
- 只要包里有原图，且 name 或 fileId 任一能对上包内文件名，图片就能显示；都不对上时仍退化为「原图未随导出包导入」的只读卡片（不静默失败）。
- 移动端导入完成即可在首页看到新对话，点开不再出现「对话浮在统计页上」的串页。
- 局限：包内文件既无扩展名、file_type 又不写 `image/*`、fileId 与文件名也对不上时无法识别为图片；这属于导出侧信息缺失，只能在界面上明确提示。

## 验证

- `tests/import-zip-images.test.ts`：mapping 结构能解析、按 export_path 取图、按 fileId 取图、无扩展名但 `file_type=image/png` 取图（3 条）。
- `.scratch/ui-refine-2026-11/import-images.mjs`：390×844 移动壳里真实走 `#file-input` 导入 zip，断言两条对话出现在首页、图片是 `blob:` 且 `naturalWidth>0`、无「原图未随导出包导入」、`mobileView=conversation` 时统计页已隐藏（4 条）。
