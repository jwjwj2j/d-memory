import type { ModelParameters } from "./types";
import { DEFAULT_MODEL_PARAMETERS, MODEL_PARAMETER_LIMITS } from "./types";

export type ModelParameterKey = keyof ModelParameters;

/**
 * 模型参数的用户可见文案。
 *
 * 只放文案与映射，不放 DOM 状态：桌面弹窗、移动弹窗、汇总行共用同一份口径，
 * 范围直接读 MODEL_PARAMETER_LIMITS，避免文案和校验漂移。
 */
export interface ModelParameterHint {
  key: ModelParameterKey;
  label: string;
  /** 一句话解释：用在输入框正下方。 */
  summary: string;
  /** 更细的取舍说明：收在“详细说明”里。 */
  detail: string;
  /** 推荐值或默认值，例如「0.7（默认）」。 */
  recommended: string;
  /** 0 值的含义；没有 0 语义的参数不写。 */
  zeroMeaning?: string;
}

export const MODEL_PARAMETER_INTRO =
  "这些参数只作用于当前这套连接，切换模型时会一起切换。温度和 Top P 通常只调一个。";

export const MODEL_PARAMETER_HINTS: readonly ModelParameterHint[] = [
  {
    key: "temperature",
    label: "温度",
    summary: "控制随机性：0 最稳定，0.7 是日常默认，1.2 以上更发散、也更容易跑题。",
    detail: "写代码、查事实建议 0.2–0.5；头脑风暴可以 0.9–1.2。",
    recommended: `${DEFAULT_MODEL_PARAMETERS.temperature}（默认）`,
  },
  {
    key: "topP",
    label: "Top P",
    summary: "只从概率最高的前 P 部分选词，1 表示不限制。",
    detail: "一般不用改。需要收紧时优先调温度，不要两个一起调。",
    recommended: `${DEFAULT_MODEL_PARAMETERS.topP}（默认）`,
  },
  {
    key: "maxTokens",
    label: "最大输出",
    summary: "单条回复最多生成多少 tokens，不是上下文长度。",
    detail: "设太小会把回答截断；日常问答留 0，或 1024–2048。",
    recommended: `${DEFAULT_MODEL_PARAMETERS.maxTokens}（服务端默认）`,
    zeroMeaning: "0 = 用服务端默认，不下发这个字段",
  },
  {
    key: "contextTokens",
    label: "上下文长度",
    summary: "本机估算后发送多少历史 tokens。",
    detail: "超预算时先压缩较早的消息；1 个汉字约 1 token。",
    recommended: `${DEFAULT_MODEL_PARAMETERS.contextTokens}（不裁剪）`,
    zeroMeaning: "0 = 不裁剪历史",
  },
];

export function hintFor(key: ModelParameterKey): ModelParameterHint {
  const hint = MODEL_PARAMETER_HINTS.find((item) => item.key === key);
  if (!hint) throw new Error(`缺少参数提示：${key}`);
  return hint;
}

/** 形如「0–2」，供输入框旁的辅助说明使用。 */
export function rangeLabel(key: ModelParameterKey): string {
  const limit = MODEL_PARAMETER_LIMITS[key];
  return `${limit.min}–${limit.max}`;
}

/** 把当前值解释成一句人话；用于汇总与 0 值提示。 */
export function describeParameterValue(key: ModelParameterKey, value: ModelParameters[ModelParameterKey]): string {
  if (key === "maxTokens" || key === "contextTokens") {
    return value > 0 ? String(value) : hintFor(key).zeroMeaning ?? "不限";
  }
  return String(value);
}
