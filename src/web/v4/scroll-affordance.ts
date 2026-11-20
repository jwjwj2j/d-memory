/**
 * 「回到顶部」按钮的显隐规则。
 *
 * 只在这里判断，避免 main.ts 里再写一份：按钮存在的前提是「上翻过、还能继续往上」，
 * 已经在顶部时它点下去没有任何效果，不该继续挂在页面上。
 */
export interface ScrollTopAffordanceInput {
  /** 当前滚动位置。 */
  scrollTop: number;
  /** 距离底部还剩多少像素。 */
  fromBottom: number;
  /** 滚动区可视高度。 */
  viewport: number;
}

/** 顶部容差：0 与 1 像素的抖动不该让按钮闪一下。 */
const TOP_EPSILON_PX = 2;

export function scrollTopButtonHidden(input: ScrollTopAffordanceInput): boolean {
  if (input.scrollTop <= TOP_EPSILON_PX) return true;
  return input.fromBottom <= input.viewport;
}
