import {
  CLICK_EVENT,
  DOUBLE_CLICK_EVENT,
  FOREGROUND_ENTER_EVENT,
  LONG_PRESS_EVENT,
  LONG_PRESS_RELEASE_EVENT,
  SCROLL_BOTTOM_EVENT,
  SCROLL_TOP_EVENT,
  type HubEventLike,
} from "./events.js";

/** Which device sent the action. `touch` means the host did not name it. */
export type Source = "ring" | "temple-left" | "temple-right" | "touch" | "menu" | "keypad" | "voice";

export type Shortcut = "next-waiting" | "orrery" | "moot" | "screens" | "refresh";

/** The only things a screen ever sees. Devices are translated into these before they reach one. */
export type Action =
  | { do: "move"; dir: "up" | "down" }
  /** `row` is the row a firmware list reported. */
  | { do: "select"; row?: number }
  | { do: "back" }
  | { do: "talk"; phase: "start" | "stop" | "toggle" }
  | { do: "shortcut"; id: Shortcut }
  /** The system menu opened, or the app came back. Anything armed must be disarmed. */
  | { do: "pause" }
  /** A timer the screen asked for ran out. */
  | { do: "timer"; token: string };

export interface Input {
  action: Action;
  source: Source;
  at: number;
}

/** Everything the ring and the temples can send. They all send the same set. */
export type Gesture = "tap" | "doubleTap" | "swipeUp" | "swipeDown" | "hold" | "holdEnd";
export type TouchBindings = Readonly<Record<Gesture, Action | null>>;

/** What each gesture means. This is the one place to change it. */
export const TOUCH: TouchBindings = {
  tap: { do: "select" },
  doubleTap: { do: "back" },
  swipeUp: { do: "move", dir: "up" },
  swipeDown: { do: "move", dir: "down" },
  hold: { do: "talk", phase: "start" },
  holdEnd: { do: "talk", phase: "stop" },
};

/** Our rows in the glasses' own tap-then-hold menu. They navigate. None of them answers or sends. */
export const MENU: readonly { id: number; label: string; shortcut: Shortcut }[] = [
  { id: 1, label: "Next waiting", shortcut: "next-waiting" },
  { id: 2, label: "Orrery", shortcut: "orrery" },
  { id: 3, label: "Moot", shortcut: "moot" },
  { id: 4, label: "Change screens", shortcut: "screens" },
  { id: 5, label: "Refresh", shortcut: "refresh" },
];

export interface InputEventLike extends HubEventLike {
  sysEvent?: { eventType?: number; eventSource?: number };
  menuItemClickEvent?: { itemID?: number };
}

/** Translate one Hub event. Returns null for events that are not input, such as audio. */
export function toInput(event: InputEventLike, at: number, bindings: TouchBindings = TOUCH): Input | null {
  if (event.menuItemClickEvent) {
    const item = MENU.find((entry) => entry.id === event.menuItemClickEvent?.itemID);
    return item ? { action: { do: "shortcut", id: item.shortcut }, source: "menu", at } : null;
  }
  if (event.listEvent) {
    const type = event.listEvent.eventType ?? CLICK_EVENT;
    if (type !== CLICK_EVENT && type !== DOUBLE_CLICK_EVENT) return null;
    const input = fromType(type, "touch", at, bindings);
    if (input?.action.do !== "select") return input;
    return { ...input, action: { do: "select", row: event.listEvent.currentSelectItemIndex ?? 0 } };
  }
  if (event.textEvent) {
    // A text event with no type is not a tap. Only a list or system event may omit it.
    const type = event.textEvent.eventType;
    return type === undefined || type === CLICK_EVENT ? null : fromType(type, "touch", at, bindings);
  }
  if (!event.sysEvent) return null;
  return fromType(event.sysEvent.eventType ?? CLICK_EVENT, sourceOf(event.sysEvent.eventSource), at, bindings);
}

/** True for the ring and the temples, named or not. */
export function isTouch(source: Source): boolean {
  return source === "touch" || source === "ring" || source === "temple-left" || source === "temple-right";
}

/** Two taps count as one device unless the host named two different ones. */
export function sameDevice(a: Source, b: Source): boolean {
  if (a === b) return true;
  return isTouch(a) && isTouch(b) && (a === "touch" || b === "touch");
}

const GESTURES: Readonly<Record<number, Gesture>> = {
  [CLICK_EVENT]: "tap",
  [DOUBLE_CLICK_EVENT]: "doubleTap",
  [SCROLL_TOP_EVENT]: "swipeUp",
  [SCROLL_BOTTOM_EVENT]: "swipeDown",
  [LONG_PRESS_EVENT]: "hold",
  [LONG_PRESS_RELEASE_EVENT]: "holdEnd",
};

function fromType(type: number, source: Source, at: number, bindings: TouchBindings): Input | null {
  if (type === FOREGROUND_ENTER_EVENT) return { action: { do: "pause" }, source, at };
  const gesture = GESTURES[type];
  const action = gesture && bindings[gesture];
  return action ? { action, source, at } : null;
}

function sourceOf(value: number | undefined): Source {
  if (value === 1) return "temple-right";
  if (value === 2) return "ring";
  if (value === 3) return "temple-left";
  return "touch";
}
