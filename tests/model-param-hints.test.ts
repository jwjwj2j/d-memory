import { describe, expect, it } from "vitest";
import {
  MODEL_PARAMETER_HINTS,
  MODEL_PARAMETER_INTRO,
  describeParameterValue,
  hintFor,
  rangeLabel,
} from "../src/web/v4/model-param-hints";
import { DEFAULT_MODEL_PARAMETERS, MODEL_PARAMETER_LIMITS } from "../src/web/v4/types";

const keys = ["temperature", "topP", "maxTokens", "contextTokens"] as const;

describe("模型参数提示", () => {
  it("四个参数都有标签、解释、推荐值与范围", () => {
    for (const key of keys) {
      const hint = hintFor(key);
      expect(hint.label.length).toBeGreaterThan(0);
      expect(hint.summary.length).toBeGreaterThan(10);
      expect(hint.detail.length).toBeGreaterThan(5);
      expect(hint.recommended).toContain(String(DEFAULT_MODEL_PARAMETERS[key]));
      expect(rangeLabel(key)).toContain(String(MODEL_PARAMETER_LIMITS[key].min));
      expect(rangeLabel(key)).toContain(String(MODEL_PARAMETER_LIMITS[key].max));
    }
    expect(MODEL_PARAMETER_HINTS).toHaveLength(keys.length);
  });

  it("只有最大输出与上下文长度有 0 值语义", () => {
    expect(hintFor("maxTokens").zeroMeaning).toContain("服务端默认");
    expect(hintFor("contextTokens").zeroMeaning).toContain("不裁剪");
    expect(hintFor("temperature").zeroMeaning).toBeUndefined();
    expect(hintFor("topP").zeroMeaning).toBeUndefined();
  });

  it("0 值在汇总里说人话，不显示裸 0", () => {
    expect(describeParameterValue("maxTokens", 0)).toContain("服务端默认");
    expect(describeParameterValue("contextTokens", 0)).toContain("不裁剪");
    expect(describeParameterValue("maxTokens", 1024)).toBe("1024");
    expect(describeParameterValue("temperature", 0.7)).toBe("0.7");
  });

  it("统一说明提醒参数只作用于当前连接", () => {
    expect(MODEL_PARAMETER_INTRO).toContain("当前这套连接");
    expect(MODEL_PARAMETER_INTRO).toContain("只调一个");
  });
});
