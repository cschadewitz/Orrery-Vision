import { isTouch, sameDevice, type Input, type Source } from "../input.js";

/** Starting values from the ring and touch design. Tune them after the ring test. */
export const TIMING = {
  /** A swipe sometimes arrives as a tap. Ignore taps for this long after one. */
  afterMoveMs: 1500,
  /** The confirm text must have been readable for this long. */
  readMs: 400,
  /** An armed choice does not wait around. */
  disarmMs: 8000,
  /**
   * The system menu opens on tap, then hold for a second. That first tap may reach the app, so a
   * confirmed answer is held this long and dropped if the menu opens or the person goes back.
   */
  holdMs: 1300,
  /** Timers can freeze while the phone is locked. A held answer this late is dropped, not sent. */
  holdLateMs: 5000,
  /** After something is sent, a stray extra tap must not open the next card. */
  quietMs: 600,
} as const;

/** State for "choose, arm, confirm". Use it for anything that sends. */
export interface Confirm {
  focus: number;
  armed?: { id: string; at: number; source: Source };
  /** Confirmed, and waiting out `holdMs`. Can still be undone. */
  held?: string;
  heldAt?: number;
  /** Handed to the bridge. Cannot be undone. */
  sending?: string;
  movedAt?: number;
  note?: string;
}

/** What the glasses are showing. `World` satisfies this. */
export interface Shown {
  online: boolean;
  /**
   * When the drawing that followed the last input, or that opened this screen, finished. Undefined
   * until then. A redraw for new data or a ticking clock must not move it, or taps would be refused.
   */
  shownAt?: number;
}

export const newConfirm = (): Confirm => ({ focus: 0 });

export const SEND_TIMER = "confirm-send";

export function confirmMove(state: Confirm, dir: "up" | "down", count: number, at: number): Confirm {
  if (state.sending || state.held || count === 0) return state;
  const step = dir === "down" ? 1 : -1;
  const focus = Math.min(state.focus, count - 1);
  return { focus: (focus + step + count) % count, movedAt: at };
}

/** A swipe that turned the page instead of moving the highlight. It disarms just the same. */
export function confirmTurn(state: Confirm, at: number): Confirm {
  if (state.sending || state.held) return state;
  return { focus: state.focus, movedAt: at };
}

/** `hold` is true when the caller must start the `SEND_TIMER` for `TIMING.holdMs`. */
export function confirmSelect(state: Confirm, id: string, input: Input, shown: Shown): { state: Confirm; hold: boolean } {
  const ignore = { state, hold: false };
  const keep = (note?: string) => ({ state: { ...state, note }, hold: false });
  if (state.sending || state.held) return ignore;
  // Voice, menu entries and shortcuts may move the highlight. They never count as a tap.
  if (input.source === "voice" || input.source === "menu") return ignore;
  if (!shown.online) return keep("Not connected. Nothing was sent.");
  // Made before the person could see this screen, for example while it was sliding in.
  if (shown.shownAt === undefined || input.at < shown.shownAt) return ignore;
  if (isTouch(input.source) && state.movedAt !== undefined && within(input.at - state.movedAt, TIMING.afterMoveMs)) {
    return keep("That was quick. Tap again.");
  }
  const armed = state.armed;
  if (!armed || armed.id !== id || !within(input.at - armed.at, TIMING.disarmMs)) {
    return { state: { focus: state.focus, armed: { id, at: input.at, source: input.source } }, hold: false };
  }
  if (shown.shownAt < armed.at || input.at - shown.shownAt < TIMING.readMs) return ignore;
  if (!sameDevice(armed.source, input.source)) return keep("Confirm with the same device.");
  return { state: { focus: state.focus, held: id, heldAt: input.at }, hold: true };
}

/** Call on `back`, `pause`, `talk` or a data change that touches the choice. */
export function disarm(state: Confirm, note?: string): Confirm {
  if (state.sending) return state;
  return { focus: state.focus, movedAt: state.movedAt, note: state.held ? (note ?? "Not sent.") : note };
}

export const isArmed = (state: Confirm): boolean => Boolean(state.armed || state.held);

/** Call from `update`. */
export function expire(state: Confirm, now: number): Confirm {
  if (!state.armed || within(now - state.armed.at, TIMING.disarmMs)) return state;
  return { focus: state.focus, note: "Timed out. Pick again." };
}

/**
 * Call on the `SEND_TIMER` action, with the time it ran. Returns the id to send, or nothing if the
 * answer was undone, if this is an older timer, or if the timer was frozen and ran far too late.
 */
export function release(state: Confirm, at?: number): { state: Confirm; send?: string } {
  if (!state.held) return { state };
  if (at !== undefined && state.heldAt !== undefined) {
    const age = at - state.heldAt;
    // Browsers may run a timer a few milliseconds early.
    if (age >= 0 && age < TIMING.holdMs - 50) return { state };
    if (!within(age, TIMING.holdLateMs)) return { state: disarm(state, "Too late. Not sent.") };
  }
  return { state: { focus: state.focus, sending: state.held }, send: state.held };
}

/** A clock that jumped backwards counts as too long ago, so it can never extend a window. */
function within(age: number, limit: number): boolean {
  return age >= 0 && age < limit;
}
