import { describe, expect, it, vi } from "vitest";
import type { PromptTemplate } from "../src/web/v4/types";

vi.mock("../src/web/v4/app/store/useAppStore", () => ({
  useAppStore: vi.fn(),
}));

import {
  filterTemplates,
  parseTplSlashQuery,
  routeDroppedFiles,
} from "../src/web/v4/app/views/Composer";
import {
  VOICE_WARNING_SECONDS,
  formatVoiceTimer,
  getVoiceTimerState,
} from "../src/web/v4/app/views/VoiceOverlay";

const SAMPLE_TEMPLATES: PromptTemplate[] = [
  { id: "t1", title: "会议纪要", content: "请把下面的讨论整理成核心要点与待办", createdAt: 1 },
  { id: "t2", title: "代码评审", content: "从边界、性能和可维护性审查这段代码", createdAt: 2 },
  { id: "t3", title: "英语润色", content: "将以下段落改写为自然的商务英文", createdAt: 3 },
  { id: "t4", title: "方案对比", content: "对比两个技术方案的优缺点与风险", createdAt: 4 },
  { id: "t5", title: "日报模板", content: "今天完成 / 遇到问题 / 明天计划", createdAt: 5 },
];

describe("routeDroppedFiles", () => {
  it("routes images to images when vision gate is ok", () => {
    const res = routeDroppedFiles(
      [{ name: "photo.png", type: "image/png" }],
      { imageGateOk: true, ocrSupported: false },
    );
    expect(res.images.map((f) => f.name)).toEqual(["photo.png"]);
    expect(res.files).toHaveLength(0);
    expect(res.ocrFiles).toHaveLength(0);
    expect(res.unsupported).toHaveLength(0);
  });

  it("falls back images to ocrFiles when vision unavailable but OCR enabled", () => {
    const res = routeDroppedFiles(
      [{ name: "scan.jpg", type: "image/jpeg" }],
      { imageGateOk: false, ocrSupported: true },
    );
    expect(res.ocrFiles.map((f) => f.name)).toEqual(["scan.jpg"]);
    expect(res.images).toHaveLength(0);
    expect(res.unsupported).toHaveLength(0);
  });

  it("reports images as unsupported when neither vision nor OCR is available", () => {
    const res = routeDroppedFiles(
      [{ name: "photo.webp", type: "image/webp" }],
      { imageGateOk: false, ocrSupported: false },
    );
    expect(res.unsupported).toHaveLength(1);
    expect(res.unsupported[0].file.name).toBe("photo.webp");
  });

  it("routes PDF to ocrFiles when OCR enabled and to files otherwise", () => {
    const pdf = [{ name: "report.pdf", type: "application/pdf" }];
    const withOcr = routeDroppedFiles(pdf, { imageGateOk: true, ocrSupported: true });
    expect(withOcr.ocrFiles.map((f) => f.name)).toEqual(["report.pdf"]);
    expect(withOcr.files).toHaveLength(0);

    const withoutOcr = routeDroppedFiles(pdf, { imageGateOk: true, ocrSupported: false });
    expect(withoutOcr.files.map((f) => f.name)).toEqual(["report.pdf"]);
    expect(withoutOcr.ocrFiles).toHaveLength(0);
  });

  it("routes docs to files and rejects legacy/unknown formats", () => {
    const res = routeDroppedFiles(
      [
        { name: "notes.md", type: "text/markdown" },
        { name: "spec.docx", type: "" },
        { name: "old.doc", type: "application/msword" },
        { name: "archive.rar", type: "application/x-rar-compressed" },
      ],
      { imageGateOk: true, ocrSupported: true },
    );
    expect(res.files.map((f) => f.name)).toEqual(["notes.md", "spec.docx"]);
    expect(res.unsupported.map((u) => u.file.name)).toEqual(["old.doc", "archive.rar"]);
  });
});

describe("filterTemplates & parseTplSlashQuery", () => {
  it("respects limit when query is empty", () => {
    const top4 = filterTemplates(SAMPLE_TEMPLATES, "", 4);
    expect(top4).toHaveLength(4);
    expect(top4.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4"]);
  });

  it("filters by title or content case-insensitively", () => {
    expect(filterTemplates(SAMPLE_TEMPLATES, "评审").map((t) => t.id)).toEqual(["t2"]);
    expect(filterTemplates(SAMPLE_TEMPLATES, "商务英文").map((t) => t.id)).toEqual(["t3"]);
    expect(filterTemplates(SAMPLE_TEMPLATES, "不存在的关键词")).toEqual([]);
  });

  it("parses /tpl slash queries cleanly", () => {
    expect(parseTplSlashQuery("/tpl")).toBe("");
    expect(parseTplSlashQuery("/tpl 会议")).toBe("会议");
    expect(parseTplSlashQuery("  /tpl code  ")).toBe("code");
    expect(parseTplSlashQuery("/search 会议")).toBeNull();
    expect(parseTplSlashQuery("/tpl\nmultiline")).toBeNull();
    expect(parseTplSlashQuery("普通文本")).toBeNull();
  });
});

describe("voice timer formatting & warning state", () => {
  it("formats elapsed seconds as mm:ss", () => {
    expect(formatVoiceTimer(0)).toBe("00:00");
    expect(formatVoiceTimer(9.8)).toBe("00:09");
    expect(formatVoiceTimer(65)).toBe("01:05");
    expect(formatVoiceTimer(110)).toBe("01:50");
    expect(formatVoiceTimer(-5)).toBe("00:00");
    expect(formatVoiceTimer(Number.NaN)).toBe("00:00");
  });

  it("flags 100s+ warning before 110s cap", () => {
    const normal = getVoiceTimerState(45, 110, VOICE_WARNING_SECONDS);
    expect(normal.isWarning).toBe(false);
    expect(normal.isExpired).toBe(false);
    expect(normal.remainingSec).toBe(65);

    const warn = getVoiceTimerState(102.2, 110, VOICE_WARNING_SECONDS);
    expect(warn.isWarning).toBe(true);
    expect(warn.isExpired).toBe(false);
    expect(warn.remainingSec).toBe(8);

    const expired = getVoiceTimerState(112, 110, VOICE_WARNING_SECONDS);
    expect(expired.isWarning).toBe(false);
    expect(expired.isExpired).toBe(true);
    expect(expired.remainingSec).toBe(0);
    expect(expired.progress).toBe(1);
  });
});
