# ADR 0014：来源信息直通到卡片，导出 JSON 内嵌原图并可回读

- 状态：Accepted（2026-11-20）
- 范围：`src/types.ts`、`src/core/deepseek-adapter.ts`、`src/core/official-export.ts`、`src/core/platform-adapters.ts`、`src/web/v4/{types.ts,export.ts,import.ts,attachment-inline.ts}`
- 相关：`docs/adr/0013-zip-import-images-and-structure.md`（导入侧的另一半）

## 背景

用户把「很多 bug」定性为**功能不完善**，要求从能力缺失这一层解决。盘点出四处缺口，其中三处属于「数据本来就带、链路上被丢掉」，一处是「导出件里根本没有可供回读的字节」：

1. **来源卡缺站点名/图标/摘要**。官方载荷每条来源带 `site_name`、`site_icon`、发布时间与摘要，`collectSources` 只留 `title`/`url`；`MessageSource` 类型也只有这两个字段。结果卡片只能显示首字，和官方「重叠 favicon」的样子差一截。
2. **工具摘要口径与来源卡自相矛盾**。`toolStepCounts` 只数步骤：真实载荷经常只给 `call_completed.sources`、没有独立 `read` 步骤，于是显示「0 次检索 · 2 个页面」，下面却摆着十几张来源卡。
3. **导入丢来源、丢只带附件的消息**。`parseGeneric` 只取 `content`，`if (!content) continue` 把「发图不说话」的消息整条丢掉；`sources`/`attachments` 完全不读。于是本工具导出的 JSON 再导入，图片消息和来源卡全没。
4. **导出再导入必丢原图**。JSON 导出只写 `attachments[].key`，而 key 指向导出设备自己的 IndexedDB 附件库。换设备/重装后 key 是死链接——和 0013 修的 ZIP 导入互为镜像。

## 决定

- **来源字段直通**：`MessageSource` 扩成和 `WebSource` 同形（`site`/`siteIcon`/`publishedAt`/`snippet`），两个解析器都按可用字段收集；`import.ts` 把 `sources` 原样带进 `UniversalMessage`。
- **兜底图标**：`sourceIconHtml` 在缺 `siteIcon` 时按域名拼 `https://cdn.deepseek.com/site-icons/<hostname>`（`fallbackSiteIcon`，只接受能 `new URL` 的地址）。404 仍由捕获阶段监听打 `is-missing` 露回首字。
- **摘要改用来源数**：`toolStepSummary(steps, sourceCount)` 的网页数 = `max(来源数, read 步骤数)`，检索次数取去重 query 数；渲染层传 `message.sources.length`，不改 `ToolStep` 结构。
- **导出 JSON 内嵌原图**：`buildJsonWithAttachments(conversation, load)` 从附件库取 blob，写成 `attachment.dataUrl`；单张超过 12MB 不内联（避免导出文件无上限膨胀）。取不到字节时保持原样。
- **导入解回并落库**：`storeInlineAttachments` 用 `decodeDataUrl` 解字节 → `putAttachment` → 换写成 `key`，并从记录里删掉 base64；`key` 缺失时用内容哈希生成 `inline/<hash>`，同一张图重复导入复用同一条。写入失败只丢这张图。
- **导出 Markdown/Word 补内容**：正文之外的思考过程、附件（名字·体积·原图是否随包）、来源都写进去，导出件可读可核。

## 代价与边界

- JSON 导出体积会随图片增长；上限 12MB/张，超过就不内联并在说明行标「原图未随导出包保存」。
- 内联是「单篇/批量 JSON」的能力；Markdown/Word 只写元数据，不带图。
- `content-visibility` 等渲染策略不受影响（见 0012）。

## 验证

- 单测：`tests/export-markdown.test.ts`、`tests/export-roundtrip.test.ts`、`tests/export-inline-images.test.ts`、`tests/inline-attachment-import.test.ts`、`tests/source-card.test.ts`、`tests/tool-timeline.test.ts`。
- e2e：`.scratch/ui-refine-2026-11/import-images.mjs` 增到 5 条（新增「JSON 内嵌图导入后真渲染」），5/5；`ui-sweep.mjs` 32/32（`sources-icons` 断言改为 14 张卡都出 `<img>`）。
- 全量 `npx vitest run` 55 文件 / 364 用例；`npx tsc --noEmit` 干净；`npm run lint:css` 通过。
