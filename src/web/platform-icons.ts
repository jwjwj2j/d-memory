import type { ChatPlatform } from "../types";
import chatgpt from "./assets/platforms/chatgpt.png";
import claude from "./assets/platforms/claude.png";
import deepseek from "./assets/platforms/deepseek.png";
import doubao from "./assets/platforms/doubao.png";
import gemini from "./assets/platforms/gemini.png";
import glm from "./assets/platforms/glm.png";
import kimi from "./assets/platforms/kimi.png";
import qwen from "./assets/platforms/qwen.png";
import yuanbao from "./assets/platforms/yuanbao.png";

/** 平台图标来自用户提供的矩阵截图，已裁掉外圈边框并统一为 96×96。 */
export const PLATFORM_ICONS: Record<ChatPlatform, string> = {
  deepseek,
  chatgpt,
  claude,
  gemini,
  kimi,
  doubao,
  yuanbao,
  qwen,
  glm,
};
