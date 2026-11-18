import { beforeEach, describe, expect, it } from "vitest";
import "fake-indexeddb/auto";
import { deleteWallpaper, readWallpaper, writeWallpaper, type WallpaperRecord } from "../src/web/v4/wallpaper-store";

function record(id: string, name = id): WallpaperRecord {
  return {
    id,
    name,
    mime: "image/jpeg",
    width: 10,
    height: 10,
    createdAt: Date.now(),
    blob: new Blob(["x"], { type: "image/jpeg" }),
  };
}

describe("wallpaper store", () => {
  beforeEach(async () => {
    await deleteWallpaper();
  });

  it("写入后能读回", async () => {
    await writeWallpaper(record("a"));
    const saved = await readWallpaper();
    expect(saved?.id).toBe("a");
    expect(saved?.blob.type).toBe("image/jpeg");
  });

  it("替换时删除旧记录，只保留一条", async () => {
    await writeWallpaper(record("a"));
    await writeWallpaper(record("b"));
    const saved = await readWallpaper();
    expect(saved?.id).toBe("b");

    const { openWallpaperDb } = await import("../src/web/v4/wallpaper-store");
    const db = await openWallpaperDb();
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const request = db.transaction("wallpapers", "readonly").objectStore("wallpapers").getAllKeys();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    expect(keys).toEqual(["b"]);
  });

  it("删除后读回 null", async () => {
    await writeWallpaper(record("a"));
    await deleteWallpaper();
    expect(await readWallpaper()).toBeNull();
  });
});
