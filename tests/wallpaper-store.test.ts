import { beforeEach, describe, expect, it } from "vitest";
import "fake-indexeddb/auto";
import {
  deleteWallpaper,
  listWallpaperRecords,
  listWallpaperThumbs,
  readWallpaper,
  writeWallpaper,
  type WallpaperRecord,
} from "../src/web/v4/wallpaper-store";

function record(id: string, createdAt = Date.now(), withThumb = true): WallpaperRecord {
  return {
    id,
    name: id,
    mime: "image/jpeg",
    width: 10,
    height: 10,
    createdAt,
    blob: new Blob(["full-" + id], { type: "image/jpeg" }),
    ...(withThumb ? { thumb: new Blob(["thumb-" + id], { type: "image/jpeg" }) } : {}),
  };
}

describe("wallpaper store", () => {
  beforeEach(async () => {
    await deleteWallpaper();
  });

  it("写入后能按 id 读回", async () => {
    await writeWallpaper(record("a"));
    const saved = await readWallpaper("a");
    expect(saved?.id).toBe("a");
    expect(saved?.blob.type).toBe("image/jpeg");
  });

  it("多张并存，不互相删除", async () => {
    await writeWallpaper(record("a", 1));
    await writeWallpaper(record("b", 2));
    await writeWallpaper(record("c", 3));

    expect((await readWallpaper())?.id).toBe("c");
    expect((await readWallpaper("a"))?.id).toBe("a");
    expect((await readWallpaper("b"))?.id).toBe("b");
    expect((await listWallpaperRecords()).map((item) => item.id)).toEqual(["a", "b", "c"]);
  });

  it("缩略图仓只读小图，按创建时间升序", async () => {
    await writeWallpaper(record("b", 2));
    await writeWallpaper(record("a", 1));
    const thumbs = await listWallpaperThumbs();
    expect(thumbs.map((item) => item.id)).toEqual(["a", "b"]);
    expect(await thumbs[0].blob.text()).toBe("thumb-a");
  });

  it("旧记录没有 thumb 时仍能列出完整记录，等待外部补图", async () => {
    await writeWallpaper(record("legacy", 1, false));
    expect(await listWallpaperThumbs()).toEqual([]);
    const records = await listWallpaperRecords();
    expect(records[0]?.id).toBe("legacy");
    expect(records[0]?.thumb).toBeUndefined();
  });

  it("删除单条只删该条，清空才删全部", async () => {
    await writeWallpaper(record("a", 1));
    await writeWallpaper(record("b", 2));
    await deleteWallpaper("a");
    expect(await readWallpaper("a")).toBeNull();
    expect((await readWallpaper("b"))?.id).toBe("b");

    await deleteWallpaper();
    expect(await readWallpaper()).toBeNull();
    expect(await listWallpaperThumbs()).toEqual([]);
  });
});
