/**
 * 斜杠命令：只做既有动作的快捷方式，不做脚本语言。
 *
 * 解析与执行分开：这里只判断「是不是已知命令、参数是什么」，
 * 真正的动作仍由 composer 调用现有流程，避免出现第二套业务逻辑。
 */
export interface SlashCommandInfo {
  name: string;
  aliases: string[];
  argsHint: string;
  description: string;
}

export const SLASH_COMMANDS: readonly SlashCommandInfo[] = [
  {
    name: "compact",
    aliases: ["压缩"],
    argsHint: "",
    description: "把较早对话压成摘要（最近 6 条保留原文）",
  },
  {
    name: "export",
    aliases: ["导出"],
    argsHint: "[json|markdown|word]",
    description: "导出当前对话，默认 Markdown",
  },
  {
    name: "model",
    aliases: ["模型"],
    argsHint: "",
    description: "聚焦输入区的模型切换器",
  },
  {
    name: "new",
    aliases: ["新对话"],
    argsHint: "",
    description: "打开一个新对话",
  },
  {
    name: "search",
    aliases: ["搜索"],
    argsHint: "关键词",
    description: "打开意图搜索并带入关键词",
  },
];

export type SlashParse =
  | { kind: "none" }
  | { kind: "unknown"; name: string; raw: string }
  | { kind: "command"; command: SlashCommandInfo; name: string; args: string; raw: string };

function findCommand(name: string): SlashCommandInfo | undefined {
  const lower = name.toLowerCase();
  return SLASH_COMMANDS.find((command) => command.name === lower || command.aliases.includes(name));
}

/** 只识别单行、`/` 开头的输入；多行正文里的斜杠按普通文本处理。 */
export function parseSlashCommand(input: string): SlashParse {
  const raw = input.trim();
  if (!raw.startsWith("/") || raw.includes("\n")) return { kind: "none" };
  const match = /^\/([a-zA-Z\u4e00-\u9fa5-]+)(?:\s+([\s\S]*))?$/u.exec(raw);
  if (!match) return { kind: "none" };
  const name = match[1];
  const args = (match[2] ?? "").trim();
  const command = findCommand(name);
  if (!command) return { kind: "unknown", name, raw };
  return { kind: "command", command, name, args, raw };
}

export function slashHelpText(): string {
  return SLASH_COMMANDS.map((command) => {
    const alias = command.aliases.length ? `（${command.aliases.join(" / ")}）` : "";
    const args = command.argsHint ? ` ${command.argsHint}` : "";
    return `/${command.name}${args}${alias} — ${command.description}`;
  }).join("\n");
}

/**
 * 输入框斜杠命令可视化补全过滤：
 * 仅在单行 `/` 开头、尚未输入空格参数时返回候选命令列表。
 */
export function filterSlashCommands(input: string): SlashCommandInfo[] {
  const trimmed = input.trimStart();
  if (!trimmed.startsWith("/") || trimmed.includes("\n") || trimmed.includes(" ")) return [];
  const prefix = trimmed.slice(1).toLowerCase();
  if (!prefix) return [...SLASH_COMMANDS];
  return SLASH_COMMANDS.filter(
    (cmd) =>
      cmd.name.toLowerCase().startsWith(prefix) ||
      cmd.aliases.some((alias) => alias.toLowerCase().includes(prefix)) ||
      cmd.description.toLowerCase().includes(prefix),
  );
}
