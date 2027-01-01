import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { IconName } from "../../../icons";
import { Icon } from "./Icon";

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: IconName;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}

export interface ContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
  ariaLabel?: string;
  className?: string;
}

const VIEWPORT_PADDING = 8;

function clampPosition(
  x: number,
  y: number,
  width: number,
  height: number,
): { left: number; top: number } {
  if (typeof window === "undefined") {
    return { left: Math.max(VIEWPORT_PADDING, x), top: Math.max(VIEWPORT_PADDING, y) };
  }
  const maxLeft = Math.max(VIEWPORT_PADDING, window.innerWidth - width - VIEWPORT_PADDING);
  const maxTop = Math.max(VIEWPORT_PADDING, window.innerHeight - height - VIEWPORT_PADDING);
  return {
    left: Math.min(Math.max(VIEWPORT_PADDING, x), maxLeft),
    top: Math.min(Math.max(VIEWPORT_PADDING, y), maxTop),
  };
}

/**
 * Liquid Glass 右键上下文菜单：
 * - 自动限制在视口安全区域内
 * - 外部 pointerdown / Escape / 滚动 / 窗口尺寸变化自动关闭
 * - 支持上下方向键与 Enter 键盘操作
 */
export function ContextMenu({
  open,
  x,
  y,
  items,
  onClose,
  ariaLabel = "上下文菜单",
  className = "",
}: ContextMenuProps): React.ReactElement | null {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [pos, setPos] = useState<{ left: number; top: number }>(() =>
    clampPosition(x, y, 200, items.length * 36 + 12),
  );

  useLayoutEffect(() => {
    if (!open || typeof window === "undefined") return;
    const rect = menuRef.current?.getBoundingClientRect();
    const width = rect?.width || 200;
    const height = rect?.height || items.length * 36 + 12;
    setPos(clampPosition(x, y, width, height));
  }, [open, x, y, items.length]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;

    const firstEnabled = menuRef.current?.querySelector<HTMLButtonElement>(
      "button.ui-context-menu-item:not(:disabled)",
    );
    firstEnabled?.focus();

    const handlePointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onCloseRef.current();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const buttons = Array.from(
          menuRef.current?.querySelectorAll<HTMLButtonElement>(
            "button.ui-context-menu-item:not(:disabled)",
          ) ?? [],
        );
        if (buttons.length === 0) return;
        event.preventDefault();
        const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const delta = event.key === "ArrowDown" ? 1 : -1;
        const nextIndex =
          currentIndex === -1
            ? delta > 0
              ? 0
              : buttons.length - 1
            : (currentIndex + delta + buttons.length) % buttons.length;
        buttons[nextIndex].focus();
      }
    };

    const handleDismiss = () => onCloseRef.current();

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("scroll", handleDismiss, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("scroll", handleDismiss, true);
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      ref={menuRef}
      className={["ui-context-menu", className].filter(Boolean).join(" ")}
      role="menu"
      aria-label={ariaLabel}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {items.map((item) => (
        <React.Fragment key={item.id}>
          {item.dividerBefore && <div className="ui-context-menu-divider" role="separator" />}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className={[
              "ui-context-menu-item",
              item.danger ? "is-danger" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onClick={() => {
              if (item.disabled) return;
              onClose();
              item.onSelect();
            }}
          >
            {item.icon && (
              <span className="ui-context-menu-icon" aria-hidden="true">
                <Icon name={item.icon} size={15} />
              </span>
            )}
            <span className="ui-context-menu-label">{item.label}</span>
            {item.shortcut && <kbd className="ui-context-menu-shortcut">{item.shortcut}</kbd>}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}
