# ADR 0020：非正常结束的回合用可选 `terminal` 字段解释

- 状态：已采纳
- 日期：2026-11-20

## 背景

`api.ts` 原来只把 `stop` / `length` 认作结束，空答复会被写成「（模型没有返回内容）」并当成成功回合落库。`refusal`、`content_filter`、无名 SSE error 没有分支，用户看到的是「突然结束」或「模型没说话」，无法判断是拒答、过滤、截断还是服务端错误。

## 决策

1. `UniversalMessage` 增加可选字段 `terminal?: "length" | "refusal" | "content_filter" | "empty"`；旧记录没有该字段时行为不变。
2. `parseStreamEvent` 保留原始 `finishReason`，并把顶层 `stop_reason` 与 Anthropic 的 `end_turn` / `max_tokens` 归一；顶层 `error.message` 作为 `errorMessage` 上抛，不再静默忽略。
3. `streamChat` 遇到无名错误帧抛 `ApiError(0, 原始文字)`，不产生成功块。
4. 空正文不再写占位句：有思考时保留思考，正文为空，`terminal = empty`；`refusal` / `content_filter` / `length` 优先于空答复。
5. `chat-area` 在正文下方渲染一行尾部提示；正常有正文的 `stop` 不渲染。

## 代价

- 消息 JSON 多一个可选字段，导入/导出与旧数据不受影响。
- 重说路径的空回答只提示并保留上一版，不写入新候选。

## 验证

- `tests/stream-terminal.test.ts`：结束原因归一、无名错误帧、空答复映射、402/400 文案。
- `npx tsc --noEmit` 干净；`npx vitest run` 69 文件 / 468 用例通过。
- CDP：空答复与 `length` 尾部提示均通过；截断续写按 ADR 0021，不改变本 ADR 的终止分类。
