#!/usr/bin/env python3
"""把 chat-icons.svg 内联进 preview.html 的 <!-- SPRITE --> 占位。

预览页要求单文件自包含，图标不能走外部引用，所以每次重建图标后跑一遍。
用法：python design/chat-ui/tools/inline-sprite.py
"""
from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPRITE = ROOT / "icons" / "chat-icons.svg"
PREVIEW = ROOT / "preview.html"
MARKER = "<!-- SPRITE -->"
SPRITE_BLOCK = re.compile(
    r'<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="display:none">.*?</svg>',
    re.S,
)


def main() -> None:
    html = PREVIEW.read_text(encoding="utf-8")
    sprite = SPRITE.read_text(encoding="utf-8").strip()
    if html.count(MARKER) == 1:
        html = html.replace(MARKER, sprite)
    elif SPRITE_BLOCK.search(html):
        html = SPRITE_BLOCK.sub(lambda _match: sprite, html, count=1)
    else:
        raise SystemExit("no marker and no existing sprite block in preview.html")
    PREVIEW.write_text(html, encoding="utf-8")
    print(f"inlined {len(sprite)}B into {PREVIEW.name}")


if __name__ == "__main__":
    main()
