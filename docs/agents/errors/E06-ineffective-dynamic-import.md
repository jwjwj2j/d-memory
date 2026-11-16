# E6 · 动态 import 被静默架空

**症状**（构建告警原文）：

```
INEFFECTIVE_DYNAMIC_IMPORT: jszip is dynamically imported by export.ts
but also statically imported by dataset.ts
```

拆包后首屏体积没有下降，或者只下降了预期的 70%。

**根因**

Rollup/Vite 只能把"完全动态"的模块拆成独立 chunk。只要**同一模块**还有任何一处顶层静态 `import`，它就会被内联进首屏 chunk，动态 import 退化为普通引用。

**正解**

1. 打包后**逐条读** `INEFFECTIVE_DYNAMIC_IMPORT` 告警，不要只看 "build success"；
2. 顺着告警里的两个文件名（`export.ts` 静态引用方、`dataset.ts` 静态引用方）找到静态引用点；
3. 把静态引用也改成 `await import(...)`，或用 `type`-only import（类型引用不会进 bundle）；
4. 重跑构建，确认告警消失且产物里出现对应 chunk。

**当前状态**

| 模块 | 状态 |
|---|---|
| ECharts / wordcloud | 已拆分（632KB 独立 chunk） |
| docx | 已拆分 |
| QRCode | 已拆分 |
| `jszip` | **未拆**——被 `src/web/dataset.ts` 静态引用 |

**判据**：构建日志无该告警；`dist-tauri/assets/` 下出现目标 chunk；首屏 HTML 体积下降。

**关联**：§6.4 已知缺口、§2 第 3 条（两条产物链）。
