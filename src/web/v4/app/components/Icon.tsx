import React from "react";
import { ICON_PATHS, type IconName } from "../../../icons";

export interface IconProps {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
  filled?: boolean;
  "aria-label"?: string;
  "aria-hidden"?: boolean;
}

/**
 * 统一 React 图标原语：复用 `src/web/icons.ts` 的内联 Lucide 路径，
 * 零外部依赖，支持 SSR 与离线单文件打包。
 */
export function Icon({
  name,
  size = 16,
  strokeWidth = 1.75,
  className = "",
  filled = false,
  "aria-label": ariaLabel,
  "aria-hidden": ariaHidden,
}: IconProps): React.ReactElement {
  const cls = ["icon", `icon-${name}`, className].filter(Boolean).join(" ");
  const isDecorative = ariaLabel ? false : (ariaHidden ?? true);

  return (
    <svg
      className={cls}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={ariaLabel ? "img" : undefined}
      aria-label={ariaLabel}
      aria-hidden={isDecorative || undefined}
      focusable="false"
      dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] }}
    />
  );
}
