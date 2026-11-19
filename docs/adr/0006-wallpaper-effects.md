# ADR 0006：壁纸效果参数只做本地渲染，不扩壁纸库

- 状态：Superseded by ADR 0007（2026-11-18）
- 范围：v4.3 壁纸效果与设置分层
- 相关：ADR 0001、ADR 0007；`src/web/v4/wallpaper.ts`、`components/wallpaper-settings.ts`

## 背景

壁纸此前只有模式、来源与一层遮罩（veil）。用户要求能调背景模糊度、亮度、雾层和放大，同时保持 ADR 0001 的两条边界：壁纸图仍存独立 IndexedDB、只支持静态图片。

可选的实现有两条：一是把效果烘焙成新图片再存库；二是只存参数，在渲染层用 CSS 变量实时应用。前者会破坏“单条记录、换图即替换”的约束，也会让每次拖滑块都重新解码大图；后者只影响 `#wallpaper-layer`，不触碰图片本身。

## 决策

- `WallpaperSettings` 增加 `blur`（0–24 px）、`brightness`（60–120%）、`scale`（100–110%），与既有 `veil` 一起持久化在设置 JSON 中。
- 参数只由 `normalizeWallpaperSettings` 钳制并补默认；旧设置缺字段时回默认，不迁移、不改壁纸库 schema。
- 运行时把 `--wallpaper-blur / --wallpaper-brightness / --wallpaper-scale` 写到 `#wallpaper-layer`；拖动滑块只改变量，不重新读取或解码图片。
- `mode=off/native` 时效果变量回中性值；「恢复壁纸默认」只重置效果，保留用户已上传的图片。
- 不做播放队列、视频壁纸、WE 壁纸库或把效果烘焙进图片。该边界已由 ADR 0007 扩展：播放队列与多图图库成为外观子系统的一部分，视频与 WE 仍排除。

## 后果

- 旧数据零迁移；保存设置即可跨重启保留效果。
- 模糊和亮度由 GPU 合成，不占用额外壁纸存储；大图拖动滑块不会触发 IndexedDB 读取。
- `scale` 默认 100%，模糊后四边可能露出极窄的底色，用户可用「安全放大」自行补偿；不默认放大是为了不改变原始构图。
