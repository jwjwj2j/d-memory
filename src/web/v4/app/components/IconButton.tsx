import React from "react";
import type { IconName } from "../../../icons";
import { Icon } from "./Icon";

export interface IconButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: IconName;
  label: string;
  size?: "sm" | "md" | "lg";
  iconSize?: number;
  strokeWidth?: number;
  variant?: "ghost" | "subtle" | "danger";
  active?: boolean;
  filled?: boolean;
}

const DEFAULT_ICON_SIZE: Record<NonNullable<IconButtonProps["size"]>, number> = {
  sm: 14,
  md: 16,
  lg: 18,
};

/**
 * 统一的无障碍图标按钮原语，确保所有图标操作都带有 aria-label 与一致触控尺寸。
 */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(
    {
      icon,
      label,
      size = "md",
      iconSize,
      strokeWidth = 1.75,
      variant = "ghost",
      active = false,
      filled = false,
      className = "",
      type = "button",
      title,
      ...rest
    },
    ref,
  ) {
    const cls = [
      "ui-icon-btn",
      `is-${size}`,
      `is-${variant}`,
      active ? "is-active" : "",
      className,
    ]
      .filter(Boolean)
      .join(" ");

    return (
      <button
        ref={ref}
        type={type}
        className={cls}
        aria-label={label}
        title={title ?? label}
        {...rest}
      >
        <Icon
          name={icon}
          size={iconSize ?? DEFAULT_ICON_SIZE[size]}
          strokeWidth={strokeWidth}
          filled={filled}
        />
      </button>
    );
  },
);
