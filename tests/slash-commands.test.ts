import { describe, expect, it } from "vitest";
import { SLASH_COMMANDS, parseSlashCommand, slashHelpText } from "../src/web/v4/slash-commands";

describe("parseSlashCommand", () => {
  it("识别命令与参数", () => {
    const result = parseSlashCommand("/search 上下文 缓存");
    expect(result.kind).toBe("command");
    if (result.kind !== "command") return;
    expect(result.command.name).toBe("search");
    expect(result.args).toBe("上下文 缓存");
  });

  it("大小写与中文别名都认", () => {
    expect(parseSlashCommand("/COMPACT").kind).toBe("command");
    expect(parseSlashCommand("/压缩").kind).toBe("command");
    expect(parseSlashCommand("/导出 json").kind).toBe("command");
  });

  it("未知命令单独返回，不当作普通提问", () => {
    const result = parseSlashCommand("/foo 参数");
    expect(result.kind).toBe("unknown");
    if (result.kind !== "unknown") return;
    expect(result.name).toBe("foo");
  });

  it("不是斜杠开头、或有多行正文时按普通文本处理", () => {
    expect(parseSlashCommand("你好").kind).toBe("none");
    expect(parseSlashCommand("/compact\n第二行").kind).toBe("none");
    expect(parseSlashCommand(" / ").kind).toBe("none");
  });
});

describe("slashHelpText", () => {
  it("列出全部命令、别名与参数", () => {
    const text = slashHelpText();
    for (const command of SLASH_COMMANDS) expect(text).toContain(`/${command.name}`);
    expect(text).toContain("（压缩）");
    expect(text).toContain("[json|markdown|word]");
  });
});
