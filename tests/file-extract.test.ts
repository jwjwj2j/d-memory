import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  classifyFile,
  extractFileText,
  extractPdfText,
  fileExtension,
  stripMarkup,
  stripRtf,
  SUPPORTED_FILE_HINT,
} from "../src/web/v4/file-extract";

/** 造一个只含 stored（method=0）条目的 zip，够验证读取逻辑。 */
function storedZip(files: Record<string, string>): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(content);
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(8, 0, true); // stored
    view.setUint16(26, nameBytes.length, true);
    view.setUint32(18, data.length, true);
    view.setUint32(22, data.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    parts.push(local);

    const directory = new Uint8Array(46 + nameBytes.length);
    const dirView = new DataView(directory.buffer);
    dirView.setUint32(0, 0x02014b50, true);
    dirView.setUint16(10, 0, true);
    dirView.setUint32(20, data.length, true);
    dirView.setUint16(28, nameBytes.length, true);
    dirView.setUint32(42, offset, true);
    directory.set(nameBytes, 46);
    central.push(directory);

    offset += local.length;
  }
  const centralSize = central.reduce((sum, item) => sum + item.length, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, central.length, true);
  eocdView.setUint16(10, central.length, true);
  eocdView.setUint32(12, centralSize, true);
  eocdView.setUint32(16, offset, true);
  const total = [...parts, ...central, eocd].reduce((sum, item) => sum + item.length, 0);
  const output = new Uint8Array(total);
  let cursor = 0;
  for (const item of [...parts, ...central, eocd]) {
    output.set(item, cursor);
    cursor += item.length;
  }
  return output;
}

function makeFile(name: string, bytes: Uint8Array | string, type = ""): File {
  return new File([bytes as BlobPart], name, { type });
}

describe("文件格式识别", () => {
  it("常见扩展名与 MIME 都能归类", () => {
    expect(fileExtension("季度报告.V2.DOCX")).toBe("docx");
    expect(classifyFile({ name: "笔记.md" })).toBe("text");
    expect(classifyFile({ name: "page.html" })).toBe("html");
    expect(classifyFile({ name: "报告.docx" })).toBe("ooxml");
    expect(classifyFile({ name: "表格.xlsx" })).toBe("ooxml");
    expect(classifyFile({ name: "讲稿.pptx" })).toBe("ooxml");
    expect(classifyFile({ name: "书.epub" })).toBe("epub");
    expect(classifyFile({ name: "合同.pdf" })).toBe("pdf");
    expect(classifyFile({ name: "截图.png" })).toBe("image");
    expect(classifyFile({ name: "unknown.bin", type: "application/pdf" })).toBe("pdf");
    expect(classifyFile({ name: "no-ext", type: "text/plain" })).toBe("text");
    expect(classifyFile({ name: "安装包.exe" })).toBe("unknown");
  });
});

describe("纯文本类", () => {
  it("HTML 只留正文，段落与列表保留换行", async () => {
    const html = "<html><head><style>a{}</style></head><body><h1>标题</h1><p>第一段 &amp; 第二行</p><ul><li>甲</li><li>乙</li></ul></body></html>";
    const result = await extractFileText(makeFile("page.html", html, "text/html"));
    expect(result.text).toContain("标题");
    expect(result.text).toContain("第一段 & 第二行");
    expect(result.text).toContain("- 甲");
    expect(result.text).not.toContain("<");
    expect(stripMarkup("<p>a</p><p>b</p>")).toBe("a\nb");
  });

  it("RTF 去掉控制字，保留 \u4e2d\u6587", async () => {
    const rtf = "{\\rtf1\\ansi{\\fonttbl{\\f0 Helvetica;}}\\f0 \\u20320?\\u22909?\\par second}";
    expect(stripRtf(rtf)).toContain("second");
    const result = await extractFileText(makeFile("note.rtf", rtf, "application/rtf"));
    expect(result.text).toContain("second");
  });

  it("纯文本原样返回，空文件报错", async () => {
    const result = await extractFileText(makeFile("a.txt", "hello\nworld", "text/plain"));
    expect(result.text).toBe("hello\nworld");
    await expect(extractFileText(makeFile("empty.txt", "   \n", "text/plain"))).rejects.toThrow(/内容为空/);
  });
});

describe("docx / pptx / xlsx / epub", () => {
  it("docx 取 word/document.xml 的正文", async () => {
    const doc =
      '<?xml version="1.0"?><w:document xmlns:w="w"><w:body><w:p><w:r><w:t>第一段</w:t></w:r></w:p><w:p><w:r><w:t>第二段</w:t></w:r></w:p></w:body></w:document>';
    const zip = storedZip({ "word/document.xml": doc });
    const result = await extractFileText(makeFile("a.docx", zip));
    expect(result.kind).toBe("ooxml");
    expect(result.text).toContain("第一段");
    expect(result.text).toContain("第二段");
  });

  it("pptx 按页码拼接幻灯片", async () => {
    const slide =
      '<p:sld xmlns:a="a" xmlns:p="p"><p:txBody><a:p><a:r><a:t>封面标题</a:t></a:r></a:p></p:txBody></p:sld>';
    const zip = storedZip({ "ppt/slides/slide1.xml": slide, "ppt/slides/slide2.xml": slide.replace("封面标题", "第二页") });
    const result = await extractFileText(makeFile("deck.pptx", zip));
    expect(result.text).toContain("第 1 页");
    expect(result.text).toContain("封面标题");
    expect(result.text).toContain("第二页");
  });

  it("xlsx 用 sharedStrings 还原单元格文本", async () => {
    const shared = '<sst xmlns="x"><si><t>姓名</t></si><si><t>张三</t></si></sst>';
    const sheet =
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row></sheetData></worksheet>';
    const zip = storedZip({ "xl/sharedStrings.xml": shared, "xl/worksheets/sheet1.xml": sheet });
    const result = await extractFileText(makeFile("t.xlsx", zip));
    expect(result.text).toContain("姓名");
    expect(result.text).toContain("张三");
  });

  it("epub 取章节正文", async () => {
    const page = "<html><body><p>第一章 开端</p></body></html>";
    const zip = storedZip({ "OEBPS/ch1.xhtml": page });
    const result = await extractFileText(makeFile("book.epub", zip));
    expect(result.text).toContain("第一章 开端");
  });

  it("odt/ods/odp 解 content.xml 的段落", async () => {
    const content =
      '<office:document-content xmlns:office="o" xmlns:text="t"><office:body><office:text><text:h>标题</text:h><text:p>第一段</text:p><text:p>第二段</text:p></office:text></office:body></office:document-content>';
    expect(classifyFile({ name: "方案.odt" })).toBe("odf");
    const result = await extractFileText(makeFile("方案.odt", storedZip({ "content.xml": content })));
    expect(result.kind).toBe("odf");
    expect(result.text).toContain("标题");
    expect(result.text).toContain("第一段");
    expect(result.text).toContain("第二段");
  });
});

describe("PDF", () => {
  it("解 FlateDecode 文本流", async () => {
    const content = "BT /F1 12 Tf (Hello PDF) Tj ET";
    const compressed = deflateSync(Buffer.from(content, "latin1"));
    const pdf = `%PDF-1.4\n1 0 obj<</Length ${compressed.length}/Filter/FlateDecode>>stream\n${compressed.toString("latin1")}\nendstream\nendobj\n%%EOF`;
    const text = await extractPdfText(new Uint8Array(Buffer.from(pdf, "latin1")));
    expect(text).toContain("Hello PDF");
  });

  it("加密或扫描件没有文本时交给上层回退", async () => {
    const pdf = "%PDF-1.4\n1 0 obj<</Encrypt 1 0 R>>endobj\n%%EOF";
    const result = await extractFileText(makeFile("scan.pdf", pdf, "application/pdf"));
    expect(result.text).toBeNull();
  });
});

describe("不支持的类型", () => {
  it("报错文案里带支持清单", async () => {
    await expect(extractFileText(makeFile("setup.exe", new Uint8Array([1, 2, 3])))).rejects.toThrow(/docx/);
    expect(SUPPORTED_FILE_HINT).toContain("pdf");
  });

  it("Office 97-2003 / WPS 老格式给出另存指引", async () => {
    expect(classifyFile({ name: "旧合同.doc" })).toBe("legacy");
    expect(classifyFile({ name: "台账.xls" })).toBe("legacy");
    await expect(extractFileText(makeFile("旧合同.doc", new Uint8Array([1, 2, 3])))).rejects.toThrow(
      /另存为 docx/,
    );
  });

  it("svg / eml 按文本读取", async () => {
    expect(classifyFile({ name: "图.svg" })).toBe("html");
    expect(classifyFile({ name: "信.eml" })).toBe("text");
    const svg = await extractFileText(makeFile("图.svg", '<svg><text>箭头</text></svg>'));
    expect(svg.text).toContain("箭头");
  });
});
