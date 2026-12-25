import { describe, expect, it } from "vitest";
import { MENU, sameDevice, toInput, TOUCH, type InputEventLike } from "../src/input.js";
import { createKeypad, KEY_LOST_MS } from "../src/keypad.js";
import { voiceInput } from "../src/voice.js";

const read = (event: InputEventLike) => toInput(event, 5);

describe("toInput", () => {
  it("treats a system event with no type as a tap and keeps the device", () => {
    expect(read({ sysEvent: {} })).toEqual({ action: { do: "select" }, source: "touch", at: 5 });
    expect(read({ sysEvent: { eventSource: 1 } })?.source).toBe("temple-right");
    expect(read({ sysEvent: { eventSource: 2 } })?.source).toBe("ring");
    expect(read({ sysEvent: { eventSource: 3 } })?.source).toBe("temple-left");
  });

  it("does not invent a tap from anything else", () => {
    expect(read({})).toBeNull();
    expect(read({ textEvent: {} })).toBeNull();
    expect(read({ textEvent: { eventType: 0 } })).toBeNull();
    for (const eventType of [5, 6, 7, 8, 99]) expect(read({ sysEvent: { eventType } })).toBeNull();
  });

  it("reads a list tap with its row, and the first row when the index is missing", () => {
    expect(read({ listEvent: {} })?.action).toEqual({ do: "select", row: 0 });
    expect(read({ listEvent: { eventType: 0, currentSelectItemIndex: 2 } })?.action).toEqual({ do: "select", row: 2 });
    expect(read({ listEvent: { eventType: 3 } })?.action).toEqual({ do: "back" });
    expect(read({ listEvent: { eventType: 1 } })).toBeNull();
  });

  it("reads swipes, double tap, hold, release and return", () => {
    expect(read({ textEvent: { eventType: 1 } })?.action).toEqual({ do: "move", dir: "up" });
    expect(read({ textEvent: { eventType: 2 } })?.action).toEqual({ do: "move", dir: "down" });
    expect(read({ textEvent: { eventType: 3 } })?.action).toEqual({ do: "back" });
    expect(read({ sysEvent: { eventType: 3 } })?.action).toEqual({ do: "back" });
    expect(read({ sysEvent: { eventType: 9 } })?.action).toEqual({ do: "talk", phase: "start" });
    expect(read({ sysEvent: { eventType: 10 } })?.action).toEqual({ do: "talk", phase: "stop" });
    expect(read({ sysEvent: { eventType: 4 } })?.action).toEqual({ do: "pause" });
  });

  it("follows a changed gesture map", () => {
    const bindings = { ...TOUCH, hold: { do: "shortcut", id: "refresh" }, holdEnd: null } as const;
    expect(toInput({ sysEvent: { eventType: 9 } }, 5, bindings)?.action).toEqual({ do: "shortcut", id: "refresh" });
    expect(toInput({ sysEvent: { eventType: 10 } }, 5, bindings)).toBeNull();
  });

  it("maps menu rows within the limits of the glasses", () => {
    expect(read({ menuItemClickEvent: { itemID: 1 } })).toEqual({
      action: { do: "shortcut", id: "next-waiting" },
      source: "menu",
      at: 5,
    });
    expect(read({ menuItemClickEvent: { itemID: 77 } })).toBeNull();
    expect(MENU.length).toBeLessThanOrEqual(10);
    expect(new Set(MENU.map((item) => item.id)).size).toBe(MENU.length);
    for (const item of MENU) {
      expect(item.id).toBeGreaterThan(0);
      expect(new TextEncoder().encode(item.label).length).toBeLessThanOrEqual(32);
    }
  });

  it("matches an unnamed touch with a named one, but never touch with a keypad", () => {
    expect(sameDevice("touch", "ring")).toBe(true);
    expect(sameDevice("ring", "temple-left")).toBe(false);
    expect(sameDevice("touch", "keypad")).toBe(false);
    expect(sameDevice("keypad", "keypad")).toBe(true);
  });
});

describe("keypad", () => {
  it("gives one action per press, however long the key is held", () => {
    const pad = createKeypad();
    expect(pad.down("s", false, 0)).toEqual({ action: { do: "select" }, source: "keypad", at: 0 });
    expect(pad.down("s", true, 500)).toBeNull();
    // Some keyboards repeat without saying so.
    for (let at = 530; at < 10_000; at += 30) expect(pad.down("s", false, at)).toBeNull();
    expect(pad.up("s", 10_000)).toBeNull();
    expect(pad.down("S", false, 10_100)?.action).toEqual({ do: "select" });
  });

  it("recovers when a release never arrives", () => {
    const pad = createKeypad();
    pad.down("d", false, 0);
    expect(pad.down("d", false, KEY_LOST_MS)?.action).toEqual({ do: "move", dir: "down" });
  });

  it("talks while held, and stops when the page loses the keyboard", () => {
    const pad = createKeypad();
    expect(pad.down("t", false, 0)?.action).toEqual({ do: "talk", phase: "start" });
    expect(pad.up("t", 900)?.action).toEqual({ do: "talk", phase: "stop" });
    pad.down("t", false, 2000);
    expect(pad.reset(2500)?.action).toEqual({ do: "talk", phase: "stop" });
    expect(pad.reset(2600)).toBeNull();
  });

  it("ignores keys it has no use for", () => {
    const pad = createKeypad();
    for (const key of ["x", "Enter", "constructor", "__proto__"]) expect(pad.down(key, false, 0)).toBeNull();
  });
});

describe("voiceInput", () => {
  it("reads whole phrases only", () => {
    expect(voiceInput("Next waiting.", 1)).toEqual({
      action: { do: "shortcut", id: "next-waiting" },
      source: "voice",
      at: 1,
    });
    expect(voiceInput(" Go  back! ", 1)?.action).toEqual({ do: "back" });
    expect(voiceInput("go back to the parser and refresh it", 1)).toBeNull();
    expect(voiceInput("", 1)).toBeNull();
  });

  it("has no words that approve or send", () => {
    for (const word of ["yes", "confirm", "approve", "allow", "send", "always", "constructor"]) {
      expect(voiceInput(word, 1)).toBeNull();
    }
  });
});
