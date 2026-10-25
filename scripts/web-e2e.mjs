/**
 * 网页端真实浏览器验收（Edge/Chrome CDP）。
 *
 * 覆盖：
 * 1. 真实 45MB 官方 conversations.json 导入；
 * 2. 列表 / 元信息渲染；
 * 3. 全文搜索（标题、消息、耗时）；
 * 4. 点击搜索结果定位消息并高亮；
 * 5. 手动修改分类并持久化到 localStorage；
 * 6. 刷新后从 IndexedDB 恢复；
 * 7. 导出完整 ZIP（下载目录出现文件）。
 *
 * 用法：
 *   node scripts/web-e2e.mjs --file "E:\anzhuang\...\conversations.json"
 *
 * 前置：浏览器以 --remote-debugging-port 启动，网页由静态服务器提供。
 */

import { promises as fs } from "node:fs";
import path from "node:path";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const arg = process.argv[i];
  if (arg.startsWith("--")) args.set(arg.slice(2), process.argv[++i] ?? "");
}

const FILE = args.get("file");
if (!FILE) {
  console.error("缺少 --file <conversations.json>");
  process.exit(2);
}

const APP_URL = args.get("url") ?? "http://127.0.0.1:4173/";
const CDP_PORT = args.get("cdp") ?? "9333";
const DOWNLOAD_DIR = path.resolve(args.get("downloads") ?? ".tmp/web-downloads");
const TIMEOUT = Number(args.get("timeout") ?? 180_000);
const SCREENSHOT = args.get("screenshot") ? path.resolve(args.get("screenshot")) : null;

await fs.mkdir(DOWNLOAD_DIR, { recursive: true });
for (const entry of await fs.readdir(DOWNLOAD_DIR)) {
  await fs.rm(path.join(DOWNLOAD_DIR, entry), { recursive: true, force: true });
}

const version = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json();
const socket = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});

let nextId = 1;
const pending = new Map();
const errors = [];
const results = {};

socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id) {
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(`${waiter.method}: ${message.error.message}`));
    else waiter.resolve(message.result);
    return;
  }
  if (message.method === "Runtime.exceptionThrown") {
    errors.push(message.params.exceptionDetails?.exception?.description ?? "unknown exception");
  }
  if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
    errors.push(message.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" "));
  }
});

function send(method, params = {}, sessionId) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} 超时`));
    }, TIMEOUT);
    pending.set(id, {
      method,
      resolve: (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    socket.send(JSON.stringify(payload));
  });
}

const { targetId } = await send("Target.createTarget", { url: APP_URL });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Runtime.enable", {}, sessionId);
await send("Page.enable", {}, sessionId);
await send("DOM.enable", {}, sessionId);
await send("Browser.setDownloadBehavior", {
  behavior: "allow",
  downloadPath: DOWNLOAD_DIR,
  eventsEnabled: true,
});

async function evaluate(expression) {
  const response = await send(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true, userGesture: true },
    sessionId,
  );
  if (response.exceptionDetails) {
    throw new Error(
      `页面执行失败：${response.exceptionDetails.exception?.description ?? response.exceptionDetails.text}`,
    );
  }
  return response.result.value;
}

async function waitFor(expression, label, timeout = TIMEOUT, interval = 500) {
  const startedAt = Date.now();
  let last;
  while (Date.now() - startedAt < timeout) {
    last = await evaluate(expression);
    if (last) return last;
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  throw new Error(`等待「${label}」超时（${timeout}ms），最后结果：${JSON.stringify(last)}`);
}

await waitFor(
  `document.readyState === "complete" && !!document.getElementById("empty-state")`,
  "页面加载",
);

// 清掉上一次运行留下的缓存数据集，确保下面的等待不会误把旧数据当成新导入。
await evaluate(`new Promise((resolve) => {
  localStorage.clear();
  const request = indexedDB.deleteDatabase("deepseek-organizer-web");
  const done = () => resolve(true);
  request.onsuccess = done;
  request.onerror = done;
  request.onblocked = done;
  setTimeout(done, 3_000);
})`);
await send("Page.reload", {}, sessionId);
await waitFor(
  `document.readyState === "complete" && !document.getElementById("empty-state").classList.contains("hidden")`,
  "清空缓存后的空状态",
);

const importStarted = Date.now();
const documentNode = await send("DOM.getDocument", { depth: -1 }, sessionId);
const fileInput = await send(
  "DOM.querySelector",
  { nodeId: documentNode.root.nodeId, selector: "#file-input" },
  sessionId,
);
if (!fileInput.nodeId) throw new Error("找不到 #file-input");
await send("DOM.setFileInputFiles", { files: [path.resolve(FILE)], nodeId: fileInput.nodeId }, sessionId);

await waitFor(
  `document.querySelectorAll(".conv-item").length > 0 && document.getElementById("overlay").classList.contains("hidden")`,
  "导入并渲染对话列表",
);
results.importMs = Date.now() - importStarted;

results.overview = await evaluate(`(() => {
  const meta = document.getElementById("meta-bar").innerText.replace(/\\s+/g, " ").trim();
  const first = document.querySelector(".conv-item");
  return {
    meta,
    convCount: document.querySelectorAll(".conv-item").length,
    categoryCount: document.querySelectorAll(".cat-item").length - 1,
    timeCount: document.querySelectorAll(".time-item").length,
    monthGroups: document.querySelectorAll(".time-group").length,
    firstTitle: first?.querySelector(".conv-title")?.textContent ?? "",
    firstBadge: first?.querySelector(".badge")?.textContent ?? "",
    emptyHidden: document.getElementById("empty-state").classList.contains("hidden"),
  };
})()`);

// --- 时间分类 -------------------------------------------------------------
results.time = await evaluate(`(() => {
  const total = document.querySelectorAll(".conv-item").length;
  document.querySelector('.time-item[data-time="thisYear"]')?.click();
  const filtered = document.querySelectorAll(".conv-item").length;
  const groups = document.querySelectorAll(".time-group").length;
  const active = document.querySelector('.time-item[data-time="thisYear"]')?.classList.contains("active") ?? false;
  document.querySelector('.time-item[data-time="all"]')?.click();
  return {
    total,
    filtered,
    groups,
    active,
    allCount: document.querySelectorAll(".conv-item").length,
    resetActive: document.querySelector('.time-item[data-time="all"]')?.classList.contains("active") ?? false,
  };
})()`);

// --- 全文搜索 -------------------------------------------------------------
const searchStarted = Date.now();
await evaluate(`(() => {
  const input = document.getElementById("search-input");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  setter.call(input, "代码");
  input.dispatchEvent(new Event("input", { bubbles: true }));
})()`);
await waitFor(`document.querySelectorAll(".search-group").length > 0`, "全文搜索结果");
results.searchMs = Date.now() - searchStarted;
results.search = await evaluate(`(() => {
  const groups = Array.from(document.querySelectorAll(".search-group"));
  const header = document.querySelector("#list-pane .pane-head")?.innerText.replace(/\\s+/g, " ").trim() ?? "";
  const first = groups[0];
  return {
    header,
    groups: groups.length,
    firstTitle: first?.querySelector(".search-conv-title")?.textContent ?? "",
    firstHits: first?.querySelectorAll(".search-hit").length ?? 0,
    firstSnippet: first?.querySelector(".search-hit p")?.innerText ?? "",
    highlighted: document.querySelectorAll("#list-pane mark").length,
  };
})()`);

// --- 搜索分页“显示更多” ---------------------------------------------------
const searchMoreBefore = await evaluate(`document.querySelectorAll(".search-group").length`);
await evaluate(`document.querySelector('[data-action="search-more"]')?.click()`);
await waitFor(
  `document.querySelectorAll(".search-group").length > ${searchMoreBefore}`,
  "搜索结果显示更多",
);
results.searchMore = await evaluate(`(() => ({
  before: ${searchMoreBefore},
  after: document.querySelectorAll(".search-group").length,
  hasMoreButton: Boolean(document.querySelector('[data-action="search-more"]')),
}))()`);

// 点击第一条消息命中，验证详情定位与高亮。
const hit = await evaluate(`(() => {
  const button = document.querySelector(".search-hit");
  if (!button) return null;
  button.click();
  return { convId: button.dataset.convId, index: button.dataset.msgIndex };
})()`);
if (!hit) throw new Error("没有可点击的消息命中");
await waitFor(`document.querySelectorAll(".message").length > 0`, "对话详情渲染");
await new Promise((resolve) => setTimeout(resolve, 350));
results.detail = await evaluate(`(() => {
  const messages = Array.from(document.querySelectorAll(".message"));
  const target = document.getElementById("msg-${hit.index}");
  return {
    messages: messages.length,
    targetFound: Boolean(target),
    flash: target?.classList.contains("flash") ?? false,
    marks: document.querySelectorAll("#detail-pane mark").length,
    title: document.querySelector(".detail-banner h2")?.textContent ?? "",
    outlineItems: document.querySelectorAll(".outline-item").length,
  };
})()`);
results.outline = await evaluate(`(() => {
  const item = document.querySelector(".outline-item");
  item?.click();
  const index = item?.getAttribute("data-outline-index") ?? "";
  const target = index === "" ? null : document.getElementById("msg-" + index);
  return {
    items: document.querySelectorAll(".outline-item").length,
    jumped: Boolean(target?.classList.contains("flash")),
  };
})()`);
await new Promise((resolve) => setTimeout(resolve, 300));

// --- 手动修改分类 ---------------------------------------------------------
await waitFor(`!!document.getElementById("category-select")`, "详情分类下拉");
results.category = await evaluate(`(() => {
  const select = document.getElementById("category-select");
  if (!select) return null;
  const before = select.value;
  select.value = "学习教育";
  select.dispatchEvent(new Event("change", { bubbles: true }));
  const library = JSON.parse(localStorage.getItem("deepseek-organizer-library-v2") || "{}");
  const entries = Object.values(library.meta || {}).filter((entry) => entry && entry.category);
  return { before, after: select.value, overrides: entries.length };
})()`);

// --- 刷新恢复 -------------------------------------------------------------
await evaluate(`document.getElementById("search-input").value = ""`);
await send("Page.reload", {}, sessionId);
await waitFor(
  `document.readyState === "complete" && document.getElementById("overlay").classList.contains("hidden")`,
  "刷新后加载",
);
await waitFor(`document.querySelectorAll(".conv-item").length > 0`, "刷新后恢复数据", 120_000);
results.reload = await evaluate(`(() => {
  const library = JSON.parse(localStorage.getItem("deepseek-organizer-library-v2") || "{}");
  const entries = Object.values(library.meta || {});
  const changed = entries.filter((entry) => entry && entry.category === "学习教育");
  return {
    convCount: document.querySelectorAll(".conv-item").length,
    meta: document.getElementById("meta-bar").innerText.replace(/\\s+/g, " ").trim(),
    overrideCount: entries.filter((entry) => entry && entry.category).length,
    category: changed.length ? changed[0].category : "",
    libraryVersion: library.version ?? 0,
  };
})()`);

// --- 统计面板 -------------------------------------------------------------
await evaluate(`document.getElementById("stats-button").click()`);
await waitFor(`document.getElementById("stats-dialog").open`, "统计面板");
results.stats = await evaluate(`(() => ({
  cards: document.querySelectorAll("#stats-body .stat-card").length,
  heatCells: document.querySelectorAll("#stats-body .heat-cell").length,
  keywords: document.querySelectorAll("#stats-body .keyword").length,
  months: document.querySelectorAll("#stats-body .bar-row").length,
  text: (document.getElementById("stats-body").innerText || "").slice(0, 80),
}))()`);

// 自定义保护词：即使没有出现在正文里，也必须置顶并在刷新后保留
await evaluate(`(() => {
  const input = document.getElementById("protected-word-input");
  input.value = "openclaw";
  document.querySelector('[data-stats="add-protected"]')?.click();
})()`);
await waitFor(`document.querySelector(".keyword.pinned")?.textContent?.includes("openclaw")`, "保护词置顶");
results.protected = await evaluate(`(() => {
  const pinned = document.querySelector(".keyword.pinned");
  const raw = localStorage.getItem("deepseek-organizer-library-v2");
  return {
    firstWord: pinned?.textContent?.replace(/\\d+$/, "") ?? "",
    pinned: pinned?.classList.contains("pinned") ?? false,
    persisted: raw ? (JSON.parse(raw).settings?.protectedWords ?? []) : [],
  };
})()`);

// 只统计我的提问开关 + 强制屏蔽词：users 必须从词云消失并持久化
results.keywordControls = await evaluate(`(() => {
  const toggle = document.getElementById("only-user-messages");
  return { checked: Boolean(toggle?.checked) };
})()`);
await evaluate(`(() => {
  const input = document.getElementById("blocked-word-input");
  input.value = "users";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
})()`);
await waitFor(
  `Boolean(document.querySelector(".blocked-chip")?.textContent?.includes("users"))`,
  "屏蔽词 chips",
);
results.keywordControls = await evaluate(`(() => {
  const raw = localStorage.getItem("deepseek-organizer-library-v2");
  const settings = raw ? JSON.parse(raw).settings ?? {} : {};
  const words = [...document.querySelectorAll("#stats-body .keyword")].map((item) =>
    String(item.dataset.keyword || ""),
  );
  return {
    checked: Boolean(document.getElementById("only-user-messages")?.checked),
    blocked: settings.blockedWords ?? [],
    cloudHasUsers: words.includes("users"),
    chips: document.querySelectorAll(".blocked-chip").length,
  };
})()`);

// 点击热力图某天 -> 自动写入日期范围并过滤列表
const heatPick = await evaluate(`(() => {
  const cell = [...document.querySelectorAll("#stats-body .heat-cell")]
    .find((item) => !String(item.title).includes("· 0 条"));
  if (!cell) return null;
  const date = cell.dataset.date || "";
  cell.click();
  return { date };
})()`);
await waitFor(`!document.getElementById("stats-dialog").open`, "热力图点选后关闭统计");
results.heatFilter = await evaluate(`(() => ({
  picked: ${JSON.stringify(heatPick)},
  from: document.getElementById("date-from")?.value ?? "",
  to: document.getElementById("date-to")?.value ?? "",
  listCount: document.querySelectorAll(".conv-item").length,
}))()`);

// 清除日期，避免影响后续导出
await evaluate(`document.getElementById("stats-button").click()`);
await waitFor(`document.getElementById("stats-dialog").open`, "重新打开统计");
await evaluate(`document.querySelector('[data-stats="clear-date"]').click()`);
await waitFor(
  `!document.getElementById("date-from")?.value && !document.getElementById("date-to")?.value`,
  "清除热力图日期",
);
await evaluate(`document.querySelector('[data-stats="cancel"]').click()`);

// 点击词云关键词 -> 自动填入搜索并命中
await evaluate(`document.getElementById("stats-button").click()`);
await waitFor(`document.getElementById("stats-dialog").open`, "打开统计词云");
await evaluate(`document.querySelector("#stats-body .keyword")?.click()`);
await waitFor(`document.getElementById("search-input").value.length > 0`, "词云关键词搜索");
await waitFor(`document.querySelectorAll(".search-group").length > 0`, "词云关键词结果");
results.keywordSearch = await evaluate(`(() => ({
  query: document.getElementById("search-input").value,
  groups: document.querySelectorAll(".search-group").length,
  header: document.querySelector(".search-head")?.innerText ?? "",
}))()`);
await evaluate(`document.getElementById("search-clear").click()`);
await waitFor(`document.getElementById("search-input").value === ""`, "清除词云搜索");

// --- 批量模式 -------------------------------------------------------------
results.batch = await evaluate(`(() => {
  document.querySelector('[data-action="toggle-batch"]')?.click();
  const all = document.getElementById("batch-all");
  if (all) {
    all.checked = true;
    all.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const text = document.querySelector(".batch-count")?.textContent ?? "";
  const selected = Number((text.match(/\\d+/g) || ["0"]).pop());
  const barVisible = Boolean(document.querySelector(".batch-bar"));
  document.querySelector('[data-batch="exit"]')?.click();
  return { selected, barVisible };
})()`);

if (SCREENSHOT) {
  await send(
    "Emulation.setDeviceMetricsOverride",
    { width: 1410, height: 905, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await evaluate(`document.querySelector('[data-time="thisYear"]')?.click()`);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await evaluate(`document.querySelector(".conv-item")?.click()`);
  await new Promise((resolve) => setTimeout(resolve, 700));
  const shot = await send("Page.captureScreenshot", { format: "png" }, sessionId);
  await fs.mkdir(path.dirname(SCREENSHOT), { recursive: true });
  await fs.writeFile(SCREENSHOT, Buffer.from(shot.data, "base64"));
  results.screenshot = SCREENSHOT;
  await evaluate(`document.querySelector('[data-time="all"]')?.click()`);
}

// --- 导出 ZIP -------------------------------------------------------------
await evaluate(`document.getElementById("export-button").click()`);
await waitFor(`document.getElementById("export-dialog").open`, "导出对话框");
await evaluate(`document.querySelector('[data-export="zip-all"]').click()`);
const startedExport = Date.now();
await waitFor(
  `document.getElementById("overlay").classList.contains("hidden")`,
  "ZIP 生成完成",
  300_000,
  1000,
);
let zipFile = null;
for (let i = 0; i < 60; i += 1) {
  const files = await fs.readdir(DOWNLOAD_DIR);
  zipFile = files.find((name) => name.endsWith(".zip"));
  if (zipFile) break;
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
results.export = {
  ms: Date.now() - startedExport,
  zipFile,
  size: zipFile ? (await fs.stat(path.join(DOWNLOAD_DIR, zipFile))).size : 0,
};

// --- 回读导出的 ZIP（data.json 往返） -------------------------------------
if (zipFile) {
  const reloadedDocument = await send("DOM.getDocument", { depth: -1 }, sessionId);
  const zipInput = await send(
    "DOM.querySelector",
    { nodeId: reloadedDocument.root.nodeId, selector: "#file-input" },
    sessionId,
  );
  await send(
    "DOM.setFileInputFiles",
    { files: [path.join(DOWNLOAD_DIR, zipFile)], nodeId: zipInput.nodeId },
    sessionId,
  );
  await waitFor(
    `document.querySelectorAll('.source-item[data-source]:not([data-source="all"])').length >= 2 && document.getElementById("overlay").classList.contains("hidden")`,
    "重新导入 ZIP",
    180_000,
  );
  results.reimport = await evaluate(`(() => {
    const meta = document.getElementById("meta-bar").innerText.replace(/\\s+/g, " ").trim();
    return {
      convCount: document.querySelectorAll(".conv-item").length,
      meta,
      categoryCount: document.querySelectorAll(".cat-item").length - 1,
      sourceCount: document.querySelectorAll('.source-item[data-source]:not([data-source="all"])').length,
    };
  })()`);
  results.dedupUi = await evaluate(`(() => ({
    notice: document.querySelector(".merge-notice")?.textContent?.replace(/\\s+/g, " ").trim() ?? "",
    badges: document.querySelectorAll(".merged-badge").length,
    rawSourceCounts: document.querySelectorAll('.source-item:not(.source-all) .source-count').length,
    allSourceCount: document.querySelector('.source-item.source-all .source-count')?.textContent?.trim() ?? "",
    firstBadge: document.querySelector(".merged-badge")?.textContent?.trim() ?? "",
  }))()`);
  results.sources = [];
  const sourceButtons = await evaluate(
    `document.querySelectorAll('.source-item[data-source]:not([data-source="all"])').length`,
  );
  for (let index = 0; index < sourceButtons; index += 1) {
    await evaluate(
      `document.querySelectorAll('.source-item[data-source]:not([data-source="all"])')[${index}].click()`,
    );
    await waitFor(`document.querySelectorAll(".conv-item").length > 900`, `切换来源 ${index + 1}`, 30_000);
    results.sources.push(
      await evaluate(`(() => ({
        label: document.querySelector('.source-row.active .source-name')?.textContent?.trim() ?? "",
        convCount: document.querySelectorAll(".conv-item").length,
      }))()`),
    );
  }
  await evaluate(`document.querySelector('.source-item[data-source="all"]')?.click()`);
  await waitFor(`document.querySelectorAll(".conv-item").length > 900`, "切回全部来源", 30_000);
  await evaluate(`document.querySelector(".conv-item")?.click()`);
  await waitFor(
    `Boolean(document.querySelector(".detail-merge-notice"))`,
    "合并对话详情提示",
    30_000,
  );
  results.detailMerge = await evaluate(`(() => ({
    notice: document.querySelector(".detail-merge-notice")?.textContent?.replace(/\\s+/g, " ").trim() ?? "",
    mergedBadge: document.querySelector(".conv-item .merged-badge")?.textContent?.trim() ?? "",
  }))()`);
}

results.errors = errors;
results.ok =
  results.overview.convCount > 900 &&
  results.overview.timeCount === 7 &&
  results.overview.monthGroups > 0 &&
  results.time.active &&
  results.time.filtered > 0 &&
  results.time.filtered <= results.time.total &&
  results.time.groups > 0 &&
  results.time.allCount === results.time.total &&
  results.time.resetActive &&
  results.search.groups > 0 &&
  results.searchMore?.after > results.searchMore?.before &&
  results.detail.targetFound &&
  results.detail.marks > 0 &&
  results.detail.outlineItems > 0 &&
  results.outline.jumped &&
  results.category?.after === "学习教育" &&
  results.category?.overrides > 0 &&
  results.reload.convCount > 900 &&
  results.reload.category === "学习教育" &&
  results.stats?.cards >= 5 &&
  results.stats?.heatCells > 300 &&
  results.stats?.keywords > 0 &&
  results.protected?.pinned === true &&
  results.protected?.firstWord === "openclaw" &&
  Array.isArray(results.protected?.persisted) &&
  results.protected.persisted.includes("openclaw") &&
  results.keywordControls?.checked === true &&
  Array.isArray(results.keywordControls?.blocked) &&
  results.keywordControls.blocked.includes("users") &&
  results.keywordControls?.cloudHasUsers === false &&
  results.keywordControls?.chips > 0 &&
  Boolean(results.heatFilter?.picked?.date) &&
  results.heatFilter?.from === results.heatFilter?.picked?.date &&
  results.heatFilter?.to === results.heatFilter?.picked?.date &&
  results.heatFilter?.listCount > 0 &&
  Boolean(results.keywordSearch?.query) &&
  results.keywordSearch?.groups > 0 &&
  results.batch?.barVisible &&
  results.batch?.selected > 0 &&
  Boolean(results.export.zipFile) &&
  results.export.size > 1_000_000 &&
  results.reimport?.convCount > 900 &&
  results.reimport?.sourceCount === 2 &&
  results.dedupUi?.badges > 0 &&
  results.dedupUi?.rawSourceCounts === 0 &&
  results.dedupUi?.allSourceCount === "994" &&
  (results.dedupUi?.firstBadge ?? "").includes("合并") &&
  /多个来源/.test(results.detailMerge?.notice ?? "") &&
  results.sources?.length === 2 &&
  results.sources.every((source) => source.convCount > 900) &&
  results.sources[0].label !== results.sources[1].label;

console.log(JSON.stringify(results, null, 2));

await send("Target.closeTarget", { targetId });
socket.close();
process.exit(results.ok ? 0 : 1);
