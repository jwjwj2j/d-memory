/**
 * 已废弃：V3 单页入口。
 *
 * V4 起 `src/web/index.html` 只加载 `./v4/main.ts`，本文件不再被任何页面、
 * 脚本或测试引用（2026-10-29 全仓 grep 确认）。保留一个空壳是为了：
 * 1) 让 `git log` 还能找到 V3 实现的历史位置；
 * 2) 避免有人再把它当成有效入口去改。
 *
 * 需要回看旧实现：`git show HEAD~1:src/web/main.ts`（或对应 V3 提交）。
 * 如果要彻底删掉，直接 `git rm src/web/main.ts` 即可，无引用方。
 */
export {};
