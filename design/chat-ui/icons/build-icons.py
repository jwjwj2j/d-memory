#!/usr/bin/env python3
"""把 design/chat-ui/icons/svg/*.svg 汇总成一份可用素材。

产物：
  chat-icons.svg        symbol sprite，可整段内联进 HTML，或放到静态目录用 <use> 引用
  icons.json           图标清单 + 几何数据（给脚本、预览页、后续检索用）
  chat-icons.ts.fragment  可直接粘进 src/web/icons.ts 的 ICONS 映射条目

用法：
  python design/chat-ui/icons/build-icons.py
只读 svg/ 目录，重复运行结果一致。
"""
from __future__ import annotations

import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
SVG_DIR = HERE / "svg"
SPRITE = HERE / "chat-icons.svg"
MANIFEST = HERE / "icons.json"
TS_FRAGMENT = HERE / "chat-icons.ts.fragment"

VIEWBOX = "0 0 24 24"
ATTRS = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'

# 名字 -> 用途说明；不在表里的图标用文件名兜底
PURPOSE = {
    "copy": "复制消息",
    "refresh-cw": "重新生成",
    "pencil": "编辑 / 改写",
    "thumbs-up": "赞",
    "thumbs-down": "踩",
    "share-2": "分享 / 导出",
    "more-horizontal": "更多操作",
    "quote": "引用",
    "paperclip": "添加附件",
    "send": "发送",
    "square": "停止生成",
    "chevron-down": "展开 / 滚动到底",
    "arrow-down": "跳到底部",
    "arrow-up": "发送 / 上移",
    "message-square": "对话条目",
    "loader-circle": "生成中",
    "alert-circle": "错误 / 警告",
    "clock": "耗时 / 历史",
    "link-2": "引用链接",
    "bookmark": "收藏",
    "corner-down-left": "回复 / 引用提问",
    "message-square-plus": "新建对话",
    "panel-left": "侧栏开关",
    "check-check": "多选 / 已读",
}


def inner_svg(text: str) -> str:
    body = re.search(r"<svg[^>]*>(.*?)</svg>", text, re.S)
    if not body:
        raise ValueError("missing <svg> wrapper")
    inner = body.group(1)
    inner = re.sub(r"<!--.*?-->", "", inner, flags=re.S)
    return re.sub(r"\s+", " ", inner).strip()


def main() -> None:
    files = sorted(SVG_DIR.glob("*.svg"))
    if not files:
        raise SystemExit(f"no svg in {SVG_DIR}")

    symbols: list[str] = []
    manifest: list[dict] = []
    ts_lines: list[str] = []

    for path in files:
        name = path.stem
        inner = inner_svg(path.read_text(encoding="utf-8"))
        symbols.append(f'  <symbol id="i-{name}" viewBox="{VIEWBOX}" {ATTRS}>{inner}</symbol>')
        manifest.append(
            {
                "id": f"i-{name}",
                "name": name,
                "purpose": PURPOSE.get(name, ""),
                "viewBox": VIEWBOX,
                "paths": inner,
                "file": f"svg/{name}.svg",
            }
        )
        ts_lines.append(f"  {json.dumps(name)}: {json.dumps(inner, ensure_ascii=False)},")

    SPRITE.write_text(
        "<!-- Lucide 图标子集（ISC License，见 LICENSE-lucide.txt）。"
        "由 build-icons.py 生成，勿手改。 -->\n"
        '<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="display:none">\n'
        + "\n".join(symbols)
        + "\n</svg>\n",
        encoding="utf-8",
    )

    MANIFEST.write_text(
        json.dumps(
            {
                "source": "lucide-static@0.469.0",
                "license": "ISC",
                "viewBox": VIEWBOX,
                "count": len(manifest),
                "icons": manifest,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    TS_FRAGMENT.write_text(
        "// 粘进 src/web/icons.ts 的 ICONS 映射，并把键名加进 IconName 联合类型。\n"
        "// 由 design/chat-ui/icons/build-icons.py 生成。\n"
        + "\n".join(ts_lines)
        + "\n",
        encoding="utf-8",
    )

    print(f"icons={len(manifest)} sprite={SPRITE.stat().st_size}B manifest={MANIFEST.stat().st_size}B")


if __name__ == "__main__":
    main()
