/**
 * Even Hub delivers a single tap with `eventType` omitted (protobuf zero).
 * Only default that zero when the event object itself is present.
 */
export const CLICK_EVENT = 0;
export const SCROLL_TOP_EVENT = 1;
export const SCROLL_BOTTOM_EVENT = 2;
export const DOUBLE_CLICK_EVENT = 3;
export const FOREGROUND_ENTER_EVENT = 4;
export const LONG_PRESS_EVENT = 9;

export interface HubEventLike {
  listEvent?: { eventType?: number; currentSelectItemIndex?: number };
  textEvent?: { eventType?: number };
  sysEvent?: { eventType?: number };
}

export type Gesture =
  /** `at` is when the tap arrived, which can be well before it is handled. */
  | { type: "tap"; at?: number }
  | { type: "doubleTap" }
  | { type: "longPress" }
  | { type: "foreground" }
  | { type: "listSelect"; index: number }
  | { type: "scroll"; direction: "up" | "down" };

export function interpretHubEvent(event: HubEventLike): Gesture | null {
  if (event.listEvent) {
    const type = event.listEvent.eventType ?? CLICK_EVENT;
    if (type === CLICK_EVENT) {
      return { type: "listSelect", index: event.listEvent.currentSelectItemIndex ?? 0 };
    }
    if (type === DOUBLE_CLICK_EVENT) return { type: "doubleTap" };
    return null;
  }

  if (event.textEvent) {
    const type = event.textEvent.eventType;
    if (type === FOREGROUND_ENTER_EVENT) return { type: "foreground" };
    if (type === SCROLL_TOP_EVENT) return { type: "scroll", direction: "up" };
    if (type === SCROLL_BOTTOM_EVENT) return { type: "scroll", direction: "down" };
    if (type === DOUBLE_CLICK_EVENT) return { type: "doubleTap" };
    return null;
  }

  if (!event.sysEvent) return null;
  const type = event.sysEvent.eventType ?? CLICK_EVENT;
  if (type === CLICK_EVENT) return { type: "tap" };
  if (type === DOUBLE_CLICK_EVENT) return { type: "doubleTap" };
  if (type === LONG_PRESS_EVENT) return { type: "longPress" };
  if (type === FOREGROUND_ENTER_EVENT) return { type: "foreground" };
  return null;
}
