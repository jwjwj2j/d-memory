/**
 * 图像入口门控。三因分开判断，文案指向真正缺的那一层：
 * - provider：当前不是 DeepSeek 官方地址
 * - model：官方地址，但当前模型没有视觉能力
 * - capability：官方地址 + 模型支持，但设置里关了 vision
 */
export type ImageGateReason = "ok" | "provider" | "model" | "capability";

export interface ImageGateInput {
  providerSupports: boolean;
  modelSupports: boolean;
  visionEnabled: boolean;
}

export function imageGateReason(input: ImageGateInput): ImageGateReason {
  if (!input.providerSupports) return "provider";
  if (!input.modelSupports) return "model";
  if (!input.visionEnabled) return "capability";
  return "ok";
}

export function imageGateText(reason: ImageGateReason): string {
  if (reason === "provider") return "该服务商不支持图像输入，请切到 DeepSeek 官方地址";
  if (reason === "model") return "该模型不支持图像";
  if (reason === "capability") return "图像能力已关闭，请先在设置中开启";
  return "选择图片（最多 4 张）";
}

export const MAX_MESSAGE_IMAGES = 4;
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
