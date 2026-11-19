import full1 from "../assets/wallpapers/full-01.webp";
import full2 from "../assets/wallpapers/full-02.webp";
import full3 from "../assets/wallpapers/full-03.webp";
import full4 from "../assets/wallpapers/full-04.webp";
import full5 from "../assets/wallpapers/full-05.webp";
import full6 from "../assets/wallpapers/full-06.webp";
import full7 from "../assets/wallpapers/full-07.webp";
import full8 from "../assets/wallpapers/full-08.webp";
import full9 from "../assets/wallpapers/full-09.webp";
import full10 from "../assets/wallpapers/full-10.webp";
import thumb1 from "../assets/wallpapers/thumb-01.webp";
import thumb2 from "../assets/wallpapers/thumb-02.webp";
import thumb3 from "../assets/wallpapers/thumb-03.webp";
import thumb4 from "../assets/wallpapers/thumb-04.webp";
import thumb5 from "../assets/wallpapers/thumb-05.webp";
import thumb6 from "../assets/wallpapers/thumb-06.webp";
import thumb7 from "../assets/wallpapers/thumb-07.webp";
import thumb8 from "../assets/wallpapers/thumb-08.webp";
import thumb9 from "../assets/wallpapers/thumb-09.webp";
import thumb10 from "../assets/wallpapers/thumb-10.webp";
import type { BuiltinWallpaperId } from "./types";

export interface BuiltinWallpaper {
  id: BuiltinWallpaperId;
  title: string;
  full: string;
  thumb: string;
  /** Unsplash photo id；署名见 assets/wallpapers/ATTRIBUTION.md。 */
  credit: string;
}

export const BUILTIN_WALLPAPERS: readonly BuiltinWallpaper[] = [
  { id: "builtin-1", title: "山峦日落", full: full1, thumb: thumb1, credit: "photo-1506905925346-21bda4d32df4" },
  { id: "builtin-2", title: "晨雾山丘", full: full2, thumb: thumb2, credit: "photo-1470071459604-3b5ec3a7fe05" },
  { id: "builtin-3", title: "林间阳光", full: full3, thumb: thumb3, credit: "photo-1441974231531-c6227db76b6e" },
  { id: "builtin-4", title: "湖畔暮色", full: full4, thumb: thumb4, credit: "photo-1501785888041-af3ef285b470" },
  { id: "builtin-5", title: "星空雪山", full: full5, thumb: thumb5, credit: "photo-1519681393784-d120267933ba" },
  { id: "builtin-6", title: "原野日出", full: full6, thumb: thumb6, credit: "photo-1472214103451-9374bd1c798e" },
  { id: "builtin-7", title: "山谷光束", full: full7, thumb: thumb7, credit: "photo-1469474968028-56623f02e42e" },
  { id: "builtin-8", title: "彩丘", full: full8, thumb: thumb8, credit: "photo-1493246507139-91e8fad9978e" },
  { id: "builtin-9", title: "深空星云", full: full9, thumb: thumb9, credit: "photo-1462331940025-496dfbfc7564" },
  { id: "builtin-10", title: "极光", full: full10, thumb: thumb10, credit: "photo-1519904981063-b0cf448d479e" },
];

export function builtinById(id: string | null | undefined): BuiltinWallpaper {
  return BUILTIN_WALLPAPERS.find((item) => item.id === id) ?? BUILTIN_WALLPAPERS[0];
}
