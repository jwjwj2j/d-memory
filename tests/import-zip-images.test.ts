/**
 * ZIP 导入的图片路径：官网「导出我的数据」用 mapping 树，ZIP 分片导出沿用同一结构。
 * 这类会话曾整条被当成坏包跳过（带图的对话因此消失），测试锁住三条：
 *   - mapping 结构能解析出对话并保留图片附件
 *   - FILE 片段的 export_path / file_id / file_type 被保留
 *   - 包内按 file_id 命名（与 file_name 对不上）时，仍能取到原图并回填 key
 */
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { importDatasetFile } from "../src/web/dataset";
import type { ImportedAttachment } from "../src/web/dataset";

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

async function zipFile(name: string, entries: Record<string, unknown>): Promise<File> {
  const zip = new JSZip();
  for (const [path, value] of Object.entries(entries)) {
    if (value instanceof Uint8Array || typeof value === "string") zip.file(path, value);
    else zip.file(path, JSON.stringify(value));
  }
  const bytes = await zip.generateAsync({ type: "uint8array" });
  return new File([bytes.buffer as ArrayBuffer], name, { type: "application/zip" });
}

/** 一条 mapping 结构的会话：用户发图 + 助手回答。 */
function mappingSession(id: string, files: Record<string, unknown>[], extra = {}) {
  return {
    id,
    title: "带图的对话",
    inserted_at: "2026-11-01T00:00:00.000Z",
    updated_at: "2026-11-01T00:10:00.000Z",
    mapping: {
      root: { id: "root", parent: null, children: ["u1"], message: null },
      u1: {
        id: "u1",
        parent: "root",
        children: ["a1"],
        message: {
          inserted_at: "2026-11-01T00:00:00.000Z",
          fragments: [{ type: "REQUEST", content: "看这张图" }],
        },
      },
      a1: {
        id: "a1",
        parent: "u1",
        children: [],
        message: {
          inserted_at: "2026-11-01T00:01:00.000Z",
          fragments: [{ type: "RESPONSE", content: "看到了" }, { type: "FILE", files }],
        },
      },
    },
    ...extra,
  };
}

describe("ZIP mapping 结构的图片导入", () => {
  it("mapping 会话不再被整条跳过，并按 export_path 取回原图", async () => {
    const seen: ImportedAttachment[] = [];
    const source = await importDatasetFile(
      await zipFile("mapping-image.zip", {
        "chat_session_index.json": [{ id: "m1", title: "带图的对话" }],
        "chat_sessions/m1.json": mappingSession("m1", [
          { file_id: "f1", file_name: "shot.png", file_size: PNG.byteLength, export_path: "chat_sessions/m1_files/f1.png" },
        ]),
        "chat_sessions/m1_files/f1.png": PNG,
      }),
      () => {},
      { onAttachment: (attachment) => void seen.push(attachment) },
    );

    expect(source.conversations).toHaveLength(1);
    expect(source.conversations[0].messages.map((message) => message.content)).toEqual(["看这张图", "看到了"]);
    expect(seen).toHaveLength(1);
    expect(seen[0].key).toBe("chat_sessions/m1_files/f1.png");
    const attachment = source.conversations[0].messages.flatMap((message) => message.attachments ?? [])[0];
    expect(attachment).toMatchObject({
      name: "shot.png",
      fileId: "f1",
      key: "chat_sessions/m1_files/f1.png",
    });
  });

  it("包内按 file_id 命名、与 file_name 对不上时，仍能取到原图", async () => {
    const seen: ImportedAttachment[] = [];
    const source = await importDatasetFile(
      await zipFile("id-named.zip", {
        "chat_session_index.json": [{ id: "m2", title: "改名的图" }],
        "chat_sessions/m2.json": mappingSession("m2", [
          { file_id: "9f2c", file_name: "截图 2026-11-01 下午.png", file_size: PNG.byteLength },
        ]),
        "chat_sessions/m2_files/9f2c.png": PNG,
      }),
      () => {},
      { onAttachment: (attachment) => void seen.push(attachment) },
    );

    expect(seen).toHaveLength(1);
    expect(seen[0].key).toBe("chat_sessions/m2_files/9f2c.png");
    expect(seen[0].mime).toBe("image/png");
    expect(source.conversations[0].messages.flatMap((m) => m.attachments ?? [])[0]).toMatchObject({
      name: "截图 2026-11-01 下午.png",
      key: "chat_sessions/m2_files/9f2c.png",
    });
  });

  it("没有扩展名但带 file_type=image/* 的附件也算图片", async () => {
    const seen: ImportedAttachment[] = [];
    await importDatasetFile(
      await zipFile("typed.zip", {
        "chat_session_index.json": [{ id: "m3", title: "无扩展名" }],
        "chat_sessions/m3.json": mappingSession("m3", [
          { file_id: "a7", file_name: "图片附件", file_size: PNG.byteLength, file_type: "image/png" },
        ]),
        "chat_sessions/m3_files/a7": PNG,
      }),
      () => {},
      { onAttachment: (attachment) => void seen.push(attachment) },
    );

    expect(seen).toHaveLength(1);
    expect(seen[0].key).toBe("chat_sessions/m3_files/a7");
    expect(seen[0].mime).toBe("image/png");
  });
});
