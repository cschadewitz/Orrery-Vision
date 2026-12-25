import { describe, expect, it } from "vitest";
import type { Input, InputEventLike } from "@orrery-vision/shared";
import { attachInputs } from "../src/inputs.js";

function setup() {
  const seen: Input[] = [];
  const page = new EventTarget();
  let hubEvent: ((event: InputEventLike) => void) | undefined;
  const hub = {
    onEvenHubEvent(callback: (event: InputEventLike) => void) {
      hubEvent = callback;
      return () => {
        hubEvent = undefined;
      };
    },
  };
  const detach = attachInputs({ hub, page: page as unknown as Window, now: () => 7 }, (input) => seen.push(input));
  const key = (type: string, fields: object) => page.dispatchEvent(Object.assign(new Event(type), fields));
  return { seen, detach, key, page, touch: (event: InputEventLike) => hubEvent?.(event) };
}

describe("attachInputs", () => {
  it("reports touch and keypad presses as the same actions", () => {
    const { seen, touch, key } = setup();
    touch({ sysEvent: { eventSource: 2 } });
    key("keydown", { key: "s", repeat: false });
    expect(seen).toEqual([
      { action: { do: "select" }, source: "ring", at: 7 },
      { action: { do: "select" }, source: "keypad", at: 7 },
    ]);
  });

  it("leaves browser shortcuts alone and ends talk when the page loses the keyboard", () => {
    const { seen, key, page } = setup();
    key("keydown", { key: "r", ctrlKey: true });
    expect(seen).toEqual([]);
    key("keydown", { key: "t" });
    page.dispatchEvent(new Event("blur"));
    expect(seen.map((input) => input.action)).toEqual([
      { do: "talk", phase: "start" },
      { do: "talk", phase: "stop" },
    ]);
  });

  it("stops listening", () => {
    const { seen, detach, touch, key } = setup();
    detach();
    touch({ sysEvent: {} });
    key("keydown", { key: "s" });
    expect(seen).toEqual([]);
  });
});
