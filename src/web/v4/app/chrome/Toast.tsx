import React from "react";
import { useAppStore } from "../store/useAppStore";

export function Toast(): React.ReactElement | null {
  const toast = useAppStore((s) => s.toast);
  const dismissToast = useAppStore((s) => s.dismissToast);

  if (!toast) return null;

  return (
    <div
      id="toast"
      className={`toast is-visible is-${toast.tone}`}
      role="status"
      aria-live="polite"
    >
      <span className="toast-message">{toast.message}</span>
      {toast.onUndo && (
        <button
          type="button"
          className="toast-undo"
          onClick={() => {
            const fn = toast.onUndo;
            dismissToast();
            fn?.();
          }}
        >
          {toast.undoLabel ?? "撤销"}
        </button>
      )}
    </div>
  );
}
