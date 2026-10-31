import { describe, expect, it } from "vitest";
import {
  BRANCH_RECENT_LIMIT,
  BRANCH_TITLE_PREFIX,
  branchTitle,
  buildBranchConversation,
  stripBranchPrefix,
} from "../src/web/v4/fork";
import type { UniversalConversation, UniversalMessage } from "../src/web/v4/types";

function message(index: number, role: UniversalMessage["role"] = "user"): UniversalMessage {
  return {
    id: `m-${index}`,
    role,
    content: `内容 ${index}`,
    createdAt: 1_700_000_000_000 + index,
  } as unknown as UniversalMessage;
}

function conversation(count: number): UniversalConversation {
  const messages = Array.from({ length: count }, (_, index) =>
    message(index, index % 2 === 0 ? "user" : "assistant"),
  );
  return {
    id: "conv-source",
    title: "记忆中枢的方向",
    messages,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    source: "api",
  } as unknown as UniversalConversation;
}

describe("stripBranchPrefix", () => {
  it("去掉旧分支/继承前缀，避免层层嵌套", () => {
    expect(stripBranchPrefix("[分支] 记忆中枢")).toBe("记忆中枢");
    expect(stripBranchPrefix("[继承] 记忆中枢")).toBe("记忆中枢");
    expect(stripBranchPrefix("[分支] [分支] 记忆中枢")).toBe("记忆中枢");
    expect(stripBranchPrefix("普通标题")).toBe("普通标题");
  });

  it("branchTitle 永远只带一层前缀", () => {
    const source = { ...conversation(1), title: "[分支] 老标题" };
    expect(branchTitle(source)).toBe(`${BRANCH_TITLE_PREFIX}老标题`);
  });
});

describe("buildBranchConversation", () => {
  it("recent10 只复制到该消息为止，且不超过 10 条", () => {
    const source = conversation(25);
    const branch = buildBranchConversation(source, 20, "recent10", 1_800_000_000_000);
    expect(branch.messages).toHaveLength(BRANCH_RECENT_LIMIT);
    // 最后一条必须是被点击的那条
    expect(branch.messages.at(-1)?.forkFromMessageId).toBe("m-20");
    // 第一条是 end-10，即 m-11
    expect(branch.messages[0].forkFromMessageId).toBe("m-11");
  });

  it("all 复制该消息及之前的全部历史", () => {
    const source = conversation(25);
    const branch = buildBranchConversation(source, 4, "all", 1_800_000_000_000);
    expect(branch.messages).toHaveLength(5);
    expect(branch.messages.at(-1)?.forkFromMessageId).toBe("m-4");
  });

  it("索引越界时收敛到合法范围", () => {
    const source = conversation(3);
    expect(buildBranchConversation(source, 999, "all").messages).toHaveLength(3);
    expect(buildBranchConversation(source, -5, "all").messages).toHaveLength(1);
  });

  it("分支对话带 parentSessionId / 新 id / 标题前缀，且不继承导入来源", () => {
    const source = conversation(10);
    const branch = buildBranchConversation(source, 5, "recent10", 1_800_000_000_000);
    expect(branch.id).not.toBe(source.id);
    expect(branch.id.startsWith("branch-")).toBe(true);
    expect(branch.parentSessionId).toBe(source.id);
    expect(branch.title).toBe(`${BRANCH_TITLE_PREFIX}${source.title}`);
    expect(branch.inheritMode).toBeUndefined();
    expect(branch.pinned).toBe(false);
  });

  it("每条复制出来的消息都带 forkId 与来源消息 id", () => {
    const source = conversation(4);
    const branch = buildBranchConversation(source, 3, "all", 1_800_000_000_000);
    const forkIds = new Set(branch.messages.map((item) => item.forkId));
    expect(forkIds.size).toBe(1);
    expect([...forkIds][0]).toBe(branch.messages[0].forkId);
    branch.messages.forEach((item, index) => {
      expect(item.id).not.toBe(source.messages[index].id);
      expect(item.id.endsWith(source.messages[index].id)).toBe(true);
      expect(item.forkFromMessageId).toBe(source.messages[index].id);
    });
  });

  it("深拷贝：改分支不影响原对话，原对话也不被追加消息", () => {
    const source = conversation(6);
    const beforeLength = source.messages.length;
    const branch = buildBranchConversation(source, 5, "all", 1_800_000_000_000);
    branch.messages[0].content = "被改过";
    branch.messages.push(message(99));
    expect(source.messages.length).toBe(beforeLength);
    expect(source.messages[0].content).toBe("内容 0");
  });
});
