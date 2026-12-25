import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  ListContainerProperty,
  ListItemContainerProperty,
  MenuContainerProperty,
  MenuItemProperty,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from "@evenrealities/even_hub_sdk";
import type { GrayImage } from "@orrery-vision/shared";
import type { LayoutBox } from "./layout.js";

export interface Painter {
  /** Resolves when the text is up. Pictures follow on their own, so they never hold up a tap. */
  paint(boxes: LayoutBox[]): Promise<void>;
}

export interface PainterOptions {
  /** Our rows in the glasses' own menu. A rebuild without them clears the menu. */
  menu?: readonly { id: number; label: string }[];
  /** Turn gray pixels into a file the glasses app can read. */
  encode?: (image: GrayImage) => Promise<Uint8Array>;
}

type Bridge = Pick<EvenAppBridge, "createStartUpPageContainer" | "rebuildPageContainer" | "textContainerUpgrade" | "updateImageRawData">;

const DEFAULT_LEVEL = 4;

/**
 * Draws with createStartUpPageContainer once, then rebuilds only when boxes move, appear or go, or
 * a list changes. New text and brightness go through textContainerUpgrade, which does not flicker.
 */
export function createPainter(bridge: Bridge, options: PainterOptions = {}): Painter {
  let started = false;
  let structure = "";
  let shown = new Map<number, string>();
  /** Pictures wanted on the current page, and the ones already sent. */
  let wanted: LayoutBox[] = [];
  let sent = new Map<number, string>();
  let sending = false;

  async function sendPictures(): Promise<void> {
    if (sending || !options.encode) return;
    sending = true;
    try {
      for (;;) {
        const next = wanted.find((box) => box.image && sent.get(box.id) !== box.image.key);
        if (!next?.image) return;
        const mine = sent;
        mine.set(next.id, next.image.key);
        const imageData = Array.from(await options.encode(next.image));
        // The page was rebuilt while this was being made, so it goes round again.
        if (mine !== sent) continue;
        const result = await bridge.updateImageRawData(
          new ImageRawDataUpdate({ containerID: next.id, containerName: next.name, imageData }),
        );
        if (String(result) !== "success" && Number(result) !== 0) console.error("updateImageRawData failed", next.name, result);
      }
    } catch (error) {
      console.error("Picture failed", error);
    } finally {
      sending = false;
    }
  }

  return {
    async paint(boxes) {
      const next = structureOf(boxes);
      if (!started || next !== structure) {
        const props = pageProps(boxes, options.menu);
        if (!started) {
          const result = await bridge.createStartUpPageContainer(new CreateStartUpPageContainer(props));
          if (result !== 0) {
            console.error("createStartUpPageContainer failed", result);
            return;
          }
          started = true;
        } else if (!(await bridge.rebuildPageContainer(new RebuildPageContainer(props)))) {
          console.error("rebuildPageContainer failed");
        }
        structure = next;
        shown = new Map(boxes.filter((box) => box.kind === "text").map((box) => [box.id, textKey(box)]));
        sent = new Map();
      } else {
        for (const box of boxes) {
          if (box.kind !== "text" || box.content === undefined || shown.get(box.id) === textKey(box)) continue;
          const ok = await bridge.textContainerUpgrade(
            new TextContainerUpgrade({
              containerID: box.id,
              containerName: box.name,
              content: box.content,
              textColor: box.level ?? DEFAULT_LEVEL,
            }),
          );
          if (!ok) console.error("textContainerUpgrade failed", box.name);
          shown.set(box.id, textKey(box));
        }
      }
      wanted = boxes.filter((box) => box.kind === "image");
      void sendPictures();
    },
  };
}

/** Everything a rebuild is needed for. Text, brightness and pictures are left out. */
export function structureOf(boxes: LayoutBox[]): string {
  return JSON.stringify(
    boxes.map((box) => [box.kind, box.id, box.name, box.x, box.y, box.width, box.height, box.capture, box.borderWidth, box.radius, box.padding, box.items]),
  );
}

function textKey(box: LayoutBox): string {
  return `${box.level ?? DEFAULT_LEVEL}:${box.content ?? ""}`;
}

function pageProps(boxes: LayoutBox[], menu: PainterOptions["menu"]) {
  const textObject = boxes.filter((box) => box.kind === "text").map(textProps);
  const listObject = boxes.filter((box) => box.kind === "list").map(listProps);
  const imageObject = boxes.filter((box) => box.kind === "image").map(imageProps);
  return {
    containerTotalNum: boxes.length,
    ...(textObject.length ? { textObject } : {}),
    ...(listObject.length ? { listObject } : {}),
    ...(imageObject.length ? { imageObject } : {}),
    ...(menu?.length
      ? { menuObject: new MenuContainerProperty({ menuItems: menu.map((item) => new MenuItemProperty({ itemID: item.id, itemName: item.label })) }) }
      : {}),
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
    borderRadius: box.radius ?? 0,
    paddingLength: box.padding ?? 2,
    containerID: box.id,
    containerName: box.name,
    content: box.content ?? "",
    textColor: box.level ?? DEFAULT_LEVEL,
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

function imageProps(box: LayoutBox) {
  return new ImageContainerProperty({
    xPosition: box.x,
    yPosition: box.y,
    width: box.width,
    height: box.height,
    containerID: box.id,
    containerName: box.name,
    zOrderIndex: box.id,
  });
}
