/**
 * 浏览器冒烟测试（默认 Microsoft Edge；Chrome 137+ 已禁用 --load-extension）：
 *
 *  1. 在真实 Chromium 浏览器中加载 dist/chrome 未打包扩展
 *  2. 用本地 HTTPS + host-resolver 伪造 chat.deepseek.com，写入真实结构的 IndexedDB
 *  3. 通过 Popup 页面向 Content Script 发消息，验证真实浏览器里的 IndexedDB 读取
 *  4. 验证 Popup 能恢复 storage.local 缓存并导出 ZIP（manifest.json / README.md / Markdown）
 *
 * 真实登录页无法自动化，因此第 2 步用与实测结构一致的 fixture 代替。
 *
 * 用法：npm run test:smoke
 * 可选环境变量：BROWSER_PATH、SMOKE_HEADED=1
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import selfsigned from "selfsigned";

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const BROWSER =
  process.env.BROWSER_PATH ||
  process.env.CHROME_PATH ||
  (existsSync(EDGE_PATH) ? EDGE_PATH : CHROME_PATH);

const CDP_PORT = 9333;
const ROOT = process.cwd();
const DIST = path.join(ROOT, "dist", "chrome");
const PROFILE = path.join(ROOT, ".tmp-smoke");
const DOWNLOADS = path.join(PROFILE, "downloads");

const SAMPLE_CONVERSATIONS = [
  {
    sessionId: "2d12fcb2-2428-4b91-9a4c-97df1958a0f3",
    title: "接口联调 / 报错",
    createdAt: 1730000000500,
    updatedAt: 1730000100000,
    messages: [
      { role: "user", content: "帮我看看这个 API 报错", createdAt: 1730000001500 },
      { role: "assistant", content: "先检查请求头里的 Authorization", createdAt: 1730000005000 },
    ],
  },
  {
    sessionId: "9b0d8669-3ac4-4e56-8f1f-e0fd95738f22",
    title: "论文开题",
    createdAt: 1730100000000,
    messages: [{ role: "user", content: "论文开题报告怎么写", createdAt: 1730100001000 }],
  },
];

const FIXTURE_RECORDS = [
  [
    "session-1",
    {
      id: "session-1",
      data: {
        chat_session: {
          id: "session-1",
          title: "接口联调记录",
          title_type: "SYSTEM",
          model_type: "default",
          inserted_at: 1730000000.5,
          updated_at: 1730000100.25,
          current_message_id: 102,
          chat_messages: [
            {
              message_id: 101,
              parent_id: null,
              role: "USER",
              status: "FINISHED",
              // 新版 DeepSeek 把正文放在 fragments 里，不再有 content 字段。
              fragments: [
                { id: 1, type: "FILE", files: [{ file_name: "error.png", file_size: 2048 }] },
                { id: 2, type: "REQUEST", content: "帮我看看这个 API 报错：请求返回 401" },
              ],
              inserted_at: 1730000001.5,
            },
            {
              message_id: 102,
              parent_id: 101,
              role: "ASSISTANT",
              status: "FINISHED",
              fragments: [
                { id: 3, type: "THINK", content: "先看鉴权头。" },
                {
                  id: 4,
                  type: "SEARCH",
                  results: [{ url: "https://example.com/auth", title: "鉴权说明" }],
                },
                {
                  id: 5,
                  type: "RESPONSE",
                  content: "先检查请求头里的 Authorization 是否带上了 Bearer 前缀。",
                },
              ],
              inserted_at: 1730000005.75,
            },
          ],
        },
      },
    },
  ],
  [
    "session-2",
    {
      id: "session-2",
      data: {
        chat_session: {
          id: "session-2",
          title: "论文开题",
          inserted_at: 1730100000.5,
          updated_at: 1730100100.5,
          chat_messages: [
            {
              message_id: 201,
              role: "USER",
              status: "FINISHED",
              content: "论文开题报告怎么写",
              inserted_at: 1730100001.5,
            },
          ],
        },
      },
    },
  ],
  ["junk-record", { foo: "bar" }],
];

// ---------------------------------------------------------------------------
// 最小 CDP 客户端（Node 24 自带 WebSocket / fetch）
// ---------------------------------------------------------------------------
class CdpSession {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", (event) =>
        reject(new Error(`CDP 连接失败: ${event?.message ?? "unknown"}`))
      );
    });
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (!message.id) return;
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(`${message.error.message} (${pending.method})`));
      else pending.resolve(message.result);
    });
  }

  static async open(wsUrl) {
    const session = new CdpSession(new WebSocket(wsUrl));
    await session.ready;
    return session;
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result?.value;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function waitForCdp() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (response.ok) return response.json();
    } catch {
      // 浏览器还没起来
    }
    await sleep(200);
  }
  throw new Error("CDP 未在 12 秒内就绪");
}

async function newTab(url) {
  const response = await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${url}`, { method: "PUT" });
  if (!response.ok) throw new Error(`创建标签页失败: ${response.status}`);
  return response.json();
}

async function openPage(url) {
  const target = await newTab(url);
  const session = await CdpSession.open(target.webSocketDebuggerUrl);
  await session.send("Page.enable").catch(() => undefined);
  await session.send("Runtime.enable").catch(() => undefined);
  await sleep(500);
  return session;
}

// ---------------------------------------------------------------------------
// 本地 HTTPS fixture
// ---------------------------------------------------------------------------
function fixtureHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>DeepSeek fixture</title></head>
<body>
<h1>chat.deepseek.com fixture</h1>
<pre id="status">seeding...</pre>
<script>
const DB_NAME = "deepseek-chat";
const STORE_NAME = "history-message";

(async () => {
  try {
    const response = await fetch("/records.json");
    if (!response.ok) throw new Error("records.json " + response.status);
    const RECORDS = await response.json();
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      for (const [key, value] of RECORDS) store.put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    document.querySelector("#status").textContent = "ready";
    window.__deepseekFixtureReady = true;
  } catch (error) {
    document.querySelector("#status").textContent = "error: " + error.message;
    window.__deepseekFixtureError = String(error && error.message ? error.message : error);
  }
})();
</script>
</body>
</html>`;
}

async function startFixtureServer(records = FIXTURE_RECORDS) {
  const pems = await selfsigned.generate([{ name: "commonName", value: "chat.deepseek.com" }], {
    days: 1,
    keySize: 2048,
  });
  const server = https.createServer({ key: pems.private, cert: pems.cert }, (request, response) => {
    if (request.url === "/favicon.ico") {
      response.writeHead(204);
      response.end();
      return;
    }
    if (request.url === "/records.json") {
      response.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      response.end(JSON.stringify(records));
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(fixtureHtml());
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return { server, port: server.address().port };
}

// ---------------------------------------------------------------------------
// 扩展 ID
// ---------------------------------------------------------------------------
function extensionIdFor(pathValue) {
  const hash = createHash("sha256").update(pathValue, "utf8").digest("hex").slice(0, 32);
  return [...hash].map((char) => String.fromCharCode(97 + Number.parseInt(char, 16))).join("");
}

function candidateExtensionIds() {
  const variants = [DIST, DIST.replace(/\\/g, "/"), DIST.toLowerCase()];
  return [...new Set(variants.map(extensionIdFor))];
}

async function findExtensionId() {
  for (const id of candidateExtensionIds()) {
    const page = await openPage(`chrome-extension://${id}/src/popup/index.html`);
    try {
      if ((await page.evaluate("document.title")) === "DeepSeek 对话整理器") return id;
    } catch {
      // 继续尝试
    } finally {
      page.close();
    }
  }

  const internals = await openPage("chrome://extensions-internals/");
  try {
    await sleep(800);
    const text = await internals.evaluate("document.body?.innerText ?? ''");
    for (const marker of ["DeepSeek 对话整理器", "deepseek-organizer", "dist\\\\chrome"]) {
      const index = text.indexOf(marker);
      if (index < 0) continue;
      const before = text.slice(Math.max(0, index - 4000), index);
      const matches = [...before.matchAll(/"id":\s*"([a-p]{32})"/g)];
      if (matches.length > 0) return matches[matches.length - 1][1];
    }
  } finally {
    internals.close();
  }

  throw new Error("未能定位扩展 ID（浏览器可能未加载未打包扩展）");
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
async function main() {
  if (!existsSync(BROWSER)) throw new Error(`找不到浏览器: ${BROWSER}`);
  if (!existsSync(path.join(DIST, "manifest.json"))) {
    throw new Error("请先运行 npm run build:chrome");
  }

  rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(DOWNLOADS, { recursive: true });

  const recordsPath = process.env.SMOKE_RECORDS;
  const records = recordsPath ? JSON.parse(readFileSync(recordsPath, "utf8")) : FIXTURE_RECORDS;
  // FIXTURE_RECORDS 已经是 [key, value]；真实记录是纯对象，需要补 key。
  const fixtureRecords = recordsPath
    ? records.map((record, index) => [`record-${index}`, record])
    : records;
  const usingRealRecords = Boolean(recordsPath);
  const fixture = await startFixtureServer(fixtureRecords);
  console.log(`[smoke] fixture server: https://chat.deepseek.com:443 -> 127.0.0.1:${fixture.port}`);
  if (usingRealRecords) console.log(`[smoke] 使用真实记录: ${recordsPath} (${records.length} 条)`);
  console.log(`[smoke] 浏览器: ${BROWSER}`);

  const headed = process.env.SMOKE_HEADED === "1";
  const browser = spawn(
    BROWSER,
    [
      ...(headed
        ? ["--window-position=-32000,-32000", "--window-size=1280,900"]
        : ["--headless=new"]),
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--allow-insecure-localhost",
      "--ignore-certificate-errors",
      `--host-resolver-rules=MAP chat.deepseek.com:443 127.0.0.1:${fixture.port}`,
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${PROFILE}`,
      `--load-extension=${DIST}`,
      `--disable-extensions-except=${DIST}`,
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  let browserSession;
  let fixturePage;
  let popup;
  try {
    const version = await waitForCdp();
    browserSession = await CdpSession.open(version.webSocketDebuggerUrl);
    await browserSession.send("Browser.setDownloadBehavior", {
      behavior: "allow",
      downloadPath: DOWNLOADS,
    });

    const extensionId = await findExtensionId();
    console.log(`[smoke] 扩展已加载: ${extensionId}`);

    // 1) 本地伪造 chat.deepseek.com，写入真实结构的 IndexedDB
    fixturePage = await openPage("https://chat.deepseek.com/");
    let fixtureReady = false;
    for (let attempt = 0; attempt < 300; attempt += 1) {
      fixtureReady = await fixturePage.evaluate("window.__deepseekFixtureReady === true");
      if (fixtureReady) break;
      const fixtureError = await fixturePage.evaluate("window.__deepseekFixtureError ?? ''");
      if (fixtureError) throw new Error(`fixture 写入失败: ${fixtureError}`);
      await sleep(100);
    }
    if (!fixtureReady) {
      const diagnostics = await fixturePage.evaluate(`JSON.stringify({
        href: location.href,
        title: document.title,
        text: (document.body?.innerText ?? "").slice(0, 300)
      })`);
      throw new Error(`fixture IndexedDB 未就绪: ${diagnostics}`);
    }
    await sleep(500);

    // 2) 从 Popup 页面给 Content Script 发消息，验证真实浏览器中的 IndexedDB 读取
    popup = await openPage(`chrome-extension://${extensionId}/src/popup/index.html`);
    const readJson = await popup.evaluate(`(async () => {
      const tabs = await chrome.tabs.query({ url: "https://chat.deepseek.com/*" });
      if (!tabs.length) return JSON.stringify({ error: "no fixture tab" });
      const response = await chrome.tabs.sendMessage(tabs[0].id, { type: "DEEPSEEK_REQUEST_READ" });
      const legacyRangeResponse = await chrome.tabs.sendMessage(tabs[0].id, {
        type: "DEEPSEEK_REQUEST_READ",
        payload: { range: "today" }
      });
      return JSON.stringify({
        ok: response?.ok,
        error: response?.error,
        diagnostic: response?.diagnostic?.rawText,
        legacyRangeCount: legacyRangeResponse?.conversations?.length,
        conversations: (response?.conversations ?? []).map((conversation) => ({
          id: conversation.sessionId,
          title: conversation.title,
          createdAt: conversation.createdAt,
          messages: conversation.messages.map((message) => ({
            role: message.role,
            content: message.content,
            createdAt: message.createdAt,
            thinking: message.thinking,
            sources: message.sources?.length ?? 0,
            attachments: message.attachments?.length ?? 0
          }))
        }))
      });
    })()`);

    const read = JSON.parse(readJson);
    if (!read.ok) throw new Error(`Content Script 读取失败: ${read.error ?? readJson}`);
    const expectedConversations = usingRealRecords ? records.length : 2;
    if (read.conversations.length !== expectedConversations) {
      throw new Error(
        `真实浏览器读取数量异常: ${read.conversations.length}，预期 ${expectedConversations}；诊断=${String(
          read.diagnostic
        ).slice(0, 1200)}`
      );
    }
    const totalMessages = read.conversations.reduce(
      (sum, conversation) => sum + conversation.messages.length,
      0
    );
    if (usingRealRecords) {
      if (totalMessages < 1000) throw new Error(`真实记录消息数异常: ${totalMessages}`);
      const withFragments = read.conversations.filter((conversation) =>
        conversation.messages.some((message) => message.thinking || message.sources > 0)
      ).length;
      if (withFragments < 10) throw new Error(`fragments 解析异常，仅 ${withFragments} 条对话带思考/来源`);
      if (!String(read.diagnostic).includes("history-message")) throw new Error("诊断信息缺少 store 名");
      console.log(
        `[smoke] 真实浏览器读取真实 IndexedDB 通过: ${read.conversations.length} 条对话 / ${totalMessages} 条消息 / ${withFragments} 条含思考或来源`
      );
    } else {
      if (read.legacyRangeCount !== 2) {
        throw new Error(`旧的时间筛选 payload 应被忽略并返回全量 2 条，实际 ${read.legacyRangeCount}`);
      }
      const apiConversation = read.conversations.find((item) => item.title === "接口联调记录");
      if (!apiConversation) throw new Error("未读到 fixture 中的「接口联调记录」");
      if (apiConversation.messages[0]?.role !== "user") throw new Error("USER 角色未正确归一化");
      if (apiConversation.messages[1]?.role !== "assistant") throw new Error("ASSISTANT 角色未正确归一化");
      if (apiConversation.createdAt !== 1730000000500) throw new Error("inserted_at 未正确转成毫秒");
      if (apiConversation.messages[0]?.content !== "帮我看看这个 API 报错：请求返回 401") {
        throw new Error("fragments 中的 REQUEST 正文未解析");
      }
      if (apiConversation.messages[0]?.attachments !== 1) throw new Error("fragments 中的 FILE 附件未解析");
      if (apiConversation.messages[1]?.thinking !== "先看鉴权头。") throw new Error("fragments 中的 THINK 未解析");
      if (apiConversation.messages[1]?.sources !== 1) throw new Error("fragments 中的 SEARCH 来源未解析");
      if (!String(read.diagnostic).includes("history-message")) throw new Error("诊断信息缺少 store 名");
      console.log(`[smoke] 真实浏览器 IndexedDB 读取通过: ${read.conversations.length} 条对话`);
    }

    // 2.5) SPA 新对话：写入新记录 + pushState，再发 RESET_READ，必须读到新分支
    if (!usingRealRecords) {
      const newRecord = {
        id: "session-new",
        data: {
          chat_session: {
            id: "session-new",
            title: "新开的对话",
            inserted_at: 1730000100,
            current_message_id: "new-2",
          },
          chat_messages: [
            {
              message_id: "new-1",
              parent_id: null,
              role: "USER",
              inserted_at: 1730000101,
              fragments: [{ type: "REQUEST", content: "新对话里的问题" }],
            },
            {
              message_id: "new-2",
              parent_id: "new-1",
              role: "ASSISTANT",
              inserted_at: 1730000102,
              fragments: [{ type: "RESPONSE", content: "新对话里的回答" }],
            },
          ],
        },
      };
      const navigated = await fixturePage.evaluate(`(async () => {
        const request = indexedDB.open("deepseek-chat", 1);
        const db = await new Promise((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const transaction = db.transaction("history-message", "readwrite");
        transaction.objectStore("history-message").put(
          ${JSON.stringify(newRecord)},
          "session-new"
        );
        await new Promise((resolve, reject) => {
          transaction.oncomplete = resolve;
          transaction.onerror = () => reject(transaction.error);
        });
        db.close();
        history.pushState({}, "", "/a/chat/s/session-new");
        return location.pathname;
      })()`);
      await sleep(1200);

      const resetJson = await popup.evaluate(`(async () => {
        const tabs = await chrome.tabs.query({ url: "https://chat.deepseek.com/*" });
        if (!tabs.length) return JSON.stringify({ error: "no fixture tab" });
        const response = await chrome.tabs.sendMessage(tabs[0].id, { type: "DEEPSEEK_RESET_READ" });
        const added = (response?.conversations ?? []).find(
          (conversation) => conversation.sessionId === "session-new"
        );
        return JSON.stringify({
          ok: response?.ok,
          count: (response?.conversations ?? []).length,
          currentMessageId: added?.currentMessageId,
          messageCount: added?.messages?.length,
          assistantText: added?.messages?.[1]?.content,
        });
      })()`);
      const reset = JSON.parse(resetJson);
      if (navigated !== "/a/chat/s/session-new") {
        throw new Error(`SPA pushState 未生效: ${navigated}`);
      }
      if (!reset.ok || reset.count !== 3) {
        throw new Error(`RESET_READ 未读到新对话: ${resetJson}`);
      }
      if (reset.currentMessageId !== "new-2" || reset.messageCount !== 2) {
        throw new Error(`新对话活动分支异常: ${resetJson}`);
      }
      console.log("[smoke] SPA 路由 + RESET_READ 新对话通过");
    }

    // 3) Popup 一个「读取并发送」按钮：恢复缓存 → 全量读取 → AES POST 到本机中转
    const receivedImports = [];
    const companion = http.createServer((request, response) => {
      const headers = {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "content-type",
      };
      if (request.method === "OPTIONS") {
        response.writeHead(204, headers);
        response.end();
        return;
      }
      if (request.url === "/api/session") {
        response.writeHead(200, { ...headers, "content-type": "application/json" });
        response.end(
          JSON.stringify({
            token: "smoke-token",
            key: Buffer.alloc(32, 7).toString("base64"),
          })
        );
        return;
      }
      if (request.url === "/api/import" && request.method === "POST") {
        const chunks = [];
        request.on("data", (chunk) => chunks.push(chunk));
        request.on("end", () => {
          receivedImports.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          response.writeHead(200, { ...headers, "content-type": "application/json" });
          response.end(JSON.stringify({ ok: true }));
        });
        return;
      }
      response.writeHead(404, headers);
      response.end();
    });
    await new Promise((resolve, reject) => {
      companion.once("error", reject);
      companion.listen(34567, "127.0.0.1", resolve);
    });

    try {
      let autoCount = 0;
      // 自动增量同步依赖 /s/<id> 路由；真实记录 fixture 没有路由，由默认 fixture 覆盖该断言
      if (!usingRealRecords) {
        // 自动增量同步：模拟 AI 回复完成后聊天区发生 DOM 变化，3 秒防抖后静默 POST
        await fixturePage.evaluate(`(() => {
          const host = document.querySelector('main') ?? document.body;
          const node = document.createElement('div');
          node.className = 'chat-message-auto-sync';
          node.textContent = 'AI 回复完成';
          host.appendChild(node);
          return location.pathname;
        })()`);
        for (let attempt = 0; attempt < 45 && receivedImports.length === 0; attempt += 1) {
          await sleep(200);
        }
        if (receivedImports.length === 0) {
          throw new Error("MutationObserver 自动同步 9 秒内没有发送数据");
        }
        const autoPayload = receivedImports[0];
        if (!String(autoPayload.fileName ?? "").includes("deepseek-live-session-new")) {
          throw new Error(`自动同步文件名异常: ${JSON.stringify(autoPayload)}`);
        }
        console.log("[smoke] MutationObserver 3 秒防抖自动增量同步通过");
        autoCount = receivedImports.length;
      }

      await popup.evaluate(
        `chrome.storage.local.set({ cachedConversations: ${JSON.stringify(
          SAMPLE_CONVERSATIONS
        )}, cachedAt: Date.now() }).then(() => true)`
      );
      await popup.send("Page.reload");
      await sleep(1000);

      const summary = await popup.evaluate("document.querySelector('#summary')?.textContent ?? ''");
      if (!summary.includes("2 条对话")) throw new Error(`Popup 未恢复缓存: ${summary}`);
      const oneButton = await popup.evaluate(
        "document.querySelectorAll('.actions button').length"
      );
      if (oneButton !== 1) throw new Error(`Popup 应只有一个操作按钮，实际 ${oneButton}`);

      await popup.evaluate("document.querySelector('#btn-read-send').click()");
      for (
        let attempt = 0;
        attempt < 150 && receivedImports.length <= autoCount;
        attempt += 1
      ) {
        await sleep(200);
      }
      if (receivedImports.length <= autoCount) {
        throw new Error("20 秒内没有收到扩展按钮发送的数据");
      }
      const payload = receivedImports[autoCount];
      if (payload.token !== "smoke-token") throw new Error("扩展发送的 token 不正确");
      if (!payload.iv || !payload.data || String(payload.data).length < 100) {
        throw new Error("扩展没有发送 AES-GCM 加密载荷");
      }
      const status = await popup.evaluate("document.querySelector('#status-text')?.textContent ?? ''");
      if (!status.includes("已发送")) throw new Error(`Popup 未显示发送成功: ${status}`);
      console.log("[smoke] Popup 读取并发送 + AES POST 通过");
      console.log("[smoke] PASS");
    } finally {
      await new Promise((resolve) => companion.close(resolve));
    }
  } finally {
    popup?.close();
    fixturePage?.close();
    browserSession?.close();
    browser.kill();
    spawnSync("taskkill", ["/PID", String(browser.pid), "/T", "/F"], { stdio: "ignore" });
    fixture.server.close();
    await sleep(900);
    try {
      rmSync(PROFILE, { recursive: true, force: true });
    } catch {
      // Edge 子进程释放 profile 有延迟；功能断言已通过，清理失败不改变结果。
    }
  }
}

main().catch((error) => {
  console.error("[smoke] FAIL:", error.message);
  process.exitCode = 1;
});
