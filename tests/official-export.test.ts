import { describe, expect, it } from "vitest";
import { parseOfficialExport } from "../src/core/official-export";
import { formatAsMarkdown } from "../src/core/zip-builder";

const T = (iso: string): number => Date.parse(iso);

function linearExport(): unknown {
  return [
    {
      id: "conv-1",
      title: "API 调试",
      inserted_at: "2025-01-01T09:59:00+08:00",
      updated_at: "2025-01-01T10:00:05+08:00",
      mapping: {
        root: { id: "root", parent: null, children: ["1"], message: null },
        "1": {
          id: "1",
          parent: "root",
          children: ["2"],
          message: {
            inserted_at: "2025-01-01T10:00:01+08:00",
            fragments: [{ type: "REQUEST", content: "帮我写一个函数" }],
          },
        },
        "2": {
          id: "2",
          parent: "1",
          children: [],
          message: {
            inserted_at: "2025-01-01T10:00:05+08:00",
            fragments: [
              { type: "THINK", content: "先分析需求" },
              { type: "RESPONSE", content: "好的，代码如下" },
            ],
          },
        },
      },
    },
  ];
}

describe("parseOfficialExport", () => {
  it("解析线性对话，保留角色、时间戳和思考过程", () => {
    const result = parseOfficialExport(linearExport());

    expect(result.skipped).toBe(0);
    expect(result.conversations).toHaveLength(1);

    const conversation = result.conversations[0];
    expect(conversation.sessionId).toBe("conv-1");
    expect(conversation.title).toBe("API 调试");
    expect(conversation.createdAt).toBe(T("2025-01-01T09:59:00+08:00"));
    expect(conversation.messages).toHaveLength(2);
    expect(conversation.messages[0]).toMatchObject({
      role: "user",
      content: "帮我写一个函数",
      createdAt: T("2025-01-01T10:00:01+08:00"),
    });
    expect(conversation.messages[1]).toMatchObject({
      role: "assistant",
      content: "好的，代码如下",
      thinking: "先分析需求",
      createdAt: T("2025-01-01T10:00:05+08:00"),
    });
  });

  it("选择时间最新的叶子作为活动分支", () => {
    const raw = [
      {
        id: "conv-branch",
        title: "分支对话",
        mapping: {
          root: { id: "root", parent: null, children: ["1"], message: null },
          "1": {
            id: "1",
            parent: "root",
            children: ["2", "3"],
            message: {
              inserted_at: "2025-01-02T10:00:00+08:00",
              fragments: [{ type: "REQUEST", content: "同一个问题" }],
            },
          },
          "2": {
            id: "2",
            parent: "1",
            children: [],
            message: {
              inserted_at: "2025-01-02T10:00:10+08:00",
              fragments: [{ type: "RESPONSE", content: "旧的回答" }],
            },
          },
          "3": {
            id: "3",
            parent: "1",
            children: [],
            message: {
              inserted_at: "2025-01-02T10:01:10+08:00",
              fragments: [{ type: "RESPONSE", content: "重新生成后的回答" }],
            },
          },
        },
      },
    ];

    const result = parseOfficialExport(raw);
    const messages = result.conversations[0].messages;
    expect(messages).toHaveLength(2);
    expect(messages[1].content).toBe("重新生成后的回答");
    expect(messages.map((message) => message.content)).not.toContain("旧的回答");
  });

  it("沿 parent 链回溯，不混入兄弟分支", () => {
    const raw = [
      {
        id: "conv-follow",
        title: "继续追问",
        mapping: {
          root: { id: "root", parent: null, children: ["1"], message: null },
          "1": {
            id: "1",
            parent: "root",
            children: ["2"],
            message: { inserted_at: "2025-01-03T10:00:00+08:00", fragments: [{ type: "REQUEST", content: "问题" }] },
          },
          "2": {
            id: "2",
            parent: "1",
            children: ["3", "4"],
            message: { inserted_at: "2025-01-03T10:00:05+08:00", fragments: [{ type: "RESPONSE", content: "回答" }] },
          },
          "3": {
            id: "3",
            parent: "2",
            children: [],
            message: { inserted_at: "2025-01-03T10:00:10+08:00", fragments: [{ type: "REQUEST", content: "旧追问" }] },
          },
          "4": {
            id: "4",
            parent: "2",
            children: [],
            message: { inserted_at: "2025-01-03T10:02:00+08:00", fragments: [{ type: "REQUEST", content: "新追问" }] },
          },
        },
      },
    ];

    const contents = parseOfficialExport(raw).conversations[0].messages.map((message) => message.content);
    expect(contents).toEqual(["问题", "回答", "新追问"]);
  });

  it("收集搜索来源与附件，并去重 URL", () => {
    const raw = [
      {
        id: "conv-meta",
        title: "来源",
        mapping: {
          root: { id: "root", parent: null, children: ["1"], message: null },
          "1": {
            id: "1",
            parent: "root",
            children: ["2"],
            message: {
              inserted_at: "2025-01-04T10:00:00+08:00",
              fragments: [
                { type: "REQUEST", content: "查一下" },
                {
                  type: "FILE",
                  content: "",
                  files: [{ file_id: "f1", file_name: "报告.pdf", file_size: 2048 }],
                },
              ],
            },
          },
          "2": {
            id: "2",
            parent: "1",
            children: [],
            message: {
              inserted_at: "2025-01-04T10:00:05+08:00",
              fragments: [
                {
                  type: "SEARCH",
                  content: "",
                  results: [
                    { url: "https://example.com/a", title: "示例 A" },
                    { url: "https://example.com/a", title: "重复" },
                  ],
                },
                { type: "RESPONSE", content: "结果如下" },
              ],
            },
          },
        },
      },
    ];

    const messages = parseOfficialExport(raw).conversations[0].messages;
    expect(messages).toHaveLength(2);
    // file_id 必须留在附件上：ZIP 里图片可能按 id 命名，导入原图时靠它兜底定位。
    expect(messages[0].attachments).toEqual([{ name: "报告.pdf", size: 2048, fileId: "f1" }]);
    expect(messages[1].sources).toEqual([{ title: "示例 A", url: "https://example.com/a" }]);

    const markdown = formatAsMarkdown(parseOfficialExport(raw).conversations[0]);
    expect(markdown).toContain("**参考来源**");
    expect(markdown).toContain("[示例 A](https://example.com/a)");
    expect(markdown).toContain("报告.pdf (2.0 KB)");
  });

  it("FILE 与 REQUEST 同节点时只生成一条用户消息", () => {
    const raw = [
      {
        id: "conv-file",
        title: "上传",
        mapping: {
          root: { id: "root", parent: null, children: ["1"], message: null },
          "1": {
            id: "1",
            parent: "root",
            children: [],
            message: {
              inserted_at: "2025-01-05T10:00:00+08:00",
              fragments: [
                { type: "FILE", content: "", files: [{ file_name: "image.png", file_size: 100 }] },
                { type: "REQUEST", content: "看下这个" },
              ],
            },
          },
        },
      },
    ];

    const messages = parseOfficialExport(raw).conversations[0].messages;
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ role: "user", content: "看下这个" });
    expect(messages[0].attachments).toEqual([{ name: "image.png", size: 100 }]);
  });

  it("可通过选项关闭思考过程与来源", () => {
    const raw = linearExport() as Array<Record<string, unknown>>;
    const result = parseOfficialExport(raw, { includeThinking: false, includeSources: false });
    expect(result.conversations[0].messages[1].thinking).toBeUndefined();
  });

  it("标题为空时从首条用户消息推导", () => {
    const raw = linearExport() as Array<Record<string, unknown>>;
    raw[0].title = "";
    const conversation = parseOfficialExport(raw).conversations[0];
    expect(conversation.title).toBe("帮我写一个函数");
  });

  it("跳过无效对话而不中断整个文件", () => {
    const raw = [null, {}, { id: "empty", mapping: {} }, ...(linearExport() as unknown[])];
    const result = parseOfficialExport(raw);
    expect(result.conversations).toHaveLength(1);
    expect(result.skipped).toBe(3);
  });

  it("兼容 { conversations: [...] } 包裹", () => {
    const result = parseOfficialExport({ conversations: linearExport() });
    expect(result.conversations).toHaveLength(1);
  });
});
