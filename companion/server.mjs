#!/usr/bin/env node
/**
 * DeepSeek 对话整理器 · 桌面中转服务（零依赖 Node 版）
 *
 * 这是 Tauri 客户端的可运行替代实现：扩展把 AES-GCM 加密后的 JSON POST 到
 * http://127.0.0.1:34567/api/import，本服务解密后落盘；网页版通过
 * /api/latest 一键同步。服务只监听回环地址，不记录对话正文。
 *
 * 启动：node companion/server.mjs
 */
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, "data");
const LATEST_FILE = path.join(DATA_DIR, "latest.json");
const PORT = Number(process.env.COMPANION_PORT ?? 34567);
const MAX_BODY = 96 * 1024 * 1024;

const sessionKey = crypto.randomBytes(32);
const sessionToken = crypto.randomBytes(24).toString("hex");
const DEEPSEEK_ORIGIN = "https://chat.deepseek.com";
const ALLOWED_ORIGINS = new Set([
  DEEPSEEK_ORIGIN,
  "tauri://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
  "http://localhost:1420",
  "http://127.0.0.1:1420",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
]);

function requestOrigin(request) {
  const origin = request.headers.origin;
  return typeof origin === "string" ? origin : "";
}

function isExtensionOrigin(origin) {
  return origin.startsWith("chrome-extension://") || origin.startsWith("moz-extension://");
}

function allowedOrigin(request) {
  const origin = requestOrigin(request);
  return ALLOWED_ORIGINS.has(origin) || isExtensionOrigin(origin) ? origin : "";
}

function baseHeaders(request) {
  const origin = allowedOrigin(request);
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-private-network": "true",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  };
  if (origin) {
    headers["access-control-allow-origin"] = origin;
    headers.vary = "Origin";
  }
  return headers;
}

function json(request, response, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  response.writeHead(status, { ...baseHeaders(request), "content-length": body.length });
  response.end(body);
}

function cors(request, response) {
  if (!allowedOrigin(request)) {
    response.writeHead(403, baseHeaders(request));
    response.end();
    return;
  }
  response.writeHead(204, {
    ...baseHeaders(request),
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-session-token",
    "access-control-allow-private-network": "true",
    "access-control-max-age": "600",
  });
  response.end();
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("请求体超过 96MB"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function decrypt(body) {
  const iv = Buffer.from(body.iv, "base64");
  const ciphertext = Buffer.from(body.data, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", sessionKey, iv);
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const plaintext = Buffer.concat([
    decipher.update(ciphertext.subarray(0, ciphertext.length - 16)),
    decipher.final(),
  ]);
  return JSON.parse(plaintext.toString("utf8"));
}

async function handleImport(request, response) {
  if (request.method !== "POST") return json(request, response, 405, { ok: false, error: "POST only" });
  const raw = await readBody(request);
  let body;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    return json(request, response, 400, { ok: false, error: "请求体不是 JSON" });
  }
  if (body.token !== sessionToken) {
    return json(request, response, 403, { ok: false, error: "会话令牌不匹配，请在扩展里重新发送" });
  }
  let payload;
  if (Array.isArray(body.conversations)) {
    payload = body.conversations;
  } else {
    try {
      payload = decrypt(body);
    } catch {
      return json(request, response, 400, { ok: false, error: "AES-GCM 解密失败" });
    }
  }
  if (!Array.isArray(payload) && !Array.isArray(payload?.conversations)) {
    return json(request, response, 400, { ok: false, error: "数据格式不正确" });
  }
  const fileName = typeof body.fileName === "string" ? body.fileName : "extension-import.json";
  const record = {
    fileName,
    payload,
    importedAt: new Date().toISOString(),
    conversationCount: Array.isArray(payload) ? payload.length : payload.conversations.length,
  };
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(LATEST_FILE, JSON.stringify(record), "utf8");
  await fs.writeFile(
    path.join(DATA_DIR, `import-${Date.now()}.json`),
    JSON.stringify(record),
    "utf8",
  );
  console.log(`[import] ${fileName} · ${record.conversationCount} 条对话 · ${new Date().toLocaleString()}`);
  return json(request, response, 200, { ok: true, conversationCount: record.conversationCount });
}

async function handleLatest(request, response) {
  try {
    const raw = await fs.readFile(LATEST_FILE, "utf8");
    return json(request, response, 200, JSON.parse(raw));
  } catch {
    return json(request, response, 404, { ok: false, error: "还没有收到扩展数据" });
  }
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${PORT}`);
  if (request.method === "OPTIONS") return cors(request, response);
  const origin = requestOrigin(request);
  try {
    if (url.pathname === "/api/health") {
      return json(request, response, 200, { ok: true, name: "deepseek-organizer-companion", port: PORT });
    }
    if (url.pathname === "/api/session") {
      if (origin !== DEEPSEEK_ORIGIN && !isExtensionOrigin(origin)) {
        return json(request, response, 403, { ok: false, error: "origin not allowed" });
      }
      return json(request, response, 200, {
        ok: true,
        token: sessionToken,
        key: sessionKey.toString("base64"),
        algorithm: "AES-256-GCM",
      });
    }
    if (url.pathname === "/api/sync-token") {
      if (origin !== "tauri://localhost" && origin !== "http://tauri.localhost" && origin !== "https://tauri.localhost" && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
        return json(request, response, 403, { ok: false, error: "origin not allowed" });
      }
      return json(request, response, 200, { ok: true, token: sessionToken });
    }
    if (url.pathname === "/api/import") {
      if (origin !== DEEPSEEK_ORIGIN && !isExtensionOrigin(origin)) {
        return json(request, response, 403, { ok: false, error: "origin not allowed" });
      }
      return await handleImport(request, response);
    }
    if (url.pathname === "/api/latest") {
      const token = url.searchParams.get("token") ?? request.headers["x-session-token"];
      if (token !== sessionToken) {
        return json(request, response, 403, { ok: false, error: "token required" });
      }
      return await handleLatest(request, response);
    }
    return json(request, response, 404, { ok: false, error: "not found" });
  } catch (error) {
    console.error("[error]", error instanceof Error ? error.message : error);
    return json(request, response, 500, { ok: false, error: "internal error" });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("DeepSeek 对话整理器 · 桌面中转服务");
  console.log(`  地址：http://127.0.0.1:${PORT}`);
  console.log("  扩展：点击「发送到桌面」；网页版：点击顶栏「⇅ 同步」。");
  console.log("  只监听回环地址，不上传、不记录对话正文。");
});
