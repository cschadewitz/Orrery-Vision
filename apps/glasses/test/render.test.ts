import { describe, expect, it } from "vitest";
import { hint, page, text, type GrayImage } from "@orrery-vision/shared";
import { pageLayout } from "../src/layout.js";
import { createPainter } from "../src/render.js";

const image = (key: string): GrayImage => ({ width: 20, height: 20, data: new Uint8Array(400), key });
const map = (words: string, top: string, bottom: string) =>
  pageLayout(
    page(
      { name: "top", kind: "image", x: 0, y: 0, w: 20, h: 20, image: image(top) },
      { name: "bottom", kind: "image", x: 0, y: 20, w: 20, h: 20, image: image(bottom) },
      { ...text("title", 0, words, { x: 300, w: 200, h: 29 }), capture: true },
    ),
  );

function setup() {
  const calls: { name: string; data: any }[] = [];
  const log = (name: string, answer: unknown) => async (data: unknown) => {
    calls.push({ name, data });
    return answer as never;
  };
  const painter = createPainter(
    {
      createStartUpPageContainer: log("start", 0),
      rebuildPageContainer: log("rebuild", true),
      textContainerUpgrade: log("text", true),
      updateImageRawData: log("image", "success"),
    },
    { menu: [{ id: 1, label: "Next waiting" }], encode: async () => new Uint8Array([1, 2]) },
  );
  const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
  const names = () => calls.splice(0).map((call) => (call.name === "image" || call.name === "text" ? `${call.name}:${call.data.containerName}` : call.name));
  return { painter, calls, names, settled };
}

describe("painter", () => {
  it("updates words and brightness in place, and rebuilds only when boxes change", async () => {
    const { painter, calls, names } = setup();
    const draw = (words: string, level: 2 | 4, more = false) =>
      painter.paint(pageLayout(page({ ...text("title", 0, words, { level, h: 29 }), capture: true }, ...(more ? [hint("Tap")] : []))));
    await draw("One", 4);
    expect(calls[0]?.data.menuObject.menuItems[0].itemName).toBe("Next waiting");
    await draw("One", 4);
    expect(names()).toEqual(["start"]);
    await draw("Two", 4);
    await draw("Two", 2);
    expect(calls.map((call) => call.data.textColor)).toEqual([4, 2]);
    expect(names()).toEqual(["text:title", "text:title"]);
    await draw("Two", 2, true);
    // A rebuild without the menu would take it away.
    expect(calls[0]?.data.menuObject.menuItems).toHaveLength(1);
    expect(names()).toEqual(["rebuild"]);
  });

  it("sends only the pictures that changed, and all of them after a rebuild", async () => {
    const { painter, names, settled } = setup();
    await painter.paint(map("One", "a", "b"));
    await settled();
    expect(names()).toEqual(["start", "image:top", "image:bottom"]);
    await painter.paint(map("Two", "a", "c"));
    await settled();
    expect(names()).toEqual(["text:title", "image:bottom"]);
    await painter.paint(pageLayout(page({ ...text("title", 0, "Else"), capture: true })));
    await painter.paint(map("Two", "a", "c"));
    await settled();
    expect(names()).toEqual(["rebuild", "rebuild", "image:top", "image:bottom"]);
  });
});
