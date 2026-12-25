/**
 * Raw Even Hub event numbers. `toInput` in input.ts turns these into actions.
 * A single tap arrives with `eventType` omitted, because it is protobuf zero. Only default that zero
 * when the event object itself is present.
 */
export const CLICK_EVENT = 0;
export const SCROLL_TOP_EVENT = 1;
export const SCROLL_BOTTOM_EVENT = 2;
export const DOUBLE_CLICK_EVENT = 3;
/** Sent when the app comes back, and also when the glasses' own menu opens. */
export const FOREGROUND_ENTER_EVENT = 4;
export const LONG_PRESS_EVENT = 9;
export const LONG_PRESS_RELEASE_EVENT = 10;

export interface HubEventLike {
  listEvent?: { eventType?: number; currentSelectItemIndex?: number };
  textEvent?: { eventType?: number };
  sysEvent?: { eventType?: number };
}
