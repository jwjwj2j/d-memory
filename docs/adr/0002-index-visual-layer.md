# ADR 0002：INDEX 作为默认视觉层，legacy 保留为旧配置兼容层

- 状态：Accepted（2026-11-18；2026-11-19 修订 legacy 口径）
- 范围：v4.2 视觉体系 C 路线
- 相关：`REQUIREMENTS.md` R28；`IMPLEMENTATION.md` §13；`.scratch/index-visual-full/spec.md`

> 2026-11-19 修订：`legacy` 仅作为**旧配置兼容层**保留，不再提供 UI 回退入口；旧配置仍可读、可渲染，但用户不能在产品里切回 legacy。若未来恢复 UI 回退，另开 ADR/小票。

## 背景

生产前端已有五千余行样式，冷色 token、桌面阅读态、移动端终段都有较高优先级。直接替换 `:root` 或逐条改写旧规则，回退成本高，且容易把壁纸、聊天阅读态、移动抽屉一起改坏。

同时需要满足三个约束：

1. 新用户默认看到暖纸 INDEX，旧配置仍能无损读取，避免升级后白屏或丢设置。
2. 桌面要新增「对话 / 检索 / 洞察 / 设置」四视图导航，但不新增 `TabState.kind`。
3. 外观设置要扩到视觉、强调色、纸纹、密度、圆角、动效、壁纸七维，并兼容旧设置。

## 决策

- 采用**增量层**：旧 token 留在 `:root` 与 `[data-theme="light"]`，INDEX 规则只作用于 `html[data-visual="index"]`，并追加在 `styles.css` 末尾。
- 默认 `visual="index"`、`theme="system"`、`accent="verdigris"`、`paper="grain"`、`density="comfortable"`、`corners="sharp"`、`motion="full"`。
- 四视图复用既有 `dashboard / conversation / search / settings` 四种 `TabState.kind`；导航只负责切 tab，不新建第五种 kind。
- 非对话视图隐藏 `#tabs`；对话视图保留顶部标签条，继续承担多会话切换。
- 壁纸只在 INDEX 生效；legacy 渲染时不挂载壁纸层，也不提供入口。
- 设置归一保留未知字段，逐项校验后回落默认；不做破坏性重写。

## 后果

- `legacy` 仅作为旧配置兼容层：旧设置可以读、可以按旧 token 渲染；产品不提供切回入口。INDEX 规则不得泄漏到 legacy。
- 新增颜色只能写在含 `[data-theme` 的 token 选择器内，`npm run lint:css` 会继续拦截。
- 图表是 canvas，不随 CSS token 自动重绘；切换视觉/强调色/主题后必须调用 `refreshDashboard()`。
- 四视图只改变导航与面板可见性，不改变会话存储、检索、导出与同步链路。
- 未来若要做第二套完整视觉，需要重新评估「增量层」是否仍然成立，而不是继续往同一层堆选择器。
