import {
  BODY_PAD,
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  menuHeaderHeight,
  OPTION_BORDER,
  OPTION_PAD,
  OPTION_ROW,
  type PageModel,
} from "@orrery-vision/shared";

export { CANVAS_HEIGHT, CANVAS_WIDTH };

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
  borderWidth?: number;
  padding?: number;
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
