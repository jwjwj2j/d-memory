import { describe, expect, it } from "vitest";
import { buildChatBody, isDeepSeekEndpoint, parseStreamEvent } from "../src/web/v4/api";
import { normalizeCapabilitySettings } from "../src/web/v4/types";

describe("parseStreamEvent", () => {
  it("把 annotations 归一成带区间的来源", () => {
    const parsed = parseStreamEvent({
      choices: [
        {
          index: 0,
          delta: {
            content: "",
            reasoning_content: null,
            annotations: [
              {
                type: "url_citation",
                url_citation: { url: "https://a.example/1", title: "甲", start_index: 0, end_index: 109 },
              },
              {
                type: "url_citation",
                url_citation: { url: "https://b.example/2", title: "乙", start_index: 109, end_index: 190 },
              },
            ],
          },
          finish_reason: "stop",
        },
      ],
    });
    expect(parsed.sources).toHaveLength(2);
    expect(parsed.sources[0]).toMatchObject({
      url: "https://a.example/1",
      title: "甲",
      startIndex: 0,
      endIndex: 109,
    });
    expect(parsed.sources[1].endIndex).toBe(190);
    expect(parsed.finished).toBe(true);
    expect(parsed.content).toBe("");
  });

  it("丢掉缺 URL 的注解，缺标题时回退成 URL", () => {
    const parsed = parseStreamEvent({
      choices: [
        {
          delta: {
            annotations: [
              { type: "url_citation", url_citation: { title: "没有地址" } },
              { type: "url_citation", url_citation: { url: "https://c.example/3" } },
            ],
          },
        },
      ],
    });
    expect(parsed.sources).toHaveLength(1);
    expect(parsed.sources[0].title).toBe("https://c.example/3");
  });

  it("正文、思考与用量在同一帧里各自归一", () => {
    const parsed = parseStreamEvent({
      choices: [{ delta: { content: "你好", reasoning_content: "先想一下" } }],
      usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
    });
    expect(parsed.content).toBe("你好");
    expect(parsed.thinking).toBe("先想一下");
    expect(parsed.usage).toEqual({ promptTokens: 10, completionTokens: 2, totalTokens: 12 });
    expect(parsed.finished).toBe(false);
  });

  it("统计工具事件条数，数组和单对象都认", () => {
    const single = parseStreamEvent({
      choices: [{ delta: { server_tool_event: { type: "call_started" } } }],
    });
    const many = parseStreamEvent({
      choices: [{ delta: { server_tool_event: [{ type: "call_started" }, { type: "call_completed" }] } }],
    });
    expect(single.toolEventCount).toBe(1);
    expect(many.toolEventCount).toBe(2);
  });

  it("读 choice 级工具事件，带来源元信息与时间线步骤", () => {
    const parsed = parseStreamEvent({
      choices: [
        {
          index: 0,
          delta: {},
          server_tool_event: {
            type: "call_completed",
            step: 0,
            call: {
              status: "completed",
              action: { type: "search", queries: ["Python 官网"] },
              sources: [
                {
                  url: "https://docs.python.org/",
                  title: "Python 教程",
                  snippet: "官方教程摘要",
                  site_name: "Python documentation",
                  site_icon: "https://cdn.deepseek.com/site-icons/python.org",
                  published_at: "2025-09-16T16:0:00+00:00",
                },
              ],
            },
          },
        },
      ],
    });
    expect(parsed.toolSteps).toEqual([
      { step: 0, kind: "search", queries: ["Python 官网"], status: "done" },
    ]);
    expect(parsed.sources[0]).toMatchObject({
      url: "https://docs.python.org/",
      site: "Python documentation",
      siteIcon: "https://cdn.deepseek.com/site-icons/python.org",
      snippet: "官方教程摘要",
      publishedAt: "2025-09-16T16:0:00+00:00",
    });
  });

  it("非 http(s) 的 site_icon 直接丢弃，不交给渲染层", () => {
    const parsed = parseStreamEvent({
      choices: [
        {
          delta: {
            annotations: [
              { type: "url_citation", url_citation: { url: "https://d.example/4", site_icon: "javascript:alert(1)" } },
            ],
          },
        },
      ],
    });
    expect(parsed.sources[0].siteIcon).toBeUndefined();
  });

  it("缺步骤号或 URL 的工具事件跳过，来源仍按 URL 去重", () => {
    const parsed = parseStreamEvent({
      choices: [
        {
          server_tool_event: [
            { type: "call_started", call: { action: { type: "read_link", url: "https://a.example" } } },
            { type: "call_completed", step: 1, call: { page: { url: "https://b.example", title: "乙" } } },
          ],
        },
      ],
    });
    expect(parsed.toolSteps).toEqual([{ step: 1, kind: "read", url: "https://b.example", title: "乙", status: "done" }]);
    expect(parsed.sources.map((source) => source.url)).toEqual(["https://b.example"]);
  });

  it("区间非法时不猜位置，但来源保留", () => {
    const parsed = parseStreamEvent({
      choices: [
        {
          delta: {
            annotations: [
              { url_citation: { url: "https://a.example", title: "A", start_index: 10, end_index: 2 } },
            ],
          },
        },
      ],
    });
    expect(parsed.sources[0].startIndex).toBeUndefined();
    expect(parsed.sources[0].endIndex).toBeUndefined();
  });
});

describe("buildChatBody", () => {
  const config = { baseUrl: "https://api.deepseek.com", apiKey: "test", model: "deepseek-flash" };
  const messages = [{ role: "user" as const, content: "hi" }];

  it("四种思考/联网组合互不耦合", () => {
    const neither = buildChatBody(config, messages, { thinking: false, webSearch: false });
    const think = buildChatBody(config, messages, { thinking: true, webSearch: false });
    const web = buildChatBody(config, messages, { thinking: false, webSearch: true });
    const both = buildChatBody(config, messages, { thinking: true, webSearch: true });
    expect(neither.tools).toBeUndefined();
    expect(neither.thinking).toBeUndefined();
    expect(think.tools).toBeUndefined();
    expect(think.thinking).toEqual({ type: "enabled" });
    expect(web.tools).toEqual([{ type: "deepseek_web_search" }]);
    expect(web.thinking).toBeUndefined();
    expect(both.tools).toEqual([{ type: "deepseek_web_search" }]);
    expect(both.thinking).toEqual({ type: "enabled" });
  });

  it("第三方地址不下发 thinking/tools", () => {
    const third = buildChatBody({ ...config, baseUrl: "https://api.moonshot.cn/v1" }, messages, {
      thinking: true,
      webSearch: true,
    });
    expect(third.thinking).toBeUndefined();
    expect(third.tools).toBeUndefined();
  });
});

describe("isDeepSeekEndpoint", () => {
  it("只认 api.deepseek.com 主机", () => {
    expect(isDeepSeekEndpoint("https://api.deepseek.com")).toBe(true);
    expect(isDeepSeekEndpoint("https://api.deepseek.com/v1")).toBe(true);
    expect(isDeepSeekEndpoint("api.deepseek.com")).toBe(true);
    expect(isDeepSeekEndpoint("https://api.moonshot.cn/v1")).toBe(false);
    expect(isDeepSeekEndpoint("https://api.deepseek.com.evil.example")).toBe(false);
    expect(isDeepSeekEndpoint("")).toBe(false);
    expect(isDeepSeekEndpoint("not a url")).toBe(false);
  });
});

describe("normalizeCapabilitySettings", () => {
  it("缺字段时全关，音色回退 stella", () => {
    expect(normalizeCapabilitySettings()).toEqual({
      webSearch: false,
      readUrl: false,
      deepSearch: false,
      ocr: false,
      tts: false,
      asr: false,
      voiceId: "stella",
      autoRead: false,
      autoSummary: false,
      summaryFrozen: false,
    });
  });

  it("只认显式 true 与合法音色，忽略未知字段", () => {
    const normalized = normalizeCapabilitySettings({
      webSearch: true,
      tts: "yes",
      voiceId: "tide",
      unknown: 1,
    } as never);
    expect(normalized.webSearch).toBe(true);
    expect(normalized.tts).toBe(false);
    expect(normalized.voiceId).toBe("tide");
    expect(Object.keys(normalized)).not.toContain("unknown");
  });
});
