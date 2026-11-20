# 需求确认文档对照报告（2026-11-20）

对照对象：`artifacts/human_plan.md`、`.scratch/borrow-round2/spec.md`、`.scratch/borrow-round3/spec.md`、两份调研报告。

基准文档：`REQUIREMENTS.md`、`GLOSSARY.md`、`AGENTS.md`、`docs/agents/domain.md`、`docs/agents/issue-tracker.md`、`docs/agents/project-memory.md`、`docs/adr/*`、`IMPLEMENTATION.md`、`DESIGN.md`、CSS/测试规范。

`CONTEXT.md` 在当前仓库不存在；按 `docs/agents/domain.md` 的规则静默处理，不视为缺失阻塞。

---

## 结论

共发现 3 处实质冲突、4 处术语/记录缺口，均已就地解决；没有遗留阻塞，可以提交。

---

## 冲突与处置

### 1. 搜索摘要缓存口径缺数据版本

- **冲突**：`REQUIREMENTS.md` R30 写「摘要缓存按 `query + 筛选签名` 隔离」；实现与需求确认文档都要求数据变化后标过期，缓存键还包含 `conversationRevision()`。
- **处置**：R30 改为 `query + 筛选签名 + 数据版本`，并写清数据版本取「对话条数 + 最大更新时间 + 消息总数」，只标过期、不自动重算。
- **代码**：`search-summary.ts`、`main.ts` 摘要缓存已按此实现。

### 2. E20 与「崩溃保留半截回答」冲突

- **冲突**：`REQUIREMENTS.md` E20 写「能力调用中途失败不落库半条消息」；R40/ADR 0021 允许普通对话流式生成保留半截正文。
- **处置**：新增 C25，明确 E20 只约束工具 / OCR / TTS / ASR 这类派生结果；普通对话保留半截回答时必须标 `streamState = interrupted` 并显示「上次生成已中断」，不得冒充成功。
- **代码**：`stream-recovery.ts`、`data.ts`、`chat-area.ts`、`composer.ts` 已按此实现。

### 3. `terminal` 与 `streamState` 语义可能混用

- **冲突**：ADR 0020 把 `terminal` 定义为模型结束原因；ADR 0021 新增本地持久化状态。若把 `interrupted` 塞进 `terminal`，会破坏终止分类。
- **处置**：新增 C26，明确 `terminal` 只放 `length / refusal / content_filter / empty`；`streamState` 只放 `streaming / interrupted`，两者不得合并。
- **代码**：`types.ts`、`chat-area.ts` 分别渲染，未混用。

### 4. 术语表缺新概念

- **缺口**：`GLOSSARY.md` 没有「引用追问」「流式草稿」「中断回答」「截断续写」「附件引用扫描」。
- **处置**：按现有格式补入五个词条，并给出 `_Avoid_` 同义词，避免后续文档漂移。

### 5. `IMPLEMENTATION.md` 的 v4.1 旧约束

- **表面冲突**：§1/§7 写 `data.ts / api.ts / types.ts` 禁止修改。
- **裁决**：该文件顶部已标注为 v4.1 历史施工单，且 `REQUIREMENTS.md` R29 / C19 与 v4.2 §12.4 明确允许可选字段扩展；本次只加可选字段，无破坏性 schema 变更。不修改历史正文，避免把施工记录改写成现状。
- **代码**：`streamState` 为可选字段；`database.json` 既有字段语义未变；未新增 Rust command。

### 6. ADR 0018「中断还原」的范围

- **表面冲突**：ADR 0018 写重说失败/中断要还原上一版，不留半截气泡；ADR 0021 允许普通发送保留半截回答。
- **裁决**：ADR 0018 只约束「重说」路径；普通发送按 R40/ADR 0021 保留并标中断。两条路径不共用状态机，无冲突。
- **代码**：`regenerateMessage` 仍走原还原逻辑；`continueMessage` 失败恢复续写前正文。

### 7. 测试与 CSS 规范

- **检查**：`npx tsc --noEmit` 干净；`npx vitest run` 69 文件 / 468 用例通过；`npm run lint:css` 通过（无新增 hex / `!important` / `linear-gradient`）。
- **结论**：无冲突。

---

## 仍有效的硬约束

- 不打包、不改版本号（`4.2.1`）。
- 不新增 Rust command，不做破坏性 schema 变更。
- 不把费用/价格统计加回来。
- 不回退到明文 Key 存储。
- 删除目录/清缓存前先列清单并等待确认。
