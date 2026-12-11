import {
  CreateStartUpPageContainer,
  ListContainerProperty,
  ListItemContainerProperty,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from "@evenrealities/even_hub_sdk";
import type { LayoutBox } from "./layout.js";

export interface Painter {
  paint(boxes: LayoutBox[], rebuildKey: string): Promise<void>;
}

/**
 * Draws with createStartUpPageContainer once, then rebuilds only when the list
 * structure changes. Header and body copy go through textContainerUpgrade.
 */
export function createPainter(bridge: EvenAppBridge): Painter {
  let started = false;
  let lastKey = "";
  let lastText = new Map<number, string>();

  return {
    async paint(boxes, rebuildKey) {
      const structureChanged = !started || lastKey !== rebuildKey;
      if (!started) {
        const result = await bridge.createStartUpPageContainer(new CreateStartUpPageContainer(pageProps(boxes)));
        if (result !== 0) {
          console.error("createStartUpPageContainer failed", result);
          return;
        }
        started = true;
        lastKey = rebuildKey;
        lastText = textMap(boxes);
        return;
      }
      if (structureChanged) {
        const ok = await bridge.rebuildPageContainer(new RebuildPageContainer(pageProps(boxes)));
        if (!ok) console.error("rebuildPageContainer failed");
        lastKey = rebuildKey;
        lastText = textMap(boxes);
        return;
      }
      for (const box of boxes) {
        if (box.kind !== "text" || box.content === undefined) continue;
        if (lastText.get(box.id) === box.content) continue;
        const ok = await bridge.textContainerUpgrade(
          new TextContainerUpgrade({
            containerID: box.id,
            containerName: box.name,
            content: box.content,
          }),
        );
        if (!ok) console.error("textContainerUpgrade failed", box.name);
        lastText.set(box.id, box.content);
      }
    },
  };
}

function pageProps(boxes: LayoutBox[]) {
  const textObject = boxes.filter((box) => box.kind === "text").map(textProps);
  const listObject = boxes.filter((box) => box.kind === "list").map(listProps);
  return {
    containerTotalNum: boxes.length,
    ...(textObject.length ? { textObject } : {}),
    ...(listObject.length ? { listObject } : {}),
  };
}

function textProps(box: LayoutBox) {
  return new TextContainerProperty({
    xPosition: box.x,
    yPosition: box.y,
    width: box.width,
    height: box.height,
    borderWidth: box.borderWidth ?? 0,
    borderColor: box.borderWidth ? 12 : 5,
    paddingLength: box.padding ?? 2,
    containerID: box.id,
    containerName: box.name,
    content: box.content ?? "",
    isEventCapture: box.capture ? 1 : 0,
    zOrderIndex: box.id,
  });
}

function listProps(box: LayoutBox) {
  const items = box.items ?? [];
  return new ListContainerProperty({
    xPosition: box.x,
    yPosition: box.y,
    width: box.width,
    height: box.height,
    borderWidth: box.borderWidth ?? 1,
    borderColor: 8,
    paddingLength: box.padding ?? 2,
    containerID: box.id,
    containerName: box.name,
    isEventCapture: box.capture ? 1 : 0,
    zOrderIndex: box.id,
    itemContainer: new ListItemContainerProperty({
      itemCount: items.length,
      itemName: items,
      itemWidth: Math.max(20, box.width - 8),
      isItemSelectBorderEn: 1,
    }),
  });
}

function textMap(boxes: LayoutBox[]): Map<number, string> {
  return new Map(boxes.filter((box) => box.kind === "text" && box.content !== undefined).map((box) => [box.id, box.content ?? ""]));
}
