import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  ICON_NAMES,
  ICON_PATHS,
  categoryIcon,
  getIconPaths,
  icon,
  type IconName,
} from "../src/web/icons";
import { ContextMenu } from "../src/web/v4/app/components/ContextMenu";
import { Icon } from "../src/web/v4/app/components/Icon";
import { IconButton } from "../src/web/v4/app/components/IconButton";
import { Modal } from "../src/web/v4/app/components/Modal";
import { Popover } from "../src/web/v4/app/components/Popover";

const REQUIRED_ICONS: IconName[] = [
  "volume-2",
  "square",
  "copy",
  "quote",
  "refresh-cw",
  "arrow-right",
  "arrow-left",
  "arrow-up",
  "arrow-down",
  "list",
  "more-vertical",
  "more-horizontal",
  "scan",
  "paperclip",
  "file-text",
  "globe",
  "lightbulb",
  "mic",
  "minus",
  "maximize-2",
  "chevron-down",
  "chevron-up",
  "check-square",
  "panel-left",
  "brand-nodes",
  "keyboard",
  "sparkles",
  "download",
  "pin",
  "trash",
  "git-branch",
  "check",
  "x",
  "plus",
  "search",
  "settings",
  "message-circle",
  "bar-chart",
  "image",
  "star",
  "edit-3",
  "corner-down-left",
  "folder",
  "database",
  "shield",
  "external-link",
  "clock",
  "filter",
];

describe("icon registry", () => {
  it("contains every required icon with non-empty SVG primitives", () => {
    for (const name of REQUIRED_ICONS) {
      expect(ICON_NAMES).toContain(name);
      expect(ICON_PATHS[name]).toBeTruthy();
      expect(getIconPaths(name)).toBe(ICON_PATHS[name]);
    }
  });

  it("keeps icon() and categoryIcon() backward compatible with stroke-width 1.75", () => {
    const svg = icon("sparkles", "extra-cls");
    expect(svg).toContain('class="icon extra-cls"');
    expect(svg).toContain('stroke="currentColor"');
    expect(svg).toContain('stroke-width="1.75"');
    expect(svg).toContain('stroke-linecap="round"');
    expect(svg).toContain('stroke-linejoin="round"');
    expect(svg).toContain(ICON_PATHS.sparkles);

    const catSvg = categoryIcon("编程开发");
    expect(catSvg).toContain("cat-icon");
    expect(catSvg).toContain(ICON_PATHS.code);

    const fallbackCat = categoryIcon("未知分类");
    expect(fallbackCat).toContain(ICON_PATHS.folder);
  });
});

describe("ui primitives SSR", () => {
  it("renders <Icon /> with default and custom props", () => {
    const defaultHtml = renderToStaticMarkup(React.createElement(Icon, { name: "search" }));
    expect(defaultHtml).toContain('width="16"');
    expect(defaultHtml).toContain('height="16"');
    expect(defaultHtml).toContain('stroke-width="1.75"');
    expect(defaultHtml).toContain('fill="none"');
    expect(defaultHtml).toContain('aria-hidden="true"');
    expect(defaultHtml).toContain("icon-search");

    const filledHtml = renderToStaticMarkup(
      React.createElement(Icon, {
        name: "star",
        size: 20,
        strokeWidth: 2,
        filled: true,
        className: "is-fav",
        "aria-label": "已收藏",
      }),
    );
    expect(filledHtml).toContain('width="20"');
    expect(filledHtml).toContain('fill="currentColor"');
    expect(filledHtml).toContain('role="img"');
    expect(filledHtml).toContain('aria-label="已收藏"');
    expect(filledHtml).not.toContain('aria-hidden="true"');
    expect(filledHtml).toContain("is-fav");
  });

  it("renders <IconButton /> with accessible label and state classes", () => {
    const html = renderToStaticMarkup(
      React.createElement(IconButton, {
        icon: "pin",
        label: "置顶对话",
        variant: "subtle",
        size: "sm",
        active: true,
      }),
    );
    expect(html).toContain('aria-label="置顶对话"');
    expect(html).toContain('title="置顶对话"');
    expect(html).toContain("ui-icon-btn");
    expect(html).toContain("is-sm");
    expect(html).toContain("is-subtle");
    expect(html).toContain("is-active");
    expect(html).toContain("icon-pin");
  });

  it("renders <Modal /> open and closed states with ARIA attributes and slots", () => {
    const closedHtml = renderToStaticMarkup(
      React.createElement(Modal, {
        open: false,
        onClose: vi.fn(),
        title: "隐藏",
        children: "body",
      }),
    );
    expect(closedHtml).toBe("");

    const openHtml = renderToStaticMarkup(
      React.createElement(Modal, {
        open: true,
        onClose: vi.fn(),
        title: "重命名对话",
        subtitle: "修改侧栏显示名称",
        size: "sm",
        footer: React.createElement("button", { type: "button" }, "保存"),
        children: React.createElement("p", null, "表单内容"),
      }),
    );
    expect(openHtml).toContain('role="dialog"');
    expect(openHtml).toContain('aria-modal="true"');
    expect(openHtml).toContain("aria-labelledby=");
    expect(openHtml).toContain("is-size-sm");
    expect(openHtml).toContain("重命名对话");
    expect(openHtml).toContain("修改侧栏显示名称");
    expect(openHtml).toContain("表单内容");
    expect(openHtml).toContain("保存");
    expect(openHtml).toContain("icon-x");
  });

  it("renders <Popover /> trigger and conditional menu content", () => {
    const closedHtml = renderToStaticMarkup(
      React.createElement(Popover, {
        open: false,
        onOpenChange: vi.fn(),
        trigger: React.createElement("button", { type: "button" }, "展开"),
        children: React.createElement("div", null, "菜单项"),
      }),
    );
    expect(closedHtml).toContain("展开");
    expect(closedHtml).not.toContain('role="menu"');

    const openHtml = renderToStaticMarkup(
      React.createElement(Popover, {
        open: true,
        onOpenChange: vi.fn(),
        placement: "top-end",
        ariaLabel: "附件菜单",
        trigger: React.createElement("button", { type: "button" }, "展开"),
        children: React.createElement("div", null, "上传图片"),
      }),
    );
    expect(openHtml).toContain('role="menu"');
    expect(openHtml).toContain('aria-label="附件菜单"');
    expect(openHtml).toContain("is-top-end");
    expect(openHtml).toContain("上传图片");
  });

  it("renders <ContextMenu /> items, dividers, shortcuts, danger and clamped coords", () => {
    const closedHtml = renderToStaticMarkup(
      React.createElement(ContextMenu, {
        open: false,
        x: 100,
        y: 100,
        items: [],
        onClose: vi.fn(),
      }),
    );
    expect(closedHtml).toBe("");

    const openHtml = renderToStaticMarkup(
      React.createElement(ContextMenu, {
        open: true,
        x: -20,
        y: 42,
        ariaLabel: "对话操作菜单",
        onClose: vi.fn(),
        items: [
          { id: "open", label: "打开", icon: "message-circle", shortcut: "Enter", onSelect: vi.fn() },
          { id: "trash", label: "移入回收站", icon: "trash", danger: true, dividerBefore: true, onSelect: vi.fn() },
          { id: "disabled", label: "不可用", disabled: true, onSelect: vi.fn() },
        ],
      }),
    );
    expect(openHtml).toContain('role="menu"');
    expect(openHtml).toContain('aria-label="对话操作菜单"');
    expect(openHtml).toContain("left:8px");
    expect(openHtml).toContain("top:42px");
    expect(openHtml).toContain("打开");
    expect(openHtml).toContain("Enter");
    expect(openHtml).toContain('role="separator"');
    expect(openHtml).toContain("is-danger");
    expect(openHtml).toContain("disabled");
    expect(openHtml).toContain("icon-trash");
  });
});
