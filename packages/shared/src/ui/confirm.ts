import { sameDevice, type Input, type Source } from "../input.js";
import type { World } from "./screen.js";

/** Starting values from the ring and touch design. Tune them after the ring test. */
export const TIMING = {
  /** A swipe sometimes arrives as a tap. Ignore taps for this long after one. */
  afterMoveMs: 1500,
  /** The confirm text must have been readable for this long. */
  readMs: 400,
  /** An armed choice does not wait around. */
  disarmMs: 8000,
  /**
   * The system menu opens on tap, then hold for a second. That first tap reaches the app, so a
   * confirmed answer is held this long and dropped if the menu opens or the person goes back.
   */
  holdMs: 1300,
  /** After something is sent, a stray extra tap must not open the next card. */
  quietMs: 600,
} as const;

/** State for "choose, arm, confirm". Use it for anything that sends. */
export interface Confirm {
  focus: number;
  armed?: { id: string; at: number; source: Source };
  /** Confirmed, and waiting out `holdMs`. Can still be undone. */
  held?: string;
  /** Handed to the bridge. Cannot be undone. */
  sending?: string;
  movedAt?: number;
  note?: string;
}

export const newConfirm = (): Confirm => ({ focus: 0 });

export const SEND_TIMER = "confirm-send";

export function confirmMove(state: Confirm, dir: "up" | "down", count: number, at: number): Confirm {
  if (state.sending || state.held || count === 0) return state;
  const step = dir === "down" ? 1 : -1;
  return { focus: (state.focus + step + count) % count, movedAt: at };
}

/** `hold` is true when the caller must start the `SEND_TIMER` for `TIMING.holdMs`. */
export function confirmSelect(state: Confirm, id: string, input: Input, world: World): { state: Confirm; hold: boolean } {
  const keep = (note?: string) => ({ state: { ...state, note }, hold: false });
  if (state.sending || state.held) return { state, hold: false };
  // Voice, menu entries and shortcuts may move the highlight. They never count as a tap.
  if (input.source === "voice" || input.source === "menu") return keep();
  if (!world.online) return keep("Not connected. Nothing was sent.");
  if (world.shownAt === undefined) return { state, hold: false };
  if (state.movedAt !== undefined && input.at - state.movedAt < TIMING.afterMoveMs) {
    return keep("That was quick. Tap again.");
  }
  const armed = state.armed;
  const fresh = armed && armed.id === id && input.at - armed.at < TIMING.disarmMs;
  if (!fresh) return { state: { focus: state.focus, armed: { id, at: input.at, source: input.source } }, hold: false };
  if (world.shownAt < armed.at || input.at - world.shownAt < TIMING.readMs) return { state, hold: false };
  if (!sameDevice(armed.source, input.source)) return keep("Confirm with the same device.");
  return { state: { focus: state.focus, held: id }, hold: true };
}

/** Call on `back`, `pause`, `talk` or a data change that touches the choice. */
export function disarm(state: Confirm, note?: string): Confirm {
  if (state.sending) return state;
  return { focus: state.focus, movedAt: state.movedAt, note: state.held ? (note ?? "Not sent.") : note };
}

export const isArmed = (state: Confirm): boolean => Boolean(state.armed || state.held);

/** Call from `update`. */
export function expire(state: Confirm, now: number): Confirm {
  return state.armed && now - state.armed.at >= TIMING.disarmMs ? { focus: state.focus, note: "Timed out. Pick again." } : state;
}

/** Call on the `SEND_TIMER` action. Returns the id to send, or nothing if it was undone. */
export function release(state: Confirm): { state: Confirm; send?: string } {
  if (!state.held) return { state };
  return { state: { focus: state.focus, sending: state.held }, send: state.held };
}
