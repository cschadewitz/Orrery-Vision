import {
  CLICK_EVENT,
  DOUBLE_CLICK_EVENT,
  FOREGROUND_ENTER_EVENT,
  LONG_PRESS_EVENT,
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

export const LONG_PRESS_RELEASE_EVENT = 10;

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

export function toInput(event: InputEventLike, at: number): Input | null {
  if (event.menuItemClickEvent) {
    const item = MENU.find((entry) => entry.id === event.menuItemClickEvent?.itemID);
    return item ? { action: { do: "shortcut", id: item.shortcut }, source: "menu", at } : null;
  }
  if (event.listEvent) {
    const type = event.listEvent.eventType ?? CLICK_EVENT;
    if (type === CLICK_EVENT) return touch({ do: "select", row: event.listEvent.currentSelectItemIndex ?? 0 }, at);
    if (type === DOUBLE_CLICK_EVENT) return touch({ do: "back" }, at);
    return null;
  }
  if (event.textEvent) {
    // A text event with no type is not a tap. Only a system event may omit it.
    const type = event.textEvent.eventType;
    return type === undefined || type === CLICK_EVENT ? null : fromType(type, "touch", at);
  }
  if (!event.sysEvent) return null;
  return fromType(event.sysEvent.eventType ?? CLICK_EVENT, sourceOf(event.sysEvent.eventSource), at);
}

/** Two taps count as one device unless the host named two different ones. */
export function sameDevice(a: Source, b: Source): boolean {
  return a === b || a === "touch" || b === "touch";
}

function touch(action: Action, at: number): Input {
  return { action, source: "touch", at };
}

function fromType(type: number, source: Source, at: number): Input | null {
  switch (type) {
    case CLICK_EVENT:
      return { action: { do: "select" }, source, at };
    case DOUBLE_CLICK_EVENT:
      return { action: { do: "back" }, source, at };
    case SCROLL_TOP_EVENT:
      return { action: { do: "move", dir: "up" }, source, at };
    case SCROLL_BOTTOM_EVENT:
      return { action: { do: "move", dir: "down" }, source, at };
    case LONG_PRESS_EVENT:
      return { action: { do: "talk", phase: "start" }, source, at };
    case LONG_PRESS_RELEASE_EVENT:
      return { action: { do: "talk", phase: "stop" }, source, at };
    case FOREGROUND_ENTER_EVENT:
      return { action: { do: "pause" }, source, at };
    default:
      return null;
  }
}

function sourceOf(value: number | undefined): Source {
  if (value === 1) return "temple-right";
  if (value === 2) return "ring";
  if (value === 3) return "temple-left";
  return "touch";
}
