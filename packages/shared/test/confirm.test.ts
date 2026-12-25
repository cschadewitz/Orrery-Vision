import { describe, expect, it } from "vitest";
import type { Input, Source } from "../src/input.js";
import { confirmMove, confirmSelect, confirmTurn, disarm, expire, newConfirm, release, TIMING, type Confirm } from "../src/ui/confirm.js";

const T = 1_000_000;
const tap = (at: number, source: Source = "ring"): Input => ({ action: { do: "select" }, source, at });
const seen = (shownAt: number | undefined) => ({ online: true, shownAt });
const armed = (source: Source = "ring"): Confirm => confirmSelect(newConfirm(), "yes", tap(T, source), seen(T - 1000)).state;

describe("confirm", () => {
  it("arms, waits until the hint could be read, then holds before sending", () => {
    const state = armed();
    expect(state.armed?.id).toBe("yes");
    const drawn = seen(T + 200);
    expect(confirmSelect(state, "yes", tap(T + 200 + TIMING.readMs - 1), drawn)).toEqual({ state, hold: false });
    // The hint is not on the glasses yet: the last drawing is older than the arming.
    expect(confirmSelect(state, "yes", tap(T + 2000), seen(T - 1000)).hold).toBe(false);
    const ok = confirmSelect(state, "yes", tap(T + 200 + TIMING.readMs), drawn);
    expect(ok.hold).toBe(true);
    expect(release(ok.state, T + 600 + TIMING.holdMs)).toEqual({ state: { focus: 0, sending: "yes" }, send: "yes" });
  });

  it("ignores taps just after a swipe or a page turn, but not keypad presses", () => {
    for (const state of [confirmMove(newConfirm(), "down", 2, T), confirmTurn(newConfirm(), T)]) {
      const drawn = seen(T + 100);
      expect(confirmSelect(state, "no", tap(T + TIMING.afterMoveMs - 1), drawn).state.armed).toBeUndefined();
      expect(confirmSelect(state, "no", tap(T + TIMING.afterMoveMs), drawn).state.armed?.id).toBe("no");
      expect(confirmSelect(state, "no", tap(T + 200, "keypad"), drawn).state.armed?.id).toBe("no");
    }
  });

  it("wants both taps from the same device when the devices are named", () => {
    const second = (first: Source, next: Source) => confirmSelect(armed(first), "yes", tap(T + 2000, next), seen(T + 100)).hold;
    expect(second("ring", "ring")).toBe(true);
    expect(second("ring", "touch")).toBe(true);
    expect(second("ring", "temple-left")).toBe(false);
    expect(second("keypad", "touch")).toBe(false);
    expect(second("ring", "voice")).toBe(false);
    expect(second("ring", "menu")).toBe(false);
  });

  it("never sends another choice, an expired one, or anything while offline", () => {
    expect(confirmSelect(armed(), "no", tap(T + 2000), seen(T + 100))).toMatchObject({ hold: false, state: { armed: { id: "no" } } });
    expect(confirmSelect(armed(), "yes", tap(T + TIMING.disarmMs), seen(T + 100)).hold).toBe(false);
    expect(confirmSelect(armed(), "yes", tap(T - 5000), seen(T - 6000)).hold).toBe(false);
    expect(confirmSelect(armed(), "yes", tap(T + 2000), { online: false, shownAt: T + 100 }).hold).toBe(false);
    expect(expire(armed(), T + TIMING.disarmMs - 1).armed).toBeDefined();
    expect(expire(armed(), T + TIMING.disarmMs).armed).toBeUndefined();
    expect(expire(armed(), T - 1).armed).toBeUndefined();
  });

  it("sends only from its own timer, and not when that timer was frozen", () => {
    const held: Confirm = { focus: 0, held: "yes", heldAt: T };
    expect(release(held, T + 300)).toEqual({ state: held });
    expect(release(held, T + 600_000)).toEqual({ state: { focus: 0, movedAt: undefined, note: "Too late. Not sent." } });
    expect(release(disarm(held), T + TIMING.holdMs).send).toBeUndefined();
    expect(release(held, T + TIMING.holdMs - 5).send).toBe("yes");
  });
});
