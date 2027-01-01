import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  SETTINGS_INDEX,
  SETTINGS_GROUPS,
  isSettingsGroup,
  searchSettings,
  settingsGroupLabel,
} from "../src/web/v4/settings-index";

const settingsSource = readFileSync(
  fileURLToPath(new URL("../src/web/v4/app/views/SettingsView.tsx", import.meta.url)),
  "utf8",
);

describe("searchSettings", () => {
  it("空查询返回空数组，不展示默认列表", () => {
    expect(searchSettings("")).toEqual([]);
    expect(searchSettings("   ")).toEqual([]);
  });

  it("按同义词命中：缓存 → Token 用量，密钥 → 模型提供商", () => {
    expect(searchSettings("缓存")[0]?.id).toBe("usage");
    expect(searchSettings("密钥")[0]?.id).toBe("providers");
    expect(searchSettings("key")[0]?.id).toBe("providers");
    expect(searchSettings("回收")[0]?.id).toBe("trash");
  });

  it("多个词取交集，不只是任一命中", () => {
    const both = searchSettings("缓存 命中");
    expect(both.map((entry) => entry.id)).toEqual(["usage"]);
    expect(searchSettings("缓存 备份")).toEqual([]);
  });

  it("标题命中排在说明命中前面", () => {
    const results = searchSettings("恢复");
    expect(results[0]?.id).toBe("backup");
  });

  it("无匹配返回空数组", () => {
    expect(searchSettings("zzzz-not-a-setting")).toEqual([]);
  });

  it("尊重条数上限", () => {
    const all = searchSettings("导入", 8);
    expect(all.length).toBeGreaterThan(1);
    const limited = searchSettings("导入", 1);
    expect(limited).toHaveLength(1);
    expect(limited[0]).toEqual(all[0]);
  });
});

describe("settings index integrity", () => {
  it("每个条目的分组都在白名单里", () => {
    for (const entry of SETTINGS_INDEX) {
      expect(Object.keys(SETTINGS_GROUPS)).toContain(entry.group);
      expect(entry.title.trim()).not.toBe("");
      expect(entry.keywords.length).toBeGreaterThan(0);
    }
  });

  it("每个锚点都真实存在于设置页，防止跳转漂移", () => {
    for (const entry of SETTINGS_INDEX) {
      expect(settingsSource).toContain(`id="${entry.anchorId}"`);
    }
  });

  it("id 唯一，锚点可以复用但条目不能重名", () => {
    const ids = new Set(SETTINGS_INDEX.map((entry) => entry.id));
    expect(ids.size).toBe(SETTINGS_INDEX.length);
  });

  it("分组名与类型守卫一致", () => {
    expect(settingsGroupLabel("model")).toBe("模型");
    expect(isSettingsGroup("data")).toBe(true);
    expect(isSettingsGroup("unknown")).toBe(false);
  });
});
