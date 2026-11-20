/**
 * 图像入口门控。只判断真正缺的那一层，两因分开：
 * - provider：当前不是 DeepSeek 官方地址（第三方接口没有视觉能力）
 * - model：官方地址，但当前模型不支持图像（deepseek-v4-pro）
 *
 * 图像能力属于模型本身，不再受「设置里的开关」限制：以前默认关闭的
 * `capabilities.vision` 会让图片入口一直报错，用户以为功能坏了。
 */
export type ImageGateReason = "ok" | "provider" | "model";

export interface ImageGateInput {
  providerSupports: boolean;
  modelSupports: boolean;
}

export function imageGateReason(input: ImageGateInput): ImageGateReason {
  if (!input.providerSupports) return "provider";
  if (!input.modelSupports) return "model";
  return "ok";
}

export function imageGateText(reason: ImageGateReason): string {
  if (reason === "provider") return "图像输入只支持 DeepSeek 官方地址，当前服务商不支持";
  if (reason === "model") return "当前模型不支持图像，切到 deepseek-flash 即可";
  return "选择图片（最多 4 张）";
}

export const MAX_MESSAGE_IMAGES = 4;
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
