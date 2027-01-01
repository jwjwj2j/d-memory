import { escapeHtml } from "../../html";
import { icon } from "../../icons";
import type { SessionStatusInfo } from "../session-status";
import type { TabState, UniversalConversation } from "../types";

/** 侧边栏只通过这组能力读取应用状态，模块内不持有全局变量。 */
export interface SidebarHost {
  getConversations(): UniversalConversation[];
  getActiveTab(): TabState;
  conversationTitle(conversation: UniversalConversation): string;
  formatDate(timestamp: number): string;
  isMobileLayout(): boolean;
  /** 返回会话当前的并行状态（生成中 / 中断 / 异常），可选。 */
  conversationStatus?(conversation: UniversalConversation): SessionStatusInfo;
}

export interface SidebarOptions {
  /** 点历史条目。 */
  onSelectConversation(conversationId: string): void;
  /** 点「新建对话」。 */
  onNewChat(): void;
  /** 搜索词变化（列表已由组件自行过滤，这里只做通知）。 */
  onSearch?(query: string): void;
  /** 点置顶按钮（持久化与提示由外部负责）。 */
  onTogglePin(conversationId: string): void;
  /** 点删除按钮：整条对话移入回收站。 */
  onDeleteConversation(conversationId: string): void;
  /** 移动端长按历史条目（弹操作表）。 */
  onOpenSheet(conversationId: string): void;
  /** 批量导出。 */
  onExportSelected(format: string): void;
  /** 抽屉开合后的副作用（composer 遮罩与 inert 由外部同步）。 */
  onDrawerChange?(open: boolean): void;
}

export interface SidebarApi {
  renderList(conversations?: UniversalConversation[]): void;
  renderSelectionBar(): void;
  openDrawer(): void;
  closeDrawer(): void;
  toggleDrawer(): void;
  isOpen(): boolean;
  /** 按当前断点/开合状态同步抽屉的 inert 与 aria-hidden。 */
  syncDrawerA11y(): void;
  isSelecting(): boolean;
  selectedIds(): Set<string>;
  toggleSelect(conversationId: string): void;
  selectAllVisible(): void;
  setSelectionMode(force?: boolean): void;
  clearSearch(): void;
  /** 展开某个对话下的分支子行并重绘；创建分支后用它把新子行露出来。 */
  expandBranch(parentId: string): void;
}

function monthKey(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(key: string): string {
  const [year, month] = key.split("-");
  return `${year} 年 ${Number(month)} 月`;
}

export function createSidebar(host: SidebarHost, options: SidebarOptions): SidebarApi {
  /** 左侧列表「选择模式」：进入后每项显示复选框，用于批量导出。 */
  let selectionMode = false;
  const selectedConversationIds = new Set<string>();
  /** 左侧树状列表：展开了哪些父对话（有子分支的对话 id）。默认折叠。 */
  const expandedBranchParents = new Set<string>();

  const listEl = (): HTMLElement | null => document.getElementById("history");
  const searchEl = (): HTMLInputElement | null =>
    document.getElementById("global-search") as HTMLInputElement | null;
  /** 选择模式按钮：常驻节点，渲染时挂到首个月份组头，避免单独占一行。 */
  const selectModeButton = document.getElementById("select-mode-button");

  function mountSelectModeButton(historyEl: HTMLElement): void {
    if (!selectModeButton) return;
    const summary = historyEl.querySelector<HTMLElement>(".month-group summary");
    if (summary) summary.appendChild(selectModeButton);
    else selectModeButton.remove();
  }

  function currentQuery(): string {
    return searchEl()?.value.trim().toLowerCase() ?? "";
  }

  function matchConversation(conversation: UniversalConversation, query: string): boolean {
    if (!query) return true;
    const haystack = `${conversation.title}\n${conversation.messages
      .map((message) => message.content)
      .join("\n")}`.toLowerCase();
    return haystack.includes(query);
  }

  function sortedConversations(source: UniversalConversation[]): UniversalConversation[] {
    return [...source].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** 当前搜索过滤后可见的对话（全选只作用于看得见的条目）。 */
  function visibleConversations(): UniversalConversation[] {
    const query = currentQuery();
    return sortedConversations(host.getConversations()).filter((conversation) =>
      matchConversation(conversation, query),
    );
  }

  /* 选择模式：左侧列表批量导出（见布局 #selection-bar）。 */
  function renderSelectionBar(): void {
    const bar = document.getElementById("selection-bar");
    const count = document.getElementById("selection-count");
    const toggle = document.getElementById("select-mode-button");
    const exportButton = document.getElementById("selection-export") as HTMLButtonElement | null;
    const selectAll = document.getElementById("selection-select-all") as HTMLButtonElement | null;
    if (bar) bar.classList.toggle("hidden", !selectionMode);
    if (count) count.textContent = `已选 ${selectedConversationIds.size} 项`;
    if (exportButton) exportButton.disabled = selectedConversationIds.size === 0;
    if (selectAll) {
      if (!selectionMode) {
        selectAll.textContent = "全选";
        selectAll.disabled = true;
      } else {
        const visible = visibleConversations();
        const allSelected =
          visible.length > 0 && visible.every((item) => selectedConversationIds.has(item.id));
        selectAll.textContent = allSelected ? "取消全选" : "全选";
        selectAll.disabled = visible.length === 0;
      }
    }
    if (toggle) {
      toggle.classList.toggle("is-on", selectionMode);
      toggle.setAttribute("aria-pressed", String(selectionMode));
      toggle.innerHTML = selectionMode
        ? `${icon("x")}<span>退出选择</span>`
        : `${icon("check")}<span>选择模式</span>`;
    }
  }

  function setSelectionMode(force?: boolean): void {
    selectionMode = force ?? !selectionMode;
    if (!selectionMode) selectedConversationIds.clear();
    renderSelectionBar();
    renderList();
  }

  function toggleSelect(conversationId: string): void {
    if (selectedConversationIds.has(conversationId)) selectedConversationIds.delete(conversationId);
    else selectedConversationIds.add(conversationId);
    renderSelectionBar();
    renderList();
  }

  function selectAllVisible(): void {
    const visible = visibleConversations();
    if (visible.length === 0) return;
    const allSelected = visible.every((item) => selectedConversationIds.has(item.id));
    for (const item of visible) {
      if (allSelected) selectedConversationIds.delete(item.id);
      else selectedConversationIds.add(item.id);
    }
    renderSelectionBar();
    renderList();
  }

  /* ------------------------------------------------------------------ */
  /* 历史列表分页：首屏 50 条，触底追加下一页                            */
  /* ------------------------------------------------------------------ */
  const PAGE_SIZE = 50;
  let renderLimit = PAGE_SIZE;
  let renderedRegular = 0;
  let lastRegular: UniversalConversation[] = [];
  let lastChildMap = new Map<string, UniversalConversation[]>();

  // 按 parentSessionId 分组：找出每个父对话的直接子分支。
  function buildChildMap(filtered: UniversalConversation[]): Map<string, UniversalConversation[]> {
    const childMap = new Map<string, UniversalConversation[]>();
    for (const conversation of filtered) {
      if (conversation.parentSessionId) {
        const bucket = childMap.get(conversation.parentSessionId) ?? [];
        bucket.push(conversation);
        childMap.set(conversation.parentSessionId, bucket);
      }
    }
    return childMap;
  }

  function itemHtml(
    conversation: UniversalConversation,
    childMap: Map<string, UniversalConversation[]>,
    depth = 0,
  ): string {
    const current = host.getActiveTab().conversationId === conversation.id;
    const selected = selectedConversationIds.has(conversation.id);
    const checkbox = selectionMode
      ? `<span class="history-check ${selected ? "is-checked" : ""}" aria-hidden="true">${selected ? icon("check") : ""}</span>`
      : "";
    const children = childMap.get(conversation.id) ?? [];
    const hasChildren = children.length > 0;
    const expanded = expandedBranchParents.has(conversation.id);
    const expandArrow = hasChildren
      ? `<button class="tree-toggle" type="button" data-toggle-parent="${escapeHtml(conversation.id)}" aria-label="${expanded ? "收起分支" : "展开分支"}" aria-expanded="${expanded}">${icon("chevron-right", expanded ? "is-open" : "")}</button>`
      : `<span class="tree-toggle tree-toggle-placeholder"></span>`;
    const childHtml = hasChildren && expanded
      ? children.map((child) => itemHtml(child, childMap, depth + 1)).join("")
      : "";
    const source = conversation.source === "api" ? "API" : "IMPORT";
    const statusInfo = host.conversationStatus?.(conversation);
    const statusDot =
      statusInfo && statusInfo.status !== "idle"
        ? `<span class="session-status-dot is-${statusInfo.status}" title="${escapeHtml(statusInfo.label)}" aria-label="${escapeHtml(statusInfo.label)}"></span>`
        : "";
    const stateClasses = [
      "history-entry",
      depth > 0 ? "is-child" : "",
      current ? "is-current" : "",
      selected ? "is-selected" : "",
      selectionMode ? "is-selecting" : "",
    ]
      .filter(Boolean)
      .join(" ");
    return `<div class="${stateClasses}" data-conversation-id="${escapeHtml(conversation.id)}">
      <div class="history-card">
        <div class="history-card-top">
          ${checkbox}${expandArrow}
          <button class="history-open" type="button" data-open-conversation="${escapeHtml(conversation.id)}" title="${escapeHtml(host.conversationTitle(conversation))}">
            ${statusDot}<span class="history-item-title">${escapeHtml(host.conversationTitle(conversation))}</span>
          </button>
          ${hasChildren ? `<span class="history-branch-count">${children.length} 分支</span>` : ""}
          <span class="history-actions">
            <button class="history-delete" type="button" data-delete-id="${escapeHtml(conversation.id)}" aria-label="移到回收站" title="移到回收站">${icon("trash")}</button>
            <button class="history-pin ${conversation.pinned ? "is-pinned" : ""}" type="button" data-pin-id="${escapeHtml(conversation.id)}" aria-label="${conversation.pinned ? "取消置顶" : "置顶对话"}" title="${conversation.pinned ? "取消置顶" : "置顶对话"}">${icon("pin")}</button>
          </span>
        </div>
        <div class="history-card-meta">
          <span class="history-source ${source === "API" ? "is-api" : "is-import"}">${source}</span>
          <span class="history-meta">${host.formatDate(conversation.updatedAt)} · ${conversation.messages.length} 条</span>
        </div>
      </div>
      ${childHtml}
    </div>`;
  }

  function loadMoreHint(): string {
    return lastRegular.length > renderedRegular
      ? `<div class="history-load-more" style="padding:12px 8px 4px;text-align:center;font-size:12px;color:var(--text-dim);opacity:.6;">上滑加载更多</div>`
      : "";
  }

  function renderList(conversations?: UniversalConversation[]): void {
    const historyEl = listEl();
    if (!historyEl) return;
    const query = currentQuery();
    renderSelectionBar();
    const filtered = sortedConversations(conversations ?? host.getConversations()).filter((conversation) =>
      matchConversation(conversation, query),
    );
    const childMap = buildChildMap(filtered);
    if (filtered.length === 0) {
      lastRegular = [];
      lastChildMap = childMap;
      renderedRegular = 0;
      historyEl.innerHTML = `<div class="history-empty">
      <span class="history-empty-icon" aria-hidden="true">${icon("message-circle")}</span>
      <p>${query ? "没有匹配的对话" : "还没有对话"}</p>
      <span>${query ? "换个更短的关键词，或点上方「用 AI 搜索」" : "新建对话，或导入历史 JSON"}</span>
    </div>`;
      mountSelectModeButton(historyEl);
      return;
    }

    // 顶层对话：没有 parentSessionId 的（子分支跟在父对话下面，不单独分组）。
    const topLevel = filtered.filter((conversation) => !conversation.parentSessionId);
    const pinned = topLevel.filter((conversation) => conversation.pinned);
    const regular = topLevel.filter((conversation) => !conversation.pinned);
    // 手机端按时间倒序平铺；桌面端保留月份分组（filtered 已按 updatedAt 倒序）。
    lastRegular = host.isMobileLayout()
      ? [...regular].sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
      : regular;
    lastChildMap = childMap;
    const shown = lastRegular.slice(0, renderLimit);
    renderedRegular = shown.length;

    const pinnedHtml = pinned.length
      ? `<details class="month-group pinned-group" open>
        <summary>
          <span class="month-chevron">${icon("chevron-right")}</span>
          <span class="month-label">${icon("pin")}<span>置顶</span></span>
          <span class="month-count">${pinned.length}</span>
        </summary>
        <div class="month-items">${pinned.map((c) => itemHtml(c, childMap)).join("")}</div>
      </details>`
      : "";

    // 手机端不做月份分组：按时间倒序平铺（置顶单独排最前），只渲染首屏 50 条。
    if (host.isMobileLayout()) {
      historyEl.innerHTML =
        pinnedHtml +
        `<div class="history-flat-list">${shown.map((c) => itemHtml(c, childMap)).join("")}</div>` +
        loadMoreHint();
      mountSelectModeButton(historyEl);
      return;
    }

    const groups = new Map<string, UniversalConversation[]>();
    for (const conversation of shown) {
      const key = monthKey(conversation.updatedAt || conversation.createdAt);
      const bucket = groups.get(key) ?? [];
      bucket.push(conversation);
      groups.set(key, bucket);
    }

    historyEl.innerHTML =
      pinnedHtml +
      [...groups.entries()]
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([key, items], index) => {
          const open = index === 0 || Boolean(query);
          return `<details class="month-group" data-month="${escapeHtml(key)}" ${open ? "open" : ""}>
          <summary>
            <span class="month-chevron">${icon("chevron-right")}</span>
            <span class="month-label">${escapeHtml(monthLabel(key))}</span>
            <span class="month-count">${items.length}</span>
          </summary>
          <div class="month-items">${items.map((c) => itemHtml(c, childMap)).join("")}</div>
        </details>`;
        })
        .join("") +
      loadMoreHint();
    mountSelectModeButton(historyEl);
  }

  /** 手机端追加下一页，只插入新节点，不重建整棵列表。 */
  function appendMobilePage(): void {
    const historyEl = listEl();
    if (!historyEl || renderedRegular >= lastRegular.length) return;
    const flat = historyEl.querySelector<HTMLElement>(".history-flat-list");
    if (!flat) return;
    const next = lastRegular.slice(renderedRegular, renderedRegular + PAGE_SIZE);
    if (next.length === 0) return;
    flat.insertAdjacentHTML("beforeend", next.map((c) => itemHtml(c, lastChildMap)).join(""));
    renderedRegular += next.length;
    renderLimit = Math.max(renderLimit, renderedRegular);
    historyEl.querySelector(".history-load-more")?.remove();
    if (renderedRegular < lastRegular.length) {
      historyEl.insertAdjacentHTML("beforeend", loadMoreHint());
    }
  }

  /** 桌面端追加下一页：按月份把新条目塞进已有分组，缺的月份补一个分组，不重建整棵树。 */
  function appendDesktopPage(): void {
    const historyEl = listEl();
    if (!historyEl || renderedRegular >= lastRegular.length) return;
    const next = lastRegular.slice(renderedRegular, renderedRegular + PAGE_SIZE);
    if (next.length === 0) return;
    const buckets = new Map<string, UniversalConversation[]>();
    for (const conversation of next) {
      const key = monthKey(conversation.updatedAt || conversation.createdAt);
      const bucket = buckets.get(key) ?? [];
      bucket.push(conversation);
      buckets.set(key, bucket);
    }
    const hint = historyEl.querySelector(".history-load-more");
    for (const [key, items] of [...buckets.entries()].sort(([a], [b]) => b.localeCompare(a))) {
      const markup = items.map((conversation) => itemHtml(conversation, lastChildMap)).join("");
      const existing = historyEl.querySelector<HTMLElement>(`.month-group[data-month="${key}"]`);
      if (existing) {
        existing.querySelector(".month-items")?.insertAdjacentHTML("beforeend", markup);
        const count = existing.querySelector(".month-count");
        if (count) count.textContent = String((Number(count.textContent) || 0) + items.length);
        continue;
      }
      const group = document.createElement("details");
      group.className = "month-group";
      group.dataset.month = key;
      group.open = true;
      group.innerHTML = `<summary>
        <span class="month-chevron">${icon("chevron-right")}</span>
        <span class="month-label">${escapeHtml(monthLabel(key))}</span>
        <span class="month-count">${items.length}</span>
      </summary>
      <div class="month-items">${markup}</div>`;
      if (hint) hint.insertAdjacentElement("beforebegin", group);
      else historyEl.append(group);
    }
    renderedRegular += next.length;
    renderLimit = Math.max(renderLimit, renderedRegular);
    hint?.remove();
    if (renderedRegular < lastRegular.length) {
      historyEl.insertAdjacentHTML("beforeend", loadMoreHint());
    }
  }

  function loadMore(): void {
    if (renderedRegular >= lastRegular.length) return;
    if (host.isMobileLayout()) {
      appendMobilePage();
      return;
    }
    appendDesktopPage();
  }

  function nearBottom(box: HTMLElement | null): boolean {
    if (!box) return false;
    // 不可滚动的容器不算“触底”，否则会立刻把全部数据加载出来。
    if (box.scrollHeight <= box.clientHeight + 4) return false;
    return box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  }

  let loadMoreScheduled = false;
  function scheduleLoadMore(): void {
    if (loadMoreScheduled) return;
    loadMoreScheduled = true;
    requestAnimationFrame(() => {
      loadMoreScheduled = false;
      const boxes = [
        document.getElementById("history"),
        document.querySelector<HTMLElement>(".sidebar"),
      ];
      if (boxes.some((box) => nearBottom(box))) loadMore();
    });
  }

  /* ------------------------------------------------------------------ */
  /* 抽屉开关                                                            */
  /* ------------------------------------------------------------------ */

  function isOpen(): boolean {
    return document.getElementById("app")?.dataset.drawer === "open";
  }

  /** 抽屉本体：桌面三栏时它是常驻侧栏，不能 inert。 */
  function drawerElement(): HTMLElement | null {
    return document.getElementById("sidebar");
  }

  function firstFocusable(root: HTMLElement): HTMLElement | null {
    // 只挑按钮 / 链接：抽屉打开时不应把焦点丢进搜索框，否则手机上会立刻弹出键盘。
    const candidates = root.querySelectorAll<HTMLElement>(
      'button, [href], [tabindex]:not([tabindex="-1"])',
    );
    return (
      [...candidates].find(
        (element) => !element.hasAttribute("disabled") && element.offsetParent !== null,
      ) ?? null
    );
  }

  /** 关闭后把焦点还给 ☰（对话页与移动端首页各有一个入口）。 */
  function focusDrawerTrigger(): void {
    const triggers = [
      document.querySelector<HTMLElement>('[data-action="open-drawer"]'),
      document.getElementById("mobile-home-menu"),
    ];
    triggers.find((element): element is HTMLElement => Boolean(element && element.offsetParent !== null))?.focus();
  }

  /**
   * 抽屉焦点所有权：关闭时 inert + aria-hidden（aria-hidden 不阻止聚焦，必须同时 inert），
   * 打开时解除并让焦点进入抽屉。桌面窄屏不是抽屉，直接清掉这两个属性。
   */
  function syncDrawerA11y(): void {
    const root = drawerElement();
    if (!root) return;
    if (!host.isMobileLayout()) {
      root.removeAttribute("inert");
      root.removeAttribute("aria-hidden");
      return;
    }
    if (isOpen()) {
      root.removeAttribute("inert");
      root.removeAttribute("aria-hidden");
      return;
    }
    root.setAttribute("inert", "");
    root.setAttribute("aria-hidden", "true");
  }

  function openDrawer(): void {
    const app = document.getElementById("app");
    const backdrop = document.getElementById("drawer-backdrop");
    if (!app) return;
    app.dataset.drawer = "open";
    if (backdrop) backdrop.hidden = false;
    syncDrawerA11y();
    const root = drawerElement();
    if (root && host.isMobileLayout()) firstFocusable(root)?.focus();
    options.onDrawerChange?.(true);
  }

  function closeDrawer(): void {
    const app = document.getElementById("app");
    const backdrop = document.getElementById("drawer-backdrop");
    if (!app) return;
    const wasOpen = isOpen();
    delete app.dataset.drawer;
    if (backdrop) backdrop.hidden = true;
    syncDrawerA11y();
    if (wasOpen && host.isMobileLayout()) focusDrawerTrigger();
    if (wasOpen) options.onDrawerChange?.(false);
  }

  function toggleDrawer(): void {
    if (isOpen()) closeDrawer();
    else openDrawer();
  }

  function clearSearch(): void {
    const input = searchEl();
    if (input) input.value = "";
    renderLimit = PAGE_SIZE;
    renderList();
    input?.blur();
  }

  /**
   * 展开父对话下的分支子行并重绘。
   * 新建分支后子行默认是折叠的（展开集合只由点击 ▸ 维护），
   * 不主动展开的话用户只能看到父行上的「N 分支」徽标。
   */
  function expandBranch(parentId: string): void {
    if (!parentId) return;
    expandedBranchParents.add(parentId);
    renderLimit = PAGE_SIZE;
    renderList();
  }

  /* ------------------------------------------------------------------ */
  /* 事件绑定                                                            */
  /* ------------------------------------------------------------------ */

  // 搜索 120ms 防抖：避免每次按键都对全部对话做全文匹配 + 重绘。
  let searchTimer = 0;
  searchEl()?.addEventListener("input", () => {
    if (searchTimer) window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      searchTimer = 0;
      renderLimit = PAGE_SIZE;
      renderList();
      options.onSearch?.(currentQuery());
    }, 120);
  });

  document.getElementById("history")?.addEventListener("scroll", scheduleLoadMore, { passive: true });
  document.querySelector(".sidebar")?.addEventListener("scroll", scheduleLoadMore, { passive: true });

  // 长按弹出操作表后，紧随其后的 click 需要被吞掉，避免误打开对话
  let suppressClickUntil = 0;

  listEl()?.addEventListener("click", (event) => {
    if (Date.now() < suppressClickUntil) {
      suppressClickUntil = 0;
      return;
    }
    const target = event.target as HTMLElement;
    const remove = target.closest<HTMLElement>("[data-delete-id]");
    if (remove?.dataset.deleteId) {
      event.stopPropagation();
      options.onDeleteConversation(remove.dataset.deleteId);
      return;
    }
    const pin = target.closest<HTMLElement>("[data-pin-id]");
    if (pin?.dataset.pinId) {
      event.stopPropagation();
      options.onTogglePin(pin.dataset.pinId);
      return;
    }
    const expand = target.closest<HTMLElement>("[data-toggle-parent]");
    if (expand?.dataset.toggleParent) {
      event.stopPropagation();
      const pid = expand.dataset.toggleParent;
      if (expandedBranchParents.has(pid)) expandedBranchParents.delete(pid);
      else expandedBranchParents.add(pid);
      renderList();
      return;
    }
    const entry = target.closest<HTMLElement>("[data-conversation-id]");
    const openButton = target.closest<HTMLElement>("[data-open-conversation]");
    // 整行都可点：标题按钮、日期/条数元信息行、卡片留白都归到同一条对话
    const conversationId = entry?.dataset.conversationId || openButton?.dataset.openConversation;
    if (!conversationId) return;
    if (selectionMode) {
      event.preventDefault();
      toggleSelect(conversationId);
      return;
    }
    if (host.isMobileLayout()) closeDrawer();
    options.onSelectConversation(conversationId);
  });

  document.getElementById("new-chat")?.addEventListener("click", () => options.onNewChat());
  document.getElementById("drawer-backdrop")?.addEventListener("click", () => closeDrawer());

  document.getElementById("select-mode-button")?.addEventListener("click", () => setSelectionMode());
  document.getElementById("selection-select-all")?.addEventListener("click", () => selectAllVisible());
  document.getElementById("selection-export")?.addEventListener("click", () => {
    const format = document.getElementById("selection-format") as HTMLSelectElement | null;
    options.onExportSelected(format?.value ?? "all");
  });

  // ── 长按历史列表项：500ms 弹操作表；移动超过 12px 视为滚动，取消 ──
  {
    let timer = 0;
    let originX = 0;
    let originY = 0;
    const cancel = () => {
      if (timer) window.clearTimeout(timer);
      timer = 0;
    };
    document.addEventListener(
      "touchstart",
      (event) => {
        if (!host.isMobileLayout()) return;
        const entry = (event.target as HTMLElement).closest<HTMLElement>(
          ".history-entry[data-conversation-id]",
        );
        if (!entry?.dataset.conversationId) return;
        const touch = event.touches[0];
        if (!touch) return;
        originX = touch.clientX;
        originY = touch.clientY;
        cancel();
        timer = window.setTimeout(() => {
          timer = 0;
          suppressClickUntil = Date.now() + 700;
          options.onOpenSheet(entry.dataset.conversationId as string);
        }, 500);
      },
      { passive: true },
    );
    document.addEventListener(
      "touchmove",
      (event) => {
        if (!timer) return;
        const touch = event.touches[0];
        if (!touch) return;
        if (Math.abs(touch.clientX - originX) > 12 || Math.abs(touch.clientY - originY) > 12) cancel();
      },
      { passive: true },
    );
    document.addEventListener("touchend", cancel, { passive: true });
    document.addEventListener("touchcancel", cancel, { passive: true });
  }

  // ── 原生抽拉抽屉：左缘向右滑拉出，抽屉内向左滑收起 ──
  // 手势判定先看方向——只有横向位移明显大于纵向时才接管并 preventDefault，
  // 因此手势外的上下滚动不会被吞掉。位移写进 --drawer-x，CSS 的 translate 直接消费。
  {
    const EDGE = 40;
    const DIRECTION_SLOP = 10;
    let sidebar: HTMLElement | null = null;
    let tracking = false;
    let dragging = false;
    let opened = false;
    let startX = 0;
    let startY = 0;
    let width = 0;

    const setDrawerX = (px: number) => {
      sidebar?.style.setProperty("--drawer-x", `${Math.round(px)}px`);
    };

    const resetInline = () => {
      if (!sidebar) return;
      sidebar.style.transition = "";
      sidebar.style.removeProperty("--drawer-x");
    };

    document.addEventListener(
      "touchstart",
      (event) => {
        if (!host.isMobileLayout() || event.touches.length !== 1) return;
        const touch = event.touches[0];
        sidebar = document.querySelector<HTMLElement>(".sidebar");
        if (!sidebar) return;
        opened = isOpen();
        // 关闭态只允许从屏幕左缘起手，避免误触横向滚动的内容
        if (!opened && touch.clientX > EDGE) return;
        startX = touch.clientX;
        startY = touch.clientY;
        width = sidebar.getBoundingClientRect().width || 300;
        tracking = true;
        dragging = false;
      },
      { passive: true },
    );

    document.addEventListener(
      "touchmove",
      (event) => {
        if (!tracking || !sidebar) return;
        const touch = event.touches[0];
        if (!touch) return;
        const dx = touch.clientX - startX;
        const dy = touch.clientY - startY;

        if (!dragging) {
          // 纵向意图优先：立刻放行给列表滚动
          if (Math.abs(dy) > DIRECTION_SLOP && Math.abs(dy) >= Math.abs(dx)) {
            tracking = false;
            return;
          }
          // 抽屉开着时用户主要在列表里滚动，横向必须「明显」占优才接管，避免抢走滚动
          const horizontal = opened ? 24 : 12;
          if (Math.abs(dx) < horizontal) return;
          if (Math.abs(dx) < Math.abs(dy) * 1.8) {
            tracking = false;
            return;
          }
          // 关闭态向左、开启态向右都不该跟手
          if (!opened && dx <= 0) {
            tracking = false;
            return;
          }
          if (opened && dx >= 0) {
            tracking = false;
            return;
          }
          dragging = true;
          sidebar.style.transition = "none";
        }

        const base = opened ? 0 : -width;
        const next = Math.max(-width, Math.min(0, base + dx));
        setDrawerX(next);
        if (event.cancelable) event.preventDefault();
      },
      { passive: false },
    );

    const finish = (event: TouchEvent) => {
      if (!tracking) return;
      tracking = false;
      if (!dragging || !sidebar) {
        resetInline();
        return;
      }
      dragging = false;
      const touch = event.changedTouches[0];
      const dx = touch ? touch.clientX - startX : 0;
      // 拖过抽屉宽度的 35% 即视为「要开 / 要关」
      const shouldOpen = opened ? dx > -width * 0.35 : dx > width * 0.35;
      resetInline();
      if (shouldOpen) openDrawer();
      else closeDrawer();
    };

    document.addEventListener("touchend", finish, { passive: true });
    document.addEventListener("touchcancel", finish, { passive: true });
  }

  return {
    renderList,
    renderSelectionBar,
    openDrawer,
    closeDrawer,
    toggleDrawer,
    isOpen,
    syncDrawerA11y,
    isSelecting: () => selectionMode,
    selectedIds: () => selectedConversationIds,
    toggleSelect,
    selectAllVisible,
    setSelectionMode,
    clearSearch,
    expandBranch,
  };
}
