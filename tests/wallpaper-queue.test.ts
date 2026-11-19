import { describe, expect, it } from "vitest";
import {
  addQueueItem,
  moveItem,
  nextQueueIndex,
  reindexAfterMove,
  removeQueueItem,
} from "../src/web/v4/wallpaper-queue";

describe("wallpaper queue 纯函数", () => {
  it("向前拖拽，当前项跟着走", () => {
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(reindexAfterMove(2, 2, 0, 3)).toBe(0);
  });

  it("向后拖拽，跨过当前项时当前项前移", () => {
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(reindexAfterMove(1, 0, 2, 3)).toBe(0);
  });

  it("移动当前项以外的项，当前下标按方向修正", () => {
    expect(reindexAfterMove(2, 0, 1, 3)).toBe(2);
    expect(reindexAfterMove(0, 1, 2, 3)).toBe(0);
  });

  it("循环队列前进一格并回绕", () => {
    expect(nextQueueIndex(0, 3)).toBe(1);
    expect(nextQueueIndex(2, 3)).toBe(0);
    expect(nextQueueIndex(0, 0)).toBe(0);
  });

  it("删除当前项后指向下一项，删最后一项回退", () => {
    expect(removeQueueItem(["a", "b", "c"], 1, 1)).toMatchObject({
      queue: ["a", "c"],
      index: 1,
      removedCurrent: true,
    });
    expect(removeQueueItem(["a", "b", "c"], 2, 2)).toMatchObject({
      queue: ["a", "b"],
      index: 1,
      removedCurrent: true,
    });
  });

  it("删除当前项之前的项，当前下标减一", () => {
    expect(removeQueueItem(["a", "b", "c"], 0, 2)).toMatchObject({
      queue: ["b", "c"],
      index: 1,
      removedCurrent: false,
    });
  });

  it("追加去重并限制 24 项", () => {
    expect(addQueueItem(["a"], "b")).toEqual(["a", "b"]);
    expect(addQueueItem(["a"], "a")).toEqual(["a"]);
    const full = Array.from({ length: 24 }, (_, index) => `w-${index}`);
    expect(addQueueItem(full, "w-24")).toHaveLength(24);
  });
});
