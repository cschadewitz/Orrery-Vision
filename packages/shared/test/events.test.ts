import { describe, expect, it } from "vitest";
import { interpretHubEvent } from "../src/events.js";

describe("interpretHubEvent", () => {
  it("treats a system event with no eventType as a single tap", () => {
    expect(interpretHubEvent({ sysEvent: {} })).toEqual({ type: "tap" });
  });

  it("does not invent a tap when no system event arrived", () => {
    expect(interpretHubEvent({})).toBeNull();
    expect(interpretHubEvent({ textEvent: {} })).toBeNull();
  });

  it("reads a list click and defaults a missing index to the first row", () => {
    expect(interpretHubEvent({ listEvent: {} })).toEqual({ type: "listSelect", index: 0 });
    expect(interpretHubEvent({ listEvent: { eventType: 0, currentSelectItemIndex: 2 } })).toEqual({
      type: "listSelect",
      index: 2,
    });
  });

  it("reads swipe as text scroll and keeps double tap and foreground", () => {
    expect(interpretHubEvent({ textEvent: { eventType: 1 } })).toEqual({ type: "scroll", direction: "up" });
    expect(interpretHubEvent({ textEvent: { eventType: 2 } })).toEqual({ type: "scroll", direction: "down" });
    expect(interpretHubEvent({ textEvent: { eventType: 3 } })).toEqual({ type: "doubleTap" });
    expect(interpretHubEvent({ sysEvent: { eventType: 3 } })).toEqual({ type: "doubleTap" });
    expect(interpretHubEvent({ sysEvent: { eventType: 4 } })).toEqual({ type: "foreground" });
    expect(interpretHubEvent({ sysEvent: { eventType: 9 } })).toEqual({ type: "longPress" });
  });
});
