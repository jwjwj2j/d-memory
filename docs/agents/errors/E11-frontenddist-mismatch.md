# E11 · CI 的 `frontendDist` 与构建脚本指向不同产物目录

**症状**（原文）

```text
error: proc macro panicked
   --> src/lib.rs:514:14
514 |         .run(tauri::generate_context!());
    |              ^^^^^^^^^^^^^^^^^^^^^^^^^^^
    = help: message: The `frontendDist` configuration is set to `"../dist-tauri"` but this path doesn't exist

error: could not compile `deepseek-organizer` (lib) due to 1 previous error
```

- 只在 CI 的 `rust` job 出现；本地 `cargo check` 正常（因为本地存在 `dist-tauri`）；
- 同一工作流的 `web` job 正常。

**触发条件**

- `src-tauri/tauri.conf.json` 的 `build.frontendDist` 指向 `../dist-tauri`；
- CI 在 `cargo check` 之前只构建了 `dist-web`；
- `dist-tauri` 被 `.gitignore` 排除，干净 checkout 里不存在。

**根因**

`tauri-build` 在编译期展开 `generate_context!` 时会校验 `frontendDist` 路径是否存在。CI 脚本构建的是"单文件网页"那条链（`build:web`），而桌面/安卓配置用的是"多文件"那条链（`build:tauri-web`）——这是 E9「两条产物链」在 CI 里的另一种表现：不是改了没双验，而是**配置与脚本各说各话**。

**正解**

```yaml
- run: npm ci
- run: npm run build:tauri-web        # 产 dist-tauri，与 frontendDist 字面一致
- run: cargo check --manifest-path src-tauri/Cargo.toml
```

`beforeBuildCommand` 只在 `tauri build` 时生效，`cargo check` 不会触发它，必须在 CI 里显式构建。

**试过无效的做法**

| 做法 | 结果 | 为什么无效 |
|---|---|---|
| `mkdir dist-tauri` 造空目录 | `cargo check` 能过 | 空目录只骗过存在性校验，后续真实打包会得到空前端 |
| 把 `frontendDist` 改回 `../dist-web` | 能过 | 桌面/安卓会拿到单文件 HTML，与双产物链设计冲突 |
| 跳过 `cargo check` | 能过 | 失去 Rust 侧编译校验，等于删掉检查 |

**验证判据**

- `rust` job 退出码 `0`；
- CI 日志中不再出现 `frontendDist ... doesn't exist`；
- 构建产物目录名与 `frontendDist` 的字面值一致（`dist-tauri` 对 `../dist-tauri`）。

**预防**

把"CI 构建哪条链"与 `frontendDist` 写在同一个注释块里；改 `frontendDist`、改构建脚本、改产物目录名时，三处一起改。CI 里可加一条断言：`frontendDist` 路径在构建后必须存在。

**关联**

E9、`docs/agents/project-memory.md` §2 第 3 条（两条产物链独立）、§3.3（完成判据）。
