import { describe, expect, it } from "vitest";
import { MAX_IMAGE_BYTES, MAX_MESSAGE_IMAGES, imageGateReason, imageGateText } from "../src/web/v4/image-gating";
import { ocrErrorText, ocrPreflightText, OCR_MAX_BYTES, OCR_MAX_PAGES } from "../src/web/v4/ocr";
import { buildOcrContent, stripOcrLayout } from "../src/web/v4/ocr-layout";

describe("image gating", () => {
  it("provider / model / capability 三因分别出文案", () => {
    expect(imageGateReason({ providerSupports: false, modelSupports: true, visionEnabled: true })).toBe("provider");
    expect(imageGateReason({ providerSupports: true, modelSupports: false, visionEnabled: true })).toBe("model");
    expect(imageGateReason({ providerSupports: true, modelSupports: true, visionEnabled: false })).toBe("capability");
    expect(imageGateReason({ providerSupports: true, modelSupports: true, visionEnabled: true })).toBe("ok");
    expect(imageGateText("provider")).toContain("服务商");
    expect(imageGateText("model")).toContain("模型");
    expect(imageGateText("capability")).toContain("关闭");
  });

  it("上限固定为 4 张、单张 12 MB", () => {
    expect(MAX_MESSAGE_IMAGES).toBe(4);
    expect(MAX_IMAGE_BYTES).toBe(12 * 1024 * 1024);
  });
});

describe("OCR layout stripping", () => {
  it("剥离 ref/box 与表格外壳，保留列顺序", () => {
    const raw =
      "<｜ref｜>table<｜/ref｜><｜box｜>[[49,105,999,696]]<｜/box｜> <table><tr><td>Name</td><td>Qty</td></tr><tr><td>Apple</td><td>3</td></tr><tr><td>Pear</td><td>5</td></tr></table>";
    expect(stripOcrLayout(raw)).toBe("| Name | Qty |\n| --- | --- |\n| Apple | 3 |\n| Pear | 5 |");
  });

  it("合并单元格按行展开，不吞掉后续单元格", () => {
    const raw = "<table><tr><td colspan=\"2\">合计</td><td>备注</td></tr></table>";
    expect(stripOcrLayout(raw)).toContain("| 合计 |  | 备注 |");
  });

  it("纯文本换行与列表、引用、加粗保留", () => {
    const raw = "<p>第一段<br>第二行</p><ul><li>条目</li></ul><blockquote>引用</blockquote><b>重点</b>";
    const text = stripOcrLayout(raw);
    expect(text).toContain("第一段\n第二行");
    expect(text).toContain("- 条目");
    expect(text).toContain("> 引用");
    expect(text).toContain("**重点**");
  });

  it("空白页不产生空节；单页不加页标题", () => {
    expect(buildOcrContent([{ index: 0, text: "  " }])).toBe("");
    expect(buildOcrContent([{ index: 0, text: "<p>甲</p>" }])).toBe("甲");
    expect(buildOcrContent([
      { index: 0, text: "甲" },
      { index: 1, text: " " },
      { index: 2, text: "乙" },
    ])).toBe("## 第 1 页\n\n甲\n\n## 第 2 页\n\n乙");
  });
});

describe("OCR error matrix", () => {
  it("每类错误都有下一步", () => {
    expect(ocrErrorText("too-large")).toContain("100 MB");
    expect(ocrErrorText("pages")).toContain(`${OCR_MAX_PAGES} 页`);
    expect(ocrErrorText("encrypted")).toContain("解除密码");
    expect(ocrErrorText("timeout")).toContain("重试");
    expect(ocrErrorText("unsupported")).toContain("PDF");
    expect(ocrErrorText("empty")).toContain("换一份");
  });

  it("体积、页数、加密在上传前拦截", () => {
    const file = { size: OCR_MAX_BYTES + 1, name: "big.pdf" } as File;
    expect(ocrPreflightText(file, 1, false)).toContain("100 MB");
    expect(ocrPreflightText({ size: 1, name: "many.pdf" } as File, OCR_MAX_PAGES + 1, false)).toContain("拆分");
    expect(ocrPreflightText({ size: 1, name: "locked.pdf" } as File, 1, true)).toContain("加密");
    expect(ocrPreflightText({ size: 1, name: "ok.pdf" } as File, 1, false)).toBeUndefined();
  });
});
