import React, { useEffect, useId, useRef } from "react";
import { Icon } from "./Icon";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  size?: "sm" | "md" | "lg" | "wide";
  className?: string;
  bodyClassName?: string;
  footer?: React.ReactNode;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  showCloseButton?: boolean;
  ariaLabel?: string;
  children: React.ReactNode;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

/**
 * Liquid Glass 模态框原语：
 * - 遮罩点击关闭 & Escape 关闭
 * - role="dialog" / aria-modal="true" / aria-labelledby
 * - 基础焦点陷阱（Tab 循环并记忆/恢复打开前焦点）
 * - 统一 header / body / footer 插槽与 <Icon name="x" /> 关闭按钮
 */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  size = "md",
  className = "",
  bodyClassName = "",
  footer,
  closeOnBackdrop = true,
  closeOnEscape = true,
  showCloseButton = true,
  ariaLabel,
  children,
}: ModalProps): React.ReactElement | null {
  const titleId = useId();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open || typeof document === "undefined") return;

    const prevActive = document.activeElement as HTMLElement | null;
    const card = cardRef.current;

    const focusTimer = window.setTimeout(() => {
      if (!card) return;
      if (card.contains(document.activeElement)) return;
      const auto = card.querySelector<HTMLElement>("[autofocus]");
      const first = auto ?? card.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ?? card;
      first.focus();
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && closeOnEscape) {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key === "Tab" && card) {
        const focusables = Array.from(
          card.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (focusables.length === 0) {
          event.preventDefault();
          card.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const current = document.activeElement as HTMLElement | null;
        if (event.shiftKey) {
          if (!current || current === first || !card.contains(current)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!current || current === last || !card.contains(current)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", handleKeyDown, true);
      if (prevActive && typeof prevActive.focus === "function" && prevActive.isConnected) {
        prevActive.focus();
      }
    };
  }, [open, closeOnEscape]);

  if (!open) return null;

  const hasHeader = Boolean(title || subtitle || showCloseButton);
  const cardClasses = [
    "modal-card",
    "ui-modal-card",
    `is-size-${size}`,
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className="modal-overlay ui-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={title ? undefined : ariaLabel}
      aria-labelledby={title ? titleId : undefined}
      onClick={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={cardRef}
        className={cardClasses}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        {hasHeader && (
          <div className="modal-head ui-modal-head">
            <div className="ui-modal-titles">
              {title && (
                <h2 id={titleId} className="ui-modal-title">
                  {title}
                </h2>
              )}
              {subtitle && <p className="ui-modal-subtitle">{subtitle}</p>}
            </div>
            {showCloseButton && (
              <button
                type="button"
                className="modal-close ui-modal-close"
                aria-label="关闭弹窗"
                title="关闭（ESC）"
                onClick={onClose}
              >
                <Icon name="x" size={16} />
              </button>
            )}
          </div>
        )}

        <div className={["modal-body", "ui-modal-body", bodyClassName].filter(Boolean).join(" ")}>
          {children}
        </div>

        {footer && <div className="modal-foot ui-modal-foot">{footer}</div>}
      </div>
    </div>
  );
}
