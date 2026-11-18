const MAX_EDGE = 2560;
const JPEG_QUALITY = 0.85;
const MAX_INPUT_BYTES = 30 * 1024 * 1024;

export type WallpaperImageErrorCode = "type" | "too-large" | "decode" | "encode";

export class WallpaperImageError extends Error {
  readonly code: WallpaperImageErrorCode;

  constructor(code: WallpaperImageErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "WallpaperImageError";
    this.code = code;
  }
}

export interface WallpaperImageResult {
  id: string;
  name: string;
  mime: string;
  width: number;
  height: number;
  blob: Blob;
}

/** 等比缩到长边上限；小图不放大。 */
export function fitWallpaperSize(width: number, height: number, maxEdge = MAX_EDGE): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (!Number.isFinite(longest) || longest <= 0) return { width: 1, height: 1 };
  if (longest <= maxEdge) return { width: Math.round(width), height: Math.round(height) };
  const ratio = maxEdge / longest;
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
}

function newId(): string {
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `wallpaper-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function isImageFile(file: File): boolean {
  return file.type.startsWith("image/");
}

async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; revoke: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        revoke: () => bitmap.close(),
      };
    } catch {
      /* WebView 不支持时退回 <img> 解码。 */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片解码失败"));
      el.src = url;
    });
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      revoke: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("图片编码失败"))),
      "image/jpeg",
      JPEG_QUALITY,
    );
  });
}

/**
 * 上传前先真解码，再等比压缩到长边 2560 / JPEG 0.85。
 * 只处理静态图；GIF 也会被压成首帧，这是「静态壁纸」的有意边界。
 */
export async function compressWallpaper(file: File): Promise<WallpaperImageResult> {
  if (!isImageFile(file)) {
    throw new WallpaperImageError("type", "只支持图片文件（PNG / JPEG / WebP / GIF 首帧）");
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new WallpaperImageError("too-large", "图片超过 30 MB，请先换一张更小的图");
  }

  let decoded: Awaited<ReturnType<typeof decode>>;
  try {
    decoded = await decode(file);
  } catch (error) {
    throw new WallpaperImageError("decode", "图片无法解码，可能已损坏或格式不受支持", { cause: error });
  }

  try {
    const size = fitWallpaperSize(decoded.width, decoded.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new WallpaperImageError("encode", "无法创建画布，图片未保存");
    context.drawImage(decoded.source, 0, 0, size.width, size.height);

    let blob: Blob;
    try {
      blob = await canvasToBlob(canvas);
    } catch (error) {
      throw new WallpaperImageError("encode", "图片压缩失败，请换一张图重试", { cause: error });
    }

    return {
      id: newId(),
      name: file.name || "壁纸.jpg",
      mime: blob.type,
      width: size.width,
      height: size.height,
      blob,
    };
  } finally {
    decoded.revoke();
  }
}
