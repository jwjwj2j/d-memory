import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = "E:/harness/deepseek-organizer/.scratch/deepseek-capabilities/probe";
const BASE = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, "");
const KEY = (process.env.DEEPSEEK_API_KEY || "").trim();
const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-flash";
const MAX_REQUESTS = 8;

if (!KEY) {
  console.error("missing DEEPSEEK_API_KEY");
  process.exit(2);
}

mkdirSync(OUT, { recursive: true });
let requestCount = 0;
const summary = [];

function next(label) {
  requestCount += 1;
  if (requestCount > MAX_REQUESTS) throw new Error(`budget exceeded at ${label}`);
  return `${String(requestCount).padStart(2, "0")}-${label}`;
}

async function paidFetch(name, url, init) {
  const label = next(name);
  const started = Date.now();
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(90_000),
  });
  const status = response.status;
  const contentType = response.headers.get("content-type") || "";
  let bodyText = "";
  let bytes = 0;
  if (contentType.includes("audio/") || contentType.includes("application/octet-stream")) {
    const buf = Buffer.from(await response.arrayBuffer());
    bytes = buf.length;
    writeFileSync(join(OUT, `${label}.wav`), buf);
  } else {
    bodyText = await response.text();
    writeFileSync(join(OUT, `${label}.txt`), bodyText);
  }
  const entry = { label, status, contentType, bytes, ms: Date.now() - started };
  summary.push(entry);
  console.log(JSON.stringify(entry));
  if (status === 401 || status === 402) {
    throw new Error(`stop on HTTP ${status}: ${bodyText.slice(0, 200)}`);
  }
  return { label, status, contentType, bodyText, bytes };
}

function parseSse(text) {
  const events = [];
  for (const block of text.replace(/\r\n/g, "\n").split("\n\n")) {
    for (const line of block.split("\n")) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try { events.push(JSON.parse(data)); } catch {}
    }
  }
  return events;
}

function compactSse(text) {
  const events = parseSse(text);
  const toolEvents = [];
  const toolCalls = [];
  const annotations = [];
  let reasoningEffort = null;
  let usage = null;
  for (const event of events) {
    const delta = event.choices?.[0]?.delta || {};
    if (delta.server_tool_event) toolEvents.push(delta.server_tool_event);
    if (delta.server_tool_calls) toolCalls.push(...delta.server_tool_calls);
    if (delta.annotations) annotations.push(...delta.annotations);
    if (event.reasoning_effort !== undefined) reasoningEffort = event.reasoning_effort;
    if (delta.reasoning_effort !== undefined) reasoningEffort = delta.reasoning_effort;
    if (event.usage) usage = event.usage;
  }
  return { eventCount: events.length, toolEvents, toolCalls, annotations, reasoningEffort, usage };
}

async function chatProbe(name, body) {
  const result = await paidFetch(name, `${BASE}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${KEY}`,
    },
    body: JSON.stringify(body),
  });
  const compact = parseSse(result.bodyText);
  writeFileSync(join(OUT, `${result.label}.json`), JSON.stringify(compactSse(result.bodyText), null, 2));
  return result;
}

function makeWav(sampleRate, seconds) {
  const samples = Math.floor(sampleRate * seconds);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    const value = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 8000);
    data.writeInt16LE(value, i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

try {
  // P1: deepseek_read_url reads links in the last user message.
  await chatProbe("readurl", {
    model: MODEL,
    messages: [{ role: "user", content: "请阅读 https://example.com 并只回答网页标题。" }],
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: 64,
    thinking: { type: "disabled" },
    tools: [{ type: "deepseek_read_url" }],
  });

  // P2: thinking + web search; watch reasoning_effort / server_tool_event.
  await chatProbe("thinking-tools", {
    model: MODEL,
    messages: [{ role: "user", content: "只搜索一次 Python 官网，然后只回答官网网址。" }],
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: 128,
    thinking: { type: "enabled" },
    tools: [{ type: "deepseek_web_search" }],
  });

  // P3: one-page rich layout OCR.
  const image = readFileSync(join(OUT, "ocr-table.png"));
  const ocrForm = new FormData();
  ocrForm.set("purpose", "rich_layout_recognition");
  ocrForm.set("file", new Blob([image], { type: "image/png" }), "ocr-table.png");
  const ocr = await paidFetch("ocr-rich", `${BASE}/v1/tools/ocr`, {
    method: "POST",
    headers: { authorization: `Bearer ${KEY}` },
    body: ocrForm,
  });
  writeFileSync(join(OUT, `${ocr.label}.json`), JSON.stringify(JSON.parse(ocr.bodyText), null, 2));

  // P4: ASR accepts 16 kHz and 44.1 kHz PCM WAV per docs; verify both.
  for (const rate of [16000, 44100]) {
    const form = new FormData();
    form.set("file", new Blob([makeWav(rate, 3)], { type: "audio/wav" }), `tone-${rate}.wav`);
    const asr = await paidFetch(`asr-${rate}`, `${BASE}/v1/tools/asr`, {
      method: "POST",
      headers: { authorization: `Bearer ${KEY}` },
      body: form,
    });
    try {
      writeFileSync(join(OUT, `${asr.label}.json`), JSON.stringify(JSON.parse(asr.bodyText), null, 2));
    } catch {}
  }

  // P5: five tiny 1x1 PNGs, no large base64.
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";
  const parts = [{ type: "text", text: "只回答收到几张图。" }];
  for (let i = 0; i < 5; i += 1) {
    parts.push({ type: "image_url", image_url: { url: `data:image/png;base64,${png}` } });
  }
  const img = await paidFetch("image-limit", `${BASE}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${KEY}`,
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: "user", content: parts }],
      stream: false,
      max_tokens: 32,
      thinking: { type: "disabled" },
    }),
  });
  try {
    writeFileSync(join(OUT, `${img.label}.json`), JSON.stringify(JSON.parse(img.bodyText), null, 2));
  } catch {}

  // TTS probe: short text, one request.
  const tts = await paidFetch("tts-short", `${BASE}/v1/tools/tts`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${KEY}`,
    },
    body: JSON.stringify({
      text: "探针测试。",
      voice_id: "stella",
      format: "wav",
      filter_markdown: true,
    }),
  });
  writeFileSync(join(OUT, "tts-short-meta.json"), JSON.stringify({
    status: tts.status,
    contentType: tts.contentType,
    bytes: tts.bytes,
  }, null, 2));

  writeFileSync(join(OUT, "request-summary.json"), JSON.stringify({ requestCount, summary }, null, 2));
  console.log(`done: ${requestCount} requests`);
} catch (error) {
  writeFileSync(join(OUT, "request-summary.json"), JSON.stringify({ requestCount, summary, error: String(error) }, null, 2));
  console.error(String(error));
  process.exit(1);
}
