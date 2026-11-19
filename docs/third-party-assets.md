# 第三方素材与参考实现

## 内置壁纸

`src/web/assets/wallpapers/` 下的 10 张内置壁纸来自 Unsplash，按 Unsplash License 使用；逐张照片 id 与文件对应关系见同目录 `ATTRIBUTION.md`。

- 来源：<https://unsplash.com>
- 许可：<https://unsplash.com/license>
- 处理：长边压到 1600 px、WebP q64 作为壁纸；缩略图 400 px 宽、WebP q75 作为设置页网格；不带运行时远程请求。
- 当前 full-01…full-10 合计 1,243,064 bytes，用于控制单文件产物体积。

## 参考实现

外观子系统的分档表面、双雾层补偿、播放队列、拖拽排序与标题区快捷开关参考了：

- 仓库：`dsh-wallpaper-bg`（本地路径 `E:\anzhuang\dsh-wallpaper-bg-main\dsh-wallpaper-bg-main`，版本 0.5.20）
- 许可：MIT License，Copyright (c) 2026 dsh-wallpaper-bg contributors

复刻范围只包含外观与壁纸体验；视频壁纸与 WE 壁纸库未引入，也没有复制其运行时或网络请求逻辑。
