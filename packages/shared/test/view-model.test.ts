import { describe, expect, it } from "vitest";
import type { InboxSnapshot, OrreryInboxItem, RunsSnapshot } from "../src/protocol.js";
import { bodyInner, pageFits } from "../src/pages.js";
import type { Action, Source } from "../src/input.js";
import { TIMING } from "../src/ui/confirm.js";
import { initialModel, pageFor, reduce as step, type Model, type ModelEvent, type Reduction } from "../src/view-model.js";

const allow: OrreryInboxItem = {
  kind: "orrery",
  id: "req-allow",
  runId: "run-1",
  runName: "Fix parser",
  inputKind: "permission",
  question: "Allow the test command?",
  options: [
    { id: "allow", label: "Allow once" },
    { id: "deny", label: "Deny" },
    { id: "allow_always", label: "Allow always", destructive: true },
  ],
  freeText: false,
  answerable: true,
  waitingMs: 120_000,
  agentLabel: "claude on local",
  liveState: "pending",
};

const note: OrreryInboxItem = {
  kind: "orrery",
  id: "req-note",
  runId: "run-2",
  runName: "Write the log",
  inputKind: "question",
  question: "What should the commit say?",
  options: [],
  freeText: true,
  answerable: false,
  blockedReason: "This needs typed text. Answer it on the computer.",
  waitingMs: 10_000,
};

const inbox: InboxSnapshot = {
  asOf: "2026-12-11T04:00:00.000Z",
  waiting: 2,
  items: [
    allow,
    note,
    {
      kind: "github",
      id: "cschadewitz/orrery-vision#7",
      repo: "cschadewitz/orrery-vision",
      number: 7,
      title: "Show gates on the glasses",
      url: "https://github.com/cschadewitz/orrery-vision/pull/7",
      ci: "failing",
      updatedAt: "2026-12-11T03:00:00.000Z",
    },
  ],
  orrery: { ok: true },
  github: { ok: true },
};

const runs: RunsSnapshot = {
  asOf: "2026-12-11T04:00:00.000Z",
  ok: true,
  runs: [
    { id: "run-1", name: "Fix parser", phase: "running", elapsedMs: 90_000, agentId: "claude" },
    { id: "run-2", name: "Review diff", phase: "waiting", elapsedMs: 30_000, waitingOn: "human-input" },
  ],
};

/** Reduce, then finish drawing, as the app does. */
function reduce(model: Model, event: ModelEvent): Reduction {
  const next = step(model, event);
  if (event.type !== "input" && next.model.shownAt !== undefined) return next;
  const at = event.type === "input" ? event.input.at : next.model.now;
  return { ...next, model: step(next.model, { type: "shown", screen: next.model.screen, at }).model };
}

const input = (action: Action, at: number, source: Source = "ring"): ModelEvent => ({ type: "input", input: { action, source, at } });

/** Far enough apart that no timing rule applies. */
let clock = Date.parse("2026-12-11T04:01:00.000Z");
const later = () => (clock += TIMING.afterMoveMs);
const tap = () => input({ do: "select" }, later());
const row = (index: number) => input({ do: "select", row: index }, later(), "touch");
const swipe = (dir: "up" | "down") => input({ do: "move", dir }, later(), "touch");
const doubleTap = () => input({ do: "back" }, later());

function withData(now = Date.parse("2026-12-11T04:00:30.000Z")): Model {
  let model = initialModel(now);
  model = reduce(model, { type: "paired" }).model;
  model = reduce(model, { type: "inbox", snapshot: inbox }).model;
  model = reduce(model, { type: "runs", snapshot: runs }).model;
  return model;
}

describe("needs-you view model", () => {
  it("counts Orrery waits on the landing page and lists pulls beside them", () => {
    const model = withData();
    const page = pageFor(model);
    expect(page.root).toBe(true);
    expect(page.text).toContain("Needs you: 2");
    expect(page.text).toContain("GitHub 1");
    expect(page.listItems).toEqual(["Inbox", "Agent runs", "Mic test", "Change screens"]);
    expect(page.text).not.toContain("Needs you: 3");
  });

  it("opens a gate, arms a choice, and confirms only on the second tap", () => {
    let model = withData();
    model = reduce(model, row(0)).model;
    model = reduce(model, row(0)).model;
    const opened = pageFor(model);
    expect(opened.variant).toBe("choices");
    expect(opened.choices?.map((choice) => choice.label)).toEqual(["[Allow once]", "Deny"]);
    expect(opened.choices?.map((choice) => choice.focused)).toEqual([true, false]);
    expect(opened.text.toLowerCase()).not.toContain("always");

    const armed = reduce(model, tap());
    expect(armed.effects).toEqual([]);
    expect(armed.model.confirm.armed?.id).toBe("allow");
    expect(pageFor(armed.model).text).toContain("Tap again to confirm.");

    const moved = reduce(armed.model, swipe("down"));
    expect(moved.effects).toEqual([]);
    expect(moved.model.confirm.focus).toBe(1);
    expect(moved.model.confirm.armed).toBeUndefined();
    expect(pageFor(moved.model).choices?.map((choice) => choice.label)).toEqual(["Allow once", "[Deny]"]);

    const rearmed = reduce(moved.model, tap());
    expect(rearmed.model.confirm.armed?.id).toBe("deny");
    const confirmed = reduce(rearmed.model, tap());
    expect(confirmed.effects).toEqual([{ type: "holdAnswer", ms: TIMING.holdMs }]);
    expect(pageFor(confirmed.model).text).toContain("Sending");
    expect(reduce(confirmed.model, tap()).effects).toEqual([]);
    const sent = reduce(confirmed.model, { type: "sendTimer", at: clock + TIMING.holdMs });
    expect(sent.effects).toEqual([{ type: "answer", requestId: "req-allow", runId: "run-1", optionId: "deny" }]);
    expect(sent.model.busy).toBe(true);
    expect(reduce(sent.model, tap()).effects).toEqual([]);
  });

  function openGate(): Model {
    let model = withData();
    model = reduce(model, row(0)).model;
    return reduce(model, row(0)).model;
  }

  /** An open gate with its first choice confirmed and waiting to be sent. */
  function confirmed(): { model: Model; at: number } {
    const armed = reduce(openGate(), tap()).model;
    const model = reduce(armed, tap()).model;
    expect(model.confirm.held).toBe("allow");
    return { model, at: clock };
  }

  it("does not send an armed choice once it has expired, even if the clock was frozen", () => {
    const armed = reduce(openGate(), tap()).model;
    clock += TIMING.disarmMs;
    const late = reduce(armed, tap());
    expect(late.effects).toEqual([]);
    expect(late.model.confirm.held).toBeUndefined();
    expect(late.model.confirm.armed?.id).toBe("allow");
  });

  it("takes the confirm hint away when an armed choice expires", () => {
    const armed = reduce(openGate(), tap()).model;
    const expired = reduce(armed, { type: "clock", now: clock + TIMING.disarmMs }).model;
    expect(expired.confirm.armed).toBeUndefined();
    expect(pageFor(expired).text).toContain("Timed out. Pick again.");
  });

  it("drops a confirmed answer when the person goes back, the menu opens or the ask changes", () => {
    const { model, at } = confirmed();
    const timer: ModelEvent = { type: "sendTimer", at: at + TIMING.holdMs };

    const left = reduce(model, doubleTap()).model;
    expect(left.status).toBe("Not sent.");
    expect(reduce(left, timer).effects).toEqual([]);

    const paused = reduce(model, input({ do: "pause" }, at + 1000, "touch")).model;
    expect(pageFor(paused).text).toContain("Not sent.");
    expect(reduce(paused, timer).effects).toEqual([]);

    const reworded = { ...allow, question: "Allow deleting the folder?" };
    const changed = reduce(model, { type: "inbox", snapshot: { ...inbox, items: [reworded] } }).model;
    expect(pageFor(changed).text).toContain("The ask changed.");
    expect(reduce(changed, timer).effects).toEqual([]);

    const same = reduce(model, { type: "inbox", snapshot: { ...inbox, items: [{ ...allow, waitingMs: 130_000 }] } }).model;
    expect(reduce(same, timer).effects).toHaveLength(1);
  });

  it("disarms when the page of a long question turns", () => {
    const long = { ...allow, question: `START ${"word ".repeat(180)}END` };
    const model = reduce(openGate(), { type: "inbox", snapshot: { ...inbox, items: [long] } }).model;
    const armed = reduce(model, tap()).model;
    const turned = reduce(armed, swipe("down")).model;
    expect(turned.pageIndex).toBe(1);
    expect(turned.confirm.armed).toBeUndefined();
  });

  it("ignores a tap made before the gate was drawn", () => {
    const list = reduce(withData(), row(0)).model;
    const opening = step(list, row(0)).model;
    expect(opening.shownAt).toBeUndefined();
    expect(step(opening, tap()).model.confirm.armed).toBeUndefined();
    const early = later();
    const drawn = step(opening, { type: "shown", screen: opening.screen, at: early + 300 }).model;
    expect(step(drawn, input({ do: "select" }, early)).model.confirm.armed).toBeUndefined();
    expect(step(drawn, input({ do: "select" }, early + 400)).model.confirm.armed?.id).toBe("allow");
  });

  it("refreshes and disarms on hold", () => {
    const armed = reduce(openGate(), tap()).model;
    const held = reduce(armed, input({ do: "talk", phase: "start" }, later()));
    expect(held.effects).toEqual([{ type: "refresh" }]);
    expect(held.model.confirm.armed).toBeUndefined();
    expect(reduce(held.model, input({ do: "talk", phase: "stop" }, later())).effects).toEqual([]);
  });

  it("moves through lists with a keypad and shows where it is", () => {
    const key = (action: Action) => input(action, later(), "keypad");
    let model = withData();
    model = reduce(model, key({ do: "select" })).model;
    expect(model.screen.name).toBe("landing");
    expect(pageFor(model).listItems?.[0]).toBe("▶ Inbox");
    model = reduce(model, key({ do: "move", dir: "down" })).model;
    expect(pageFor(model).listItems).toEqual(["Inbox", "▶ Agent runs", "Mic test", "Change screens"]);
    model = reduce(model, key({ do: "select" })).model;
    expect(model.screen.name).toBe("runs");
    expect(pageFor(model).listItems?.[0]).not.toContain("▶");
    // A touch without a row is not for the list, and touch swipes are the firmware's to show.
    expect(reduce(model, tap()).model.screen.name).toBe("runs");
    expect(reduce(model, swipe("down")).model.rowFocus).toBeUndefined();
  });

  it("answers from a keypad with two presses, and never from voice", () => {
    const press = (source: Source) => input({ do: "select" }, later(), source);
    const byKey = reduce(reduce(openGate(), press("keypad")).model, press("keypad"));
    expect(byKey.effects).toEqual([{ type: "holdAnswer", ms: TIMING.holdMs }]);
    const armed = reduce(openGate(), press("ring")).model;
    expect(reduce(armed, press("voice")).effects).toEqual([]);
    expect(reduce(openGate(), press("voice")).model.confirm.armed).toBeUndefined();
  });

  it("jumps with shortcuts and keeps a sensible way back", () => {
    const go = (model: Model, id: "next-waiting" | "orrery") => reduce(model, input({ do: "shortcut", id }, later(), "menu"));
    let model = go(withData(), "next-waiting").model;
    expect(model.screen).toEqual({ name: "gate", id: "req-allow" });
    model = go(model, "next-waiting").model;
    expect(model.screen).toEqual({ name: "gate", id: "req-note" });
    model = go(model, "next-waiting").model;
    expect(model.screen).toEqual({ name: "gate", id: "req-allow" });
    expect(reduce(model, doubleTap()).model.screen).toEqual({ name: "inbox" });
    expect(go(model, "orrery").model.stack).toEqual([{ name: "landing" }]);
    const mic = reduce(withData(), row(2)).model;
    expect(go(mic, "orrery").effects).toEqual([{ type: "micStop" }]);
  });

  it("pages a long question above the option row and only then moves the highlight", () => {
    const long = { ...allow, question: `START ${"word ".repeat(180)}END` };
    let model = withData();
    model = reduce(model, { type: "inbox", snapshot: { ...inbox, items: [long, ...inbox.items.slice(1)] } }).model;
    model = reduce(model, row(0)).model;
    model = reduce(model, row(0)).model;
    const first = pageFor(model);
    const inner = bodyInner(true);
    expect(first.pageCount).toBeGreaterThan(1);
    expect(first.text).toContain("START");
    expect(first.text).not.toContain("END");
    expect(first.text).toContain("1/");
    expect(pageFits(first.text, inner.width, inner.height)).toBe(true);
    expect(first.choices).toHaveLength(2);

    const next = reduce(model, swipe("down"));
    expect(next.model.pageIndex).toBe(1);
    expect(next.model.confirm.focus).toBe(0);
    let paged = model;
    for (let step = 0; step < 8 && pageFor(paged).pageIndex < pageFor(paged).pageCount - 1; step++) {
      paged = reduce(paged, swipe("down")).model;
    }
    const last = pageFor(paged);
    expect(last.pageIndex).toBe(last.pageCount - 1);
    expect(last.text).toContain("END");
    expect(pageFits(last.text, inner.width, inner.height)).toBe(true);
    const moved = reduce(paged, swipe("down"));
    expect(moved.model.confirm.focus).toBe(1);
  });

  it("does not answer a free-text question", () => {
    let model = withData();
    model = reduce(model, row(0)).model;
    const opened = reduce(model, row(1));
    expect(opened.model.screen).toEqual({ name: "gate", id: "req-note" });
    const page = pageFor(opened.model);
    expect(page.listItems).toBeNull();
    expect(page.text).toContain("typed text");
    expect(reduce(opened.model, tap()).effects).toEqual([]);
  });

  it("exits from the root and goes back from a detail", () => {
    let model = withData();
    expect(reduce(model, doubleTap()).effects).toEqual([{ type: "exit" }]);
    model = reduce(model, row(1)).model;
    expect(model.screen).toEqual({ name: "runs" });
    const back = reduce(model, doubleTap());
    expect(back.effects).toEqual([]);
    expect(back.model.screen).toEqual({ name: "landing" });
    expect(back.model.stack).toEqual([]);
  });

  it("shows phase and a ticking elapsed time for a run", () => {
    let model = withData();
    model = reduce(model, row(1)).model;
    model = reduce(model, row(0)).model;
    const page = pageFor(model);
    expect(page.text).toContain("Phase running");
    expect(page.text).toContain("Elapsed 2m 0s");
    const later = reduce(model, { type: "clock", now: model.now + 5_000 }).model;
    expect(pageFor(later).text).toContain("Elapsed 2m 5s");
    expect(pageFor(later).rebuildKey).toBe(page.rebuildKey);
  });

  it("leaves a gate that disappeared and refreshes when the glasses come forward", () => {
    let model = withData();
    model = reduce(model, row(0)).model;
    model = reduce(model, row(0)).model;
    const settled = reduce(model, {
      type: "inbox",
      snapshot: { ...inbox, waiting: 1, items: inbox.items.filter((item) => item.kind !== "orrery" || item.id !== "req-allow") },
    });
    expect(settled.model.screen).toEqual({ name: "inbox" });
    expect(settled.model.status).toBe("Settled");
    expect(reduce(withData(), input({ do: "pause" }, later())).effects).toEqual([{ type: "refresh" }]);
  });

  it("keeps the firmware list at 20 rows and says when more are waiting", () => {
    const many = Array.from({ length: 21 }, (_, index) => ({ ...allow, id: `req-${index}`, question: `Question ${index}` }));
    let model = withData();
    model = reduce(model, { type: "inbox", snapshot: { ...inbox, waiting: 21, items: many } }).model;
    model = reduce(model, row(0)).model;
    const page = pageFor(model);
    expect(page.listItems).toHaveLength(20);
    expect(page.listItems?.at(-1)).toContain("more on the computer");
    expect(page.selectable.at(-1)).toBe(false);
    expect(reduce(model, row(19)).effects).toEqual([]);
  });

  it("keeps a failed answer on the gate without a second confirmation already armed", () => {
    let model = withData();
    model = reduce(model, row(0)).model;
    model = reduce(model, row(0)).model;
    model = reduce(model, tap()).model;
    model = reduce(model, tap()).model;
    model = reduce(model, { type: "sendTimer", at: clock + TIMING.holdMs }).model;
    expect(model.busy).toBe(true);
    const failed = reduce(model, { type: "answerResult", ok: false, detail: "Daemon refused" });
    expect(failed.model.screen).toEqual({ name: "gate", id: "req-allow" });
    expect(failed.model.confirm.armed).toBeUndefined();
    expect(failed.model.status).toBe("Daemon refused");
    expect(failed.model.busy).toBe(false);
  });

  it("opens the mic test from the landing list without a slide", () => {
    let model = withData();
    const opened = reduce(model, row(2));
    expect(opened.model.screen).toEqual({ name: "mictest" });
    expect(opened.model.stack).toEqual([{ name: "landing" }]);
    const page = pageFor(opened.model);
    expect(page.variant).toBe("text");
    expect(page.rebuildKey).toBe("mictest");
    expect(page.pageCount).toBe(1);
    expect(page.text).toContain("Mic test  Glasses");
    expect(page.text).toContain("Level");
    expect(reduce(opened.model, tap()).effects).toEqual([{ type: "micToggle" }]);
    expect(reduce(opened.model, swipe("down")).effects).toEqual([{ type: "micSwitch" }]);
    const back = reduce(opened.model, doubleTap());
    expect(back.model.screen).toEqual({ name: "landing" });
    expect(back.effects).toEqual([{ type: "micStop" }]);
    const direct = reduce(model, { type: "openMicTest" });
    expect(direct.model.screen).toEqual({ name: "mictest" });
  });
});
