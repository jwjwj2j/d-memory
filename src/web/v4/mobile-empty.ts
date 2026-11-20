/**
 * 移动端空状态显隐：只认「当前在对话视图、没有已保存对话、也没有正在编辑的新对话草稿」。
 *
 * 之前只看 conversations.length，导致新建草稿后空状态浮层仍然盖住输入框；
 * 用户必须先导入一条对话才能开始聊天。把这条规则抽成纯函数，便于回归测试。
 */
export interface MobileEmptyStateInput {
  isMobile: boolean;
  view: string;
  conversationCount: number;
  hasDraft: boolean;
}

export function shouldShowMobileEmptyState(input: MobileEmptyStateInput): boolean {
  return input.isMobile && input.view === "conversation" && input.conversationCount === 0 && !input.hasDraft;
}
