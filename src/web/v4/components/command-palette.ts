import { escapeHtml } from "../../html";
import {
  PALETTE_GROUP_LABELS,
  buildPaletteItems,
  filterPaletteItems,
  type CommandPaletteItem,
  type PaletteDataSource,
  type PaletteItemGroup,
} from "../command-palette";

export interface CommandPaletteHost {
  getDataSource(): PaletteDataSource;
  onExecute(item: CommandPaletteItem): void;
}

export interface CommandPaletteApi {
  open(): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
  bind(): void;
}

export function createCommandPalette(host: CommandPaletteHost): CommandPaletteApi {
  let openState = false;
  let allItems: CommandPaletteItem[] = [];
  let visibleItems: CommandPaletteItem[] = [];
  let selectedIndex = 0;

  const overlay = () => document.getElementById("command-palette");
  const input = () => document.getElementById("command-palette-input") as HTMLInputElement | null;
  const list = () => document.getElementById("command-palette-list");

  function render(): void {
    const listEl = list();
    if (!listEl) return;
    if (visibleItems.length === 0) {
      listEl.innerHTML = `<div class="cmd-palette-empty">没有找到匹配的对话、摘录或操作</div>`;
      return;
    }
    const grouped = new Map<PaletteItemGroup, Array<{ item: CommandPaletteItem; flatIndex: number }>>();
    visibleItems.forEach((item, flatIndex) => {
      const bucket = grouped.get(item.group) ?? [];
      bucket.push({ item, flatIndex });
      grouped.set(item.group, bucket);
    });
    const html: string[] = [];
    for (const [group, entries] of grouped) {
      html.push(`<div class="cmd-palette-group-label">${escapeHtml(PALETTE_GROUP_LABELS[group])}</div>`);
      for (const { item, flatIndex } of entries) {
        const selected = flatIndex === selectedIndex;
        html.push(`<button class="cmd-palette-item${selected ? " is-selected" : ""}" type="button" role="option" aria-selected="${selected}" data-palette-index="${flatIndex}">
          <span class="cmd-palette-item-badge">${escapeHtml(item.badge)}</span>
          <span class="cmd-palette-item-body">
            <span class="cmd-palette-item-title">${escapeHtml(item.title)}</span>
            ${item.subtitle ? `<span class="cmd-palette-item-sub">${escapeHtml(item.subtitle)}</span>` : ""}
          </span>
        </button>`);
      }
    }
    listEl.innerHTML = html.join("");
    listEl.querySelector<HTMLElement>(".cmd-palette-item.is-selected")?.scrollIntoView({ block: "nearest" });
  }

  function refresh(query: string): void {
    visibleItems = filterPaletteItems(allItems, query);
    selectedIndex = 0;
    render();
  }

  function open(): void {
    const el = overlay();
    if (!el) return;
    allItems = buildPaletteItems(host.getDataSource());
    openState = true;
    el.classList.remove("hidden");
    const inputEl = input();
    if (inputEl) {
      inputEl.value = "";
      refresh("");
      window.requestAnimationFrame(() => inputEl.focus());
    } else {
      refresh("");
    }
  }

  function close(): void {
    if (!openState) return;
    openState = false;
    overlay()?.classList.add("hidden");
  }

  function toggle(): void {
    if (openState) close();
    else open();
  }

  function executeCurrent(): void {
    const item = visibleItems[selectedIndex];
    if (!item) return;
    close();
    host.onExecute(item);
  }

  function bind(): void {
    const el = overlay();
    const inputEl = input();
    const listEl = list();

    el?.addEventListener("click", (event) => {
      if (event.target === el) close();
    });

    inputEl?.addEventListener("input", () => {
      refresh(inputEl.value);
    });

    inputEl?.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (visibleItems.length > 0) {
          selectedIndex = (selectedIndex + 1) % visibleItems.length;
          render();
        }
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        if (visibleItems.length > 0) {
          selectedIndex = (selectedIndex - 1 + visibleItems.length) % visibleItems.length;
          render();
        }
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        executeCurrent();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    });

    listEl?.addEventListener("click", (event) => {
      const btn = (event.target as HTMLElement).closest<HTMLElement>("[data-palette-index]");
      if (!btn) return;
      const idx = Number(btn.dataset.paletteIndex);
      if (Number.isInteger(idx) && visibleItems[idx]) {
        selectedIndex = idx;
        executeCurrent();
      }
    });
  }

  return {
    open,
    close,
    toggle,
    isOpen: () => openState,
    bind,
  };
}
