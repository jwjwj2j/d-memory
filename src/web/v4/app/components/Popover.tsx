import React, { useEffect, useRef } from "react";

export type PopoverPlacement = "top-start" | "top-end" | "bottom-start" | "bottom-end";

export interface PopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: React.ReactNode;
  children: React.ReactNode;
  placement?: PopoverPlacement;
  className?: string;
  contentClassName?: string;
  closeOnEscape?: boolean;
  closeOnOutside?: boolean;
  ariaLabel?: string;
}

/**
 * 通用浮层 / 下拉菜单原语：
 * - 点击外部（pointerdown）自动关闭
 * - 按 Escape 键自动关闭
 * - 触发器直接渲染在容器内，由调用方控制 `onOpenChange(!open)`
 */
export function Popover({
  open,
  onOpenChange,
  trigger,
  children,
  placement = "bottom-start",
  className = "",
  contentClassName = "",
  closeOnEscape = true,
  closeOnOutside = true,
  ariaLabel,
}: PopoverProps): React.ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  useEffect(() => {
    if (!open || typeof document === "undefined") return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!closeOnOutside) return;
      const root = rootRef.current;
      if (root && !root.contains(event.target as Node)) {
        onOpenChangeRef.current(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (closeOnEscape && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onOpenChangeRef.current(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, closeOnOutside, closeOnEscape]);

  return (
    <div
      ref={rootRef}
      className={["ui-popover", className].filter(Boolean).join(" ")}
    >
      {trigger}
      {open && (
        <div
          className={[
            "ui-popover-content",
            `is-${placement}`,
            contentClassName,
          ]
            .filter(Boolean)
            .join(" ")}
          role="menu"
          aria-label={ariaLabel}
        >
          {children}
        </div>
      )}
    </div>
  );
}
