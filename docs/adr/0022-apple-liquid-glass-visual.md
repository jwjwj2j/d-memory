# ADR 0022：以 Apple Liquid Glass 取代 INDEX / legacy 作为唯一视觉体系

- 状态：Accepted（2026-12-27）
- 范围：v4.3 视觉重构与历史样式层清理
- 替代：ADR 0002（`index` / `legacy` 双轨制）

## 背景

`styles.css` 经过星辰/冬季、桌面阅读态、移动豆包终段、INDEX 增量层与壁纸补丁五轮叠加，已膨胀到 8,000+ 行，维护困难且旧 `starry` / `legacy` 层存在 WCAG 对比度隐患与冗余死代码。同时用户明确要求转向更通透的 Apple 液态玻璃（Liquid Glass）视觉体验，并直接替换默认视觉、清理旧层。

## 决策

1. **单一视觉体系**：`VisualSystem` 收敛为 `"apple"`；旧设置里的 `"index"` 与 `"legacy"` 在 `normalizeSettings` 自动无损迁移至 `"apple"`。
2. **通透液态玻璃材质**：
   - 在 `:root` 与 `[data-theme="light"]` 中统一定义完整的 Liquid Glass 语义 Token（`--glass-surface`、`--glass-sidebar`、`--glass-composer`、`--glass-border`、`--glass-specular`、`--glass-blur`、`--glass-saturate`、`--ease-spring`）。
   - 桌面端在侧栏、Unified Toolbar、悬浮 Composer、弹窗、Toast 与阅读卡片启用高饱和毛玻璃与高光内描边；移动端仅在顶栏、悬浮底栏与弹窗启用 `backdrop-filter`，滚动列表内卡片走轻通透纯色以保障 Android WebView 帧率。
3. **样式模块化与硬约束守卫**：
   - 删除 `styles.css` 中已废弃的 `html[data-visual="index"]` 与 `html[data-visual="legacy"]` 整块规则。
   - 新增 `src/web/v4/styles/liquid-glass.css` 与 `src/web/v4/styles/features.css`，纳入 `scripts/css-lint.mjs` 同样执行零 `!important`、零 `linear-gradient`、Token 块外零硬编码 hex 检查。
4. **对比度兜底**：暗色与亮色所有正文、次级文字、弱文字（`--text-muted` / `--text-meta`）、链接与用户气泡文字对比度均 ≥ 4.5:1。

## 后果

- 历史 `index` 的暖纸点阵与 `01/02` 编号印章全面退场，整体回归通透现代的 Apple 原生产品语言。
- 壁纸三态（关闭/轻透/原生）与液态玻璃变量协同，无需再维护 `data-visual="index"` 重复优先级补丁。
