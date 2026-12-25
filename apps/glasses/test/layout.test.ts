import { describe, expect, it } from "vitest";
import { initialModel, pageFor, reduce, type InboxSnapshot, type Model } from "@orrery-vision/shared";
import { OPTION_ROW } from "@orrery-vision/shared";
import { CANVAS_HEIGHT, CANVAS_WIDTH, layoutFor, PANEL_WIDTH, rightPanelLayout } from "../src/layout.js";

const inbox: InboxSnapshot = {
  asOf: "2026-12-11T04:00:00.000Z",
  waiting: 1,
  items: [
    {
      kind: "orrery",
      id: "req",
      runId: "run",
      runName: "Fix parser",
      inputKind: "permission",
      question: "Allow npm test? 👍",
      options: [
        { id: "allow", label: "Allow once" },
        { id: "allow_always", label: "Allow always" },
      ],
      freeText: false,
      answerable: true,
      waitingMs: 1000,
    },
  ],
  orrery: { ok: true },
  github: { ok: true },
};

/** Finish drawing, then tap a list row. */
function openRow(model: Model, row: number): Model {
  const drawn = reduce(model, { type: "shown", screen: model.screen, at: 0 }).model;
  return reduce(drawn, { type: "input", input: { action: { do: "select", row }, source: "touch", at: 1 } }).model;
}

describe("glasses layout", () => {
  it("stays on the 576 by 288 canvas with one input capture", () => {
    let model = initialModel(Date.parse(inbox.asOf));
    model = reduce(model, { type: "paired" }).model;
    model = reduce(model, { type: "inbox", snapshot: inbox }).model;
    const pages = [pageFor(model)];
    model = openRow(model, 0);
    model = openRow(model, 0);
    pages.push(pageFor(model));

    for (const page of pages) {
      const boxes = layoutFor(page);
      expect(boxes.filter((box) => box.capture)).toHaveLength(1);
      expect(boxes.length).toBeLessThanOrEqual(8);
      for (const box of boxes) {
        expect(box.name.length).toBeLessThanOrEqual(16);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(CANVAS_WIDTH);
        expect(box.y + box.height).toBeLessThanOrEqual(CANVAS_HEIGHT);
        for (const item of box.items ?? []) expect(Array.from(item).length).toBeLessThanOrEqual(64);
      }
    }

    const gate = pages[1]!;
    expect(gate.choices?.map((choice) => choice.label)).toEqual(["[Allow once]"]);
    expect(gate.listItems).toBeNull();
    expect(gate.text).not.toContain("👍");
    expect(gate.text.toLowerCase()).not.toContain("always");

    const boxes = layoutFor(gate);
    expect(boxes.filter((box) => box.capture)).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ name: "body", capture: true, y: 0, height: CANVAS_HEIGHT - OPTION_ROW });
    expect(boxes[1]).toMatchObject({
      name: "opt0",
      capture: false,
      y: CANVAS_HEIGHT - OPTION_ROW,
      height: OPTION_ROW,
      borderWidth: 2,
      content: "[Allow once]",
    });
    const header = layoutFor(pages[0]!).find((box) => box.name === "header");
    expect(header && header.height).toBeLessThan(120);
  });

  it("keeps a read-only detail in a right-hand column beside the list", () => {
    let model = initialModel(Date.parse(inbox.asOf));
    model = reduce(model, { type: "paired" }).model;
    model = reduce(model, { type: "inbox", snapshot: inbox }).model;
    model = openRow(model, 0);
    const list = pageFor(model);
    const boxes = rightPanelLayout(list, "Repo #7\nShow gates");
    expect(boxes.filter((box) => box.capture)).toHaveLength(1);
    const panel = boxes.find((box) => box.name === "panel");
    const items = boxes.find((box) => box.name === "items");
    expect(panel).toMatchObject({
      x: CANVAS_WIDTH - PANEL_WIDTH,
      y: 0,
      width: PANEL_WIDTH,
      height: CANVAS_HEIGHT,
      capture: true,
    });
    expect(items).toMatchObject({ x: 0, capture: false });
    expect((items?.x ?? 0) + (items?.width ?? 0)).toBe(panel?.x);
    for (const box of boxes) {
      expect(box.x + box.width).toBeLessThanOrEqual(CANVAS_WIDTH);
      expect(box.y + box.height).toBeLessThanOrEqual(CANVAS_HEIGHT);
    }
  });
});
