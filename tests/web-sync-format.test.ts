import { describe, expect, it } from "vitest";
import { gunzip, parseSyncUrl, pickConversations } from "../src/web/v4/sync-format";

describe("parseSyncUrl", () => {
  it("解析带 token 与 license_code 的电脑端二维码地址", () => {
    const target = parseSyncUrl("http://192.168.1.8:8081/api/sync/export?token=abc123&license_code=DS-1234-5678");
    expect(target.token).toBe("abc123");
    expect(target.licenseCode).toBe("DS-1234-5678");
    expect(target.url).toContain("/api/sync/export");
  });

  it("没有 license_code 时字段为 undefined（只同步数据）", () => {
    const target = parseSyncUrl("http://10.0.0.5:9000/api/sync/export?token=t1");
    expect(target.licenseCode).toBeUndefined();
    expect(target.token).toBe("t1");
  });

  it("解析电脑端配对字段 host_machine / pair_sig", () => {
    const target = parseSyncUrl(
      "http://192.168.1.8:8081/api/sync/export?token=abc123&license_code=DS-1234-5678&host_machine=host-9f2c&pair_sig=deadbeef",
    );
    expect(target.licenseCode).toBe("DS-1234-5678");
    expect(target.hostMachine).toBe("host-9f2c");
    expect(target.pairSig).toBe("deadbeef");
  });

  it("没有配对字段时保持 undefined（兼容旧版电脑端二维码）", () => {
    const target = parseSyncUrl("http://10.0.0.5:9000/api/sync/export?token=t1&license_code=DS-1");
    expect(target.hostMachine).toBeUndefined();
    expect(target.pairSig).toBeUndefined();
  });

  it("缺 token / 非 http(s) / 不是 URL 时都抛中文错误", () => {
    expect(() => parseSyncUrl("http://192.168.1.8:8081/api/sync/export")).toThrow(/同步令牌/);
    expect(() => parseSyncUrl("ftp://192.168.1.8/data")).toThrow(/协议/);
    expect(() => parseSyncUrl("这不是二维码")).toThrow(/同步地址/);
  });
});

describe("pickConversations", () => {
  it("认 conversations / data / 直接数组三种形状", () => {
    expect(pickConversations({ conversations: [{ id: "a" }] })).toHaveLength(1);
    expect(pickConversations({ data: [{ id: "a" }, { id: "b" }] })).toHaveLength(2);
    expect(pickConversations([{ id: "a" }])).toHaveLength(1);
  });

  it("形状不对时抛错，避免把坏数据写进数据库", () => {
    expect(() => pickConversations({ ok: true })).toThrow(/格式不正确/);
    expect(() => pickConversations(null)).toThrow(/格式不正确/);
  });
});

describe("gunzip", () => {
  it("能解压电脑端发来的 gzip 数据", async () => {
    const body = JSON.stringify({ conversations: [{ id: "c1", title: "同步测试" }] });
    const compressed = await new Response(
      new Blob([body]).stream().pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer();
    const text = await gunzip(compressed);
    expect(JSON.parse(text).conversations[0].id).toBe("c1");
  });

  it("不是 gzip 时按纯文本处理（兼容旧版电脑端）", async () => {
    const body = JSON.stringify({ conversations: [] });
    const text = await gunzip(new TextEncoder().encode(body).buffer as ArrayBuffer);
    expect(JSON.parse(text).conversations).toEqual([]);
  });
});
