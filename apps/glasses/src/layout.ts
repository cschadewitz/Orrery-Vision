import {
  BODY_PAD,
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  menuHeaderHeight,
  OPTION_BORDER,
  OPTION_PAD,
  OPTION_ROW,
  type GrayImage,
  type Level,
  type Page,
  type PageModel,
} from "@orrery-vision/shared";

export { CANVAS_HEIGHT, CANVAS_WIDTH };

export interface LayoutBox {
  kind: "text" | "list" | "image";
  id: number;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  capture: boolean;
  content?: string;
  items?: string[];
  borderWidth?: number;
  radius?: number;
  padding?: number;
  /** Text brightness. Left out, the glasses use the brightest. */
  level?: Level;
  image?: GrayImage;
}

/** Containers for a page drawn by the switchable screens. */
export function pageLayout(page: Page): LayoutBox[] {
  return page.boxes.map((box, index) => ({
    kind: box.kind,
    id: index + 1,
    name: box.name,
    x: box.x,
    y: box.y,
    width: box.w,
    height: box.h,
    capture: Boolean(box.capture),
    content: box.kind === "text" ? (box.text ?? "") : undefined,
    items: box.items,
    borderWidth: box.border ?? 0,
    radius: box.radius,
    padding: box.pad ?? 0,
    level: box.level,
    image: box.image,
  }));
}

/** Width of the read-only detail column. The list keeps the strip to its left. */
export const PANEL_WIDTH = 392;
export const PANEL_PAD = 2;
export const PANEL_BORDER = 1;

export function panelInnerWidth(): number {
  return PANEL_WIDTH - 2 * (PANEL_PAD + PANEL_BORDER);
}

/**
 * Inbox or runs list on the left, detail text in a full-height column on the right.
 * The two regions do not overlap: the display has no fill, so a panel on top of
 * the list would show both texts at once.
 */
export function rightPanelLayout(list: PageModel, panelText: string): LayoutBox[] {
  const listWidth = CANVAS_WIDTH - PANEL_WIDTH;
  const headerHeight = menuHeaderHeight(list.text, listWidth);
  return [
    {
      kind: "text",
      id: 1,
      name: "header",
      x: 0,
      y: 0,
      width: listWidth,
      height: headerHeight,
      capture: false,
      content: list.text,
      borderWidth: 0,
      padding: BODY_PAD,
    },
    {
      kind: "list",
      id: 2,
      name: "items",
      x: 0,
      y: headerHeight,
      width: listWidth,
      height: CANVAS_HEIGHT - headerHeight,
      capture: false,
      items: list.listItems ?? [],
      borderWidth: 1,
      padding: BODY_PAD,
    },
    {
      kind: "text",
      id: 3,
      name: "panel",
      x: listWidth,
      y: 0,
      width: PANEL_WIDTH,
      height: CANVAS_HEIGHT,
      capture: true,
      content: panelText,
      borderWidth: PANEL_BORDER,
      padding: PANEL_PAD,
    },
  ];
}

/** Absolute containers for one page. Exactly one of them captures input. */
export function layoutFor(page: PageModel): LayoutBox[] {
  if (page.variant === "choices" && page.choices && page.choices.length > 0) {
    return choiceLayout(page.choices, page.text);
  }
  if (page.variant === "text" || !page.listItems) {
    return [
      {
        kind: "text",
        id: 1,
        name: "main",
        x: 0,
        y: 0,
        width: CANVAS_WIDTH,
        height: CANVAS_HEIGHT,
        capture: true,
        content: page.text,
        borderWidth: 0,
        padding: BODY_PAD,
      },
    ];
  }
  const headerHeight = menuHeaderHeight(page.text);
  return [
    {
      kind: "text",
      id: 1,
      name: "header",
      x: 0,
      y: 0,
      width: CANVAS_WIDTH,
      height: headerHeight,
      capture: false,
      content: page.text,
      borderWidth: 0,
      padding: BODY_PAD,
    },
    {
      kind: "list",
      id: 2,
      name: "items",
      x: 0,
      y: headerHeight,
      width: CANVAS_WIDTH,
      height: CANVAS_HEIGHT - headerHeight,
      capture: true,
      items: page.listItems,
      borderWidth: 1,
      padding: BODY_PAD,
    },
  ];
}

function choiceLayout(choices: NonNullable<PageModel["choices"]>, text: string): LayoutBox[] {
  const count = choices.length;
  const slot = Math.floor(CANVAS_WIDTH / count);
  const body: LayoutBox = {
    kind: "text",
    id: 1,
    name: "body",
    x: 0,
    y: 0,
    width: CANVAS_WIDTH,
    height: CANVAS_HEIGHT - OPTION_ROW,
    capture: true,
    content: text,
    borderWidth: 0,
    padding: BODY_PAD,
  };
  const chips = choices.map((choice, index) => {
    const x = index * slot;
    const width = index === count - 1 ? CANVAS_WIDTH - x : slot;
    return {
      kind: "text" as const,
      id: index + 2,
      name: `opt${index}`,
      x,
      y: CANVAS_HEIGHT - OPTION_ROW,
      width,
      height: OPTION_ROW,
      capture: false,
      content: choice.label,
      borderWidth: choice.focused ? OPTION_BORDER : 0,
      padding: OPTION_PAD,
    };
  });
  return [body, ...chips];
}
