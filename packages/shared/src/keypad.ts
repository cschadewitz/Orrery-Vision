import type { Action, Input } from "./input.js";

export type KeyBindings = Readonly<Record<string, Action>>;

/**
 * Letters, because arrows, Tab and Esc are reported not to reach a plugin on iPhone. A pad only types
 * these letters, so changing what one means never needs new firmware.
 */
export const KEYS: KeyBindings = {
  u: { do: "move", dir: "up" },
  d: { do: "move", dir: "down" },
  s: { do: "select" },
  b: { do: "back" },
  t: { do: "talk", phase: "start" },
  n: { do: "shortcut", id: "next-waiting" },
  o: { do: "shortcut", id: "orrery" },
  m: { do: "shortcut", id: "moot" },
  c: { do: "shortcut", id: "screens" },
  r: { do: "shortcut", id: "refresh" },
};

/** Longer than any auto-repeat delay, so a gap this long means the release was lost. */
export const KEY_LOST_MS = 1500;

export interface Keypad {
  down(key: string, repeat: boolean, at: number): Input | null;
  up(key: string, at: number): Input | null;
  /** The page lost the keyboard. Ends a held talk key, whose release will never arrive. */
  reset(at: number): Input | null;
}

/** One press is one action. A held or stuck key does nothing more until it is released. */
export function createKeypad(bindings: KeyBindings = KEYS): Keypad {
  const held = new Map<string, number>();
  const actionFor = (key: string): Action | undefined => (Object.hasOwn(bindings, key) ? bindings[key] : undefined);
  const stopTalk = (at: number): Input => ({ action: { do: "talk", phase: "stop" }, source: "keypad", at });
  const startsTalk = (key: string): boolean => {
    const action = actionFor(key);
    return action?.do === "talk" && action.phase === "start";
  };

  return {
    down(rawKey, repeat, at) {
      const key = rawKey.toLowerCase();
      const action = actionFor(key);
      if (!action) return null;
      const last = held.get(key);
      held.set(key, at);
      if (repeat || (last !== undefined && at - last < KEY_LOST_MS)) return null;
      return { action, source: "keypad", at };
    },
    up(rawKey, at) {
      const key = rawKey.toLowerCase();
      if (!held.delete(key)) return null;
      return startsTalk(key) ? stopTalk(at) : null;
    },
    reset(at) {
      const talking = [...held.keys()].some(startsTalk);
      held.clear();
      return talking ? stopTalk(at) : null;
    },
  };
}
