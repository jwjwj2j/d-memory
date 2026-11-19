import { readFileSync, writeFileSync } from "node:fs";

const OUT = "E:/harness/deepseek-organizer/.scratch/deepseek-capabilities/probe";
const BASE = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, "");
const KEY = (process.env.DEEPSEEK_API_KEY || "").trim();
if (!KEY) throw new Error("missing DEEPSEEK_API_KEY");

const png = readFileSync(`${OUT}/one.png`).toString("base64");
const parts = [{ type: "text", text: "只回答收到几张图。" }];
for (let i = 0; i < 5; i += 1) {
  parts.push({ type: "image_url", image_url: { url: `data:image/png;base64,${png}` } });
}

const response = await fetch(`${BASE}/chat/completions`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${KEY}` },
  body: JSON.stringify({
    model: process.env.DEEPSEEK_MODEL || "deepseek-flash",
    messages: [{ role: "user", content: parts }],
    stream: false,
    max_tokens: 32,
    thinking: { type: "disabled" },
  }),
  signal: AbortSignal.timeout(90_000),
});
const text = await response.text();
writeFileSync(`${OUT}/08-image-limit-retry.json`, JSON.stringify({
  status: response.status,
  contentType: response.headers.get("content-type"),
  body: (() => { try { return JSON.parse(text); } catch { return text; } })(),
}, null, 2));
console.log(JSON.stringify({ status: response.status, bytes: text.length }));
if (response.status === 401 || response.status === 402) process.exit(2);
