/**
 * 本地文件取文本：不依赖服务端，覆盖日常工作里最常见的格式。
 *
 * - 纯文本：txt / md / csv / tsv / json / xml / yaml / log / 源码等，直接读
 * - OOXML：docx / xlsx / pptx —— 解 ZIP 后取 XML 正文（浏览器自带 deflate-raw）
 * - ODF：odt / ods / odp —— 同样解 ZIP，取 content.xml
 * - EPUB：解 ZIP 后取 XHTML 正文
 * - HTML / SVG：剥标签；RTF：剥控制字
 * - PDF：先试本地解析文本流；解不出可读文本时返回 null，交给 OCR 入口
 * - 图片：不在本模块处理，走图像/OCR 链路
 *
 * 解出来的正文统一在调用方裁到 20000 字。
 */
export type FileKind = "text" | "ooxml" | "odf" | "epub" | "html" | "rtf" | "pdf" | "image" | "legacy" | "unknown";

const TEXT_EXTENSIONS = new Set([
  "txt", "text", "md", "markdown", "mdx", "csv", "tsv", "json", "jsonl", "ndjson", "xml", "html", "htm",
  "yaml", "yml", "toml", "ini", "cfg", "conf", "log", "srt", "vtt", "tex", "sql", "sh", "bash", "ps1",
  "bat", "cmd", "py", "js", "mjs", "cjs", "ts", "tsx", "jsx", "java", "kt", "go", "rs", "c", "h", "cpp",
  "hpp", "cs", "php", "rb", "swift", "lua", "dart", "r", "m", "scala", "vue", "gradle", "properties",
  "eml", "ics", "vcf", "svg",
]);

const ODF_EXTENSIONS = new Set(["odt", "ods", "odp", "odg"]);
/** Office 97-2003 与 WPS 老格式是 OLE2 复合文档，取正文需要额外的解析器，这里给出明确指引。 */
const LEGACY_EXTENSIONS = new Set(["doc", "xls", "ppt", "wps", "et", "dps"]);

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "heic", "avif"]);

export function fileExtension(name: string): string {
  const match = /\.([^.\\/]+)$/.exec(name.trim());
  return match ? match[1].toLowerCase() : "";
}

export function classifyFile(file: { name: string; type?: string }): FileKind {
  const ext = fileExtension(file.name);
  if (ext) {
    if (TEXT_EXTENSIONS.has(ext)) return ext === "html" || ext === "htm" || ext === "svg" ? "html" : "text";
    if (ext === "docx" || ext === "xlsx" || ext === "pptx") return "ooxml";
    if (ODF_EXTENSIONS.has(ext)) return "odf";
    if (LEGACY_EXTENSIONS.has(ext)) return "legacy";
    if (ext === "epub") return "epub";
    if (ext === "rtf") return "rtf";
    if (ext === "pdf") return "pdf";
    if (IMAGE_EXTENSIONS.has(ext)) return "image";
  }
  const mime = (file.type ?? "").toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("text/")) return mime.includes("html") ? "html" : "text";
  if (mime === "application/json") return "text";
  if (mime.includes("wordprocessingml") || mime.includes("spreadsheetml") || mime.includes("presentationml")) return "ooxml";
  if (mime === "application/epub+zip") return "epub";
  if (mime === "application/rtf") return "rtf";
  return "unknown";
}

export class FileExtractError extends Error {
  readonly reason: "unsupported" | "empty" | "broken";
  constructor(reason: "unsupported" | "empty" | "broken", message: string) {
    super(message);
    this.name = "FileExtractError";
    this.reason = reason;
  }
}

/** 支持格式清单：报错文案与设置页说明共用一份，避免两边漂移。 */
export const SUPPORTED_FILE_HINT =
  "支持 txt / md / csv / json / xml / yaml / 日志 / 源码、docx / xlsx / pptx、odt / ods / odp、pdf、epub、html、rtf 与常见图片";

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

/** 剥 HTML/XHTML 标签，保留段落与列表换行。 */
export function stripMarkup(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|section)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "- ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** RTF：丢掉控制字与分组，保留 \par 换行与可见文字。 */
export function stripRtf(rtf: string): string {
  const noHex = rtf.replace(/\\'([0-9a-f]{2})/gi, (_, hex: string) => {
    const code = parseInt(hex, 16);
    return code >= 0x20 && code < 0x7f ? String.fromCharCode(code) : "";
  });
  return decodeEntities(
    noHex
      .replace(/\\u(-?\d+)\s*\?/g, (_, code: string) => {
        const value = Number(code);
        return String.fromCharCode(value < 0 ? value + 65536 : value);
      })
      .replace(/\{\\\*[^{}]*\}/g, "")
      .replace(/\\par[d]?/g, "\n")
      .replace(/\\tab/g, "\t")
      .replace(/\\[a-z]+-?\d*\s?/gi, "")
      .replace(/\\[{}\\]/g, (token) => token.slice(1))
      .replace(/[{}]/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function u16(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}
function u32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

/** 极简 ZIP 读取：够取 OOXML / EPUB 里的 XML 条目；支持 stored 与 deflate。 */
export async function readZipEntries(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let offset = bytes.byteLength - 22; offset >= Math.max(0, bytes.byteLength - 65557); offset -= 1) {
    if (u32(view, offset) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new FileExtractError("broken", "压缩包结构损坏，无法读取");
  const count = u16(view, eocd + 10);
  const cdOffset = u32(view, eocd + 16);
  const entries = new Map<string, Uint8Array>();
  const decoder = new TextDecoder("utf-8");
  let cursor = cdOffset;
  for (let index = 0; index < count; index += 1) {
    if (u32(view, cursor) !== 0x02014b50) break;
    const method = u16(view, cursor + 10);
    const compressedSize = u32(view, cursor + 20);
    const nameLength = u16(view, cursor + 28);
    const extraLength = u16(view, cursor + 30);
    const commentLength = u16(view, cursor + 32);
    const localOffset = u32(view, cursor + 42);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    cursor += 46 + nameLength + extraLength + commentLength;
    if (!/\.(xml|rels|xhtml|htm|html)$/i.test(name)) continue;
    const localNameLength = u16(view, localOffset + 26);
    const localExtraLength = u16(view, localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = bytes.subarray(dataStart, dataStart + compressedSize);
    if (method === 0) {
      entries.set(name, raw);
    } else if (method === 8) {
      entries.set(name, await inflateRaw(raw));
    }
  }
  return entries;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflateZlib(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function xmlText(xml: string, newlineTags: RegExp): string {
  return decodeEntities(
    xml
      .replace(newlineTags, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const xmlDecoder = new TextDecoder("utf-8");

const PARAGRAPH_BREAK = /<\/w:p>|<\/a:p>|<\/si>/gi;
const TAB_BREAK = /<w:tab\/>|<a:tab\/>/gi;
const LINE_BREAK = /<w:br\/>|<a:br\/>/gi;

async function extractDocx(entries: Map<string, Uint8Array>): Promise<string> {
  const main = entries.get("word/document.xml");
  if (!main) throw new FileExtractError("broken", "这个 docx 里找不到正文");
  const xml = xmlDecoder.decode(main).replace(TAB_BREAK, "\t").replace(LINE_BREAK, "\n");
  return xmlText(xml, PARAGRAPH_BREAK);
}

async function extractPptx(entries: Map<string, Uint8Array>): Promise<string> {
  const slides = [...entries.keys()]
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => Number(/(\d+)\.xml$/i.exec(a)?.[1] ?? 0) - Number(/(\d+)\.xml$/i.exec(b)?.[1] ?? 0));
  if (slides.length === 0) throw new FileExtractError("broken", "这个 pptx 里找不到幻灯片");
  const parts: string[] = [];
  for (const name of slides) {
    const xml = xmlDecoder.decode(entries.get(name) as Uint8Array).replace(TAB_BREAK, "\t").replace(LINE_BREAK, "\n");
    const text = xmlText(xml, PARAGRAPH_BREAK);
    if (text) parts.push(`【第 ${slides.indexOf(name) + 1} 页】\n${text}`);
  }
  return parts.join("\n\n");
}

async function extractXlsx(entries: Map<string, Uint8Array>): Promise<string> {
  const sharedXml = entries.get("xl/sharedStrings.xml");
  const shared = sharedXml
    ? (xmlDecoder.decode(sharedXml).match(/<si[\s\S]*?(?:\/>|<\/si>)/gi) ?? []).map((item) =>
        xmlText(item, /<\/p>/gi).replace(/\s+/g, " ").trim(),
      )
    : [];
  const sheets = [...entries.keys()].filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name));
  if (sheets.length === 0) throw new FileExtractError("broken", "这个 xlsx 里找不到工作表");
  const decoder = xmlDecoder;
  const output: string[] = [];
  for (const name of sheets) {
    const xml = decoder.decode(entries.get(name) as Uint8Array);
    const rows: string[] = [];
    for (const row of xml.match(/<row[\s\S]*?<\/row>/gi) ?? []) {
      const cells: string[] = [];
      for (const cell of row.match(/<c[\s\S]*?(?:\/>|<\/c>)/gi) ?? []) {
        const inline = /<t[^>]*>([\s\S]*?)<\/t>/i.exec(cell)?.[1];
        const value = /<v>([\s\S]*?)<\/v>/i.exec(cell)?.[1];
        const type = /\bt="([^"]+)"/i.exec(cell)?.[1];
        if (inline) cells.push(decodeEntities(inline));
        else if (value != null && type === "s") cells.push(shared[Number(value)] ?? "");
        else if (value != null) cells.push(decodeEntities(value));
        else cells.push("");
      }
      const line = cells.join("\t").replace(/\t+$/g, "");
      if (line.trim()) rows.push(line);
    }
    if (rows.length) output.push(rows.join("\n"));
  }
  return output.join("\n\n");
}

async function extractEpub(entries: Map<string, Uint8Array>): Promise<string> {
  const pages = [...entries.keys()].filter((name) => /\.(xhtml|html|htm)$/i.test(name));
  if (pages.length === 0) throw new FileExtractError("broken", "这个 epub 里找不到正文");
  const parts: string[] = [];
  for (const name of pages.sort()) {
    const text = stripMarkup(xmlDecoder.decode(entries.get(name) as Uint8Array));
    if (text) parts.push(text);
  }
  return parts.join("\n\n");
}

/** ODF：content.xml 里 text:p / text:h 是段落，table:table-cell 是单元格。 */
async function extractOdf(entries: Map<string, Uint8Array>): Promise<string> {
  const main = entries.get("content.xml");
  if (!main) throw new FileExtractError("broken", "这个 OpenDocument 文件里找不到正文");
  const xml = xmlDecoder.decode(main).replace(/<text:tab\/>/gi, "\t").replace(/<text:line-break\/>/gi, "\n");
  return xmlText(xml, /<\/text:p>|<\/text:h>|<\/table:table-cell>|<\/table:table-row>/gi);
}

/** 逐字节映射成字符（1:1），不能交给 TextDecoder：windows-1252 会改写 0x80–0x9F。 */
function bytesToLatin1(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 8192;
  for (let offset = 0; offset < bytes.length; offset += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + step)));
  }
  return chunks.join("");
}

/** PDF 文本流：只认未加密、FlateDecode 的常见文档；扫描件会返回空串。 */
export async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const latin = bytesToLatin1(bytes);
  if (/\/Encrypt\b/.test(latin)) return "";
  const chunks: string[] = [];
  const streamPattern = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = streamPattern.exec(latin)) !== null) {
    const start = match.index + match[0].length;
    const end = latin.indexOf("endstream", start);
    if (end < 0) break;
    let dataEnd = end;
    // 流结束标记前常有换行/空格，zlib 会当成 trailing junk 报错，先削掉。
    while (dataEnd > start && [0x09, 0x0a, 0x0d, 0x20].includes(bytes[dataEnd - 1])) dataEnd -= 1;
    const body = bytes.subarray(start, dataEnd);
    let decoded: Uint8Array | null = null;
    try {
      decoded = await inflateZlib(body);
    } catch {
      decoded = null;
    }
    if (!decoded) continue;
    const text = pdfTextFromContent(bytesToLatin1(decoded));
    if (text) chunks.push(text);
  }
  return chunks.join("\n\n").trim();
}

/** 从内容流里抠 BT…ET 之间的字符串，拼成可读文本。 */
function pdfTextFromContent(content: string): string {
  const lines: string[] = [];
  for (const block of content.match(/BT[\s\S]*?ET/g) ?? []) {
    const pieces: string[] = [];
    for (const token of block.match(/\((?:\\.|[^\\()])*\)|<[0-9a-fA-F\s]+>/g) ?? []) {
      if (token.startsWith("<")) {
        const hex = token.slice(1, -1).replace(/\s+/g, "");
        if (/^[0-9a-fA-F]+$/.test(hex)) {
          // UTF-16BE 常见于中文 PDF
          const units: string[] = [];
          for (let index = 0; index + 3 < hex.length; index += 4) {
            const code = parseInt(hex.slice(index, index + 4), 16);
            if (code >= 32) units.push(String.fromCharCode(code));
          }
          pieces.push(units.join(""));
        }
        continue;
      }
      const body = token.slice(1, -1).replace(/\\([nrtbf()\\])/g, (_, ch: string) => {
        if (ch === "n") return "\n";
        if (ch === "r") return "\r";
        if (ch === "t") return "\t";
        if (ch === "b" || ch === "f") return " ";
        return ch;
      });
      if (body.trim()) pieces.push(body);
    }
    const line = pieces.join(" ").replace(/\s+/g, " ").trim();
    if (line) lines.push(line);
  }
  return lines.join("\n");
}

export interface ExtractResult {
  kind: FileKind;
  /** 解出来的正文；PDF 扫描件等取不到文本时为 null。 */
  text: string | null;
}

export async function extractFileText(file: File): Promise<ExtractResult> {
  const kind = classifyFile(file);
  if (kind === "unknown") {
    throw new FileExtractError("unsupported", `暂不支持 ${fileExtension(file.name) || "这种"} 文件。${SUPPORTED_FILE_HINT}`);
  }
  if (kind === "legacy") {
    throw new FileExtractError(
      "unsupported",
      `${fileExtension(file.name).toUpperCase()} 是 Office 97-2003 / WPS 老格式，暂时读不了正文。请在原软件里另存为 docx / xlsx / pptx（或 pdf）后再发。`,
    );
  }
  if (kind === "image") return { kind, text: null };
  if (kind === "text" || kind === "html" || kind === "rtf") {
    const raw = await file.text();
    const text = kind === "html" ? stripMarkup(raw) : kind === "rtf" ? stripRtf(raw) : raw;
    if (!text.trim()) throw new FileExtractError("empty", "文件内容为空");
    return { kind, text };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (kind === "pdf") {
    const text = await extractPdfText(bytes).catch(() => "");
    return { kind, text: text.trim() ? text : null };
  }
  const entries = await readZipEntries(bytes);
  const text =
    kind === "ooxml"
      ? /\.xlsx$/i.test(file.name)
        ? await extractXlsx(entries)
        : /\.pptx$/i.test(file.name)
          ? await extractPptx(entries)
          : await extractDocx(entries)
      : kind === "odf"
        ? await extractOdf(entries)
        : await extractEpub(entries);
  if (!text.trim()) throw new FileExtractError("empty", "文件里没有可读取的文字，可能是纯图片或空白文档");
  return { kind, text };
}
