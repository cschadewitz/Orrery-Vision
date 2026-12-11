import type { PageModel } from "@orrery-vision/shared";

export const CANVAS_WIDTH = 576;
export const CANVAS_HEIGHT = 288;

export interface LayoutBox {
  kind: "text" | "list";
  id: number;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  capture: boolean;
  content?: string;
  items?: string[];
}

const HEADER: Record<PageModel["variant"], number> = {
  menu: 120,
  gate: 156,
  text: CANVAS_HEIGHT,
};

/** Absolute containers for one page. Exactly one of them captures input. */
export function layoutFor(page: PageModel): LayoutBox[] {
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
      },
    ];
  }
  const headerHeight = HEADER[page.variant];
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
    },
  ];
}
