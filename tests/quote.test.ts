import { describe, expect, it } from "vitest";
import { buildQuoteBlock, clipQuoteText } from "../src/web/v4/quote";

describe("引用追问", () => {
  it("单行引用块以 > 开头，并以空行结束", () => {
    expect(buildQuoteBlock("这句很重要")).toBe("> 这句很重要\n\n");
  });

  it("多行逐行加 >，不会只引用第一行", () => {
    expect(buildQuoteBlock("第一行\n第二行")).toBe("> 第一行\n> 第二行\n\n");
  });

  it("连续空行折叠，首尾空白去掉", () => {
    expect(buildQuoteBlock("  A\n\n\n\nB  ")).toBe("> A\n>\n> B\n\n");
  });

  it("超长引用按码点截断到 500，不切半个 emoji", () => {
    const long = "😀".repeat(600);
    const clipped = clipQuoteText(long);
    expect(Array.from(clipped)).toHaveLength(501);
    expect(clipped.endsWith("…")).toBe(true);
  });

  it("空引用返回空串", () => {
    expect(buildQuoteBlock("   \n\n ")).toBe("");
  });
});
