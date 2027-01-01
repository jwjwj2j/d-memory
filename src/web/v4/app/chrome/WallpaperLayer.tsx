import React from "react";

/**
 * 壁纸层：纯装饰、不接收事件；垫在 #app 之下。
 * 保持与 wallpaper.ts 所需的 DOM 契约完全一致（#wallpaper-layer + data-wallpaper-frame="a|b" + .wallpaper-veil）。
 */
export function WallpaperLayer(): React.ReactElement {
  return (
    <div id="wallpaper-layer" aria-hidden="true">
      <div className="wallpaper-frame" data-wallpaper-frame="a" />
      <div className="wallpaper-frame" data-wallpaper-frame="b" />
      <div className="wallpaper-veil" />
    </div>
  );
}
