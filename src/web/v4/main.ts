import "./styles/liquid-glass.css";
import "./styles/features.css";
import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";

window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  console.error(
    "[unhandledrejection]",
    reason?.message ?? reason?.toString?.() ?? reason,
    reason?.stack ?? "",
  );
});

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    React.createElement(React.StrictMode, null, React.createElement(App)),
  );
} else {
  console.error("[boot] #root 挂载节点缺失");
  document.getElementById("boot-skeleton")?.classList.add("hidden");
}
