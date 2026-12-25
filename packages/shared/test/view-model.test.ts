import { describe, expect, it } from "vitest";
import type { InboxSnapshot, OrreryInboxItem, RunsSnapshot } from "../src/protocol.js";
import { bodyInner, pageFits } from "../src/pages.js";
import { ARM_EXPIRES_MS, gestureEvent, initialModel, pageFor, reduce, type Model } from "../src/view-model.js";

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
    expect(page.listItems).toEqual(["Inbox", "Agent runs", "Mic test"]);
    expect(page.text).not.toContain("Needs you: 3");
  });

  it("opens a gate, arms a choice, and confirms only on the second tap", () => {
    let model = withData();
    model = reduce(model, { type: "listSelect", index: 0 }).model;
    model = reduce(model, { type: "listSelect", index: 0 }).model;
    const opened = pageFor(model);
    expect(opened.variant).toBe("choices");
    expect(opened.choices?.map((choice) => choice.label)).toEqual(["[Allow once]", "Deny"]);
    expect(opened.choices?.map((choice) => choice.focused)).toEqual([true, false]);
    expect(opened.text.toLowerCase()).not.toContain("always");

    const armed = reduce(model, { type: "tap" });
    expect(armed.effects).toEqual([]);
    expect(armed.model.pendingOptionId).toBe("allow");
    expect(pageFor(armed.model).text).toContain("Tap again to confirm.");

    const moved = reduce(armed.model, { type: "scroll", direction: "down" });
    expect(moved.effects).toEqual([]);
    expect(moved.model.optionFocus).toBe(1);
    expect(moved.model.pendingOptionId).toBeUndefined();
    expect(pageFor(moved.model).choices?.map((choice) => choice.label)).toEqual(["Allow once", "[Deny]"]);

    const rearmed = reduce(moved.model, { type: "tap" });
    expect(rearmed.model.pendingOptionId).toBe("deny");
    const confirmed = reduce(rearmed.model, { type: "tap" });
    expect(confirmed.effects).toEqual([{ type: "answer", requestId: "req-allow", runId: "run-1", optionId: "deny" }]);
    expect(confirmed.model.busy).toBe(true);
    const ignored = reduce(confirmed.model, { type: "tap" });
    expect(ignored.effects).toEqual([]);
  });

  function openGate(): Model {
    let model = withData();
    model = reduce(model, { type: "listSelect", index: 0 }).model;
    return reduce(model, { type: "listSelect", index: 0 }).model;
  }

  it("does not send an armed choice once it has expired, even if the clock was frozen", () => {
    const model = openGate();
    const start = model.now;
    const armed = reduce(model, { type: "tap", at: start }).model;

    const inTime = reduce(armed, { type: "tap", at: start + ARM_EXPIRES_MS - 1 });
    expect(inTime.effects).toHaveLength(1);

    const late = reduce(armed, { type: "tap", at: start + ARM_EXPIRES_MS });
    expect(late.effects).toEqual([]);
    expect(late.model.pendingOptionId).toBe("allow");
    expect(reduce(late.model, { type: "tap", at: start + ARM_EXPIRES_MS + 1000 }).effects).toHaveLength(1);

    const clockWentBack = reduce(armed, { type: "tap", at: start - 60_000 });
    expect(clockWentBack.effects).toEqual([]);
  });

  it("takes the confirm hint away when an armed choice expires", () => {
    const model = openGate();
    const armed = reduce(model, { type: "tap", at: model.now }).model;
    const waiting = reduce(armed, { type: "clock", now: model.now + ARM_EXPIRES_MS - 1 }).model;
    expect(waiting.pendingOptionId).toBe("allow");
    const expired = reduce(waiting, { type: "clock", now: model.now + ARM_EXPIRES_MS }).model;
    expect(expired.pendingOptionId).toBeUndefined();
    expect(pageFor(expired).text).toContain("Timed out. Tap to pick again.");
    expect(pageFor(expired).text).not.toContain("confirm");
  });

  it("does not time out an answer that is already being sent", () => {
    const model = openGate();
    const armed = reduce(model, { type: "tap", at: model.now }).model;
    const sending = reduce(armed, { type: "tap", at: model.now + 1000 }).model;
    const later = reduce(sending, { type: "clock", now: model.now + 60_000 }).model;
    expect(later.busy).toBe(true);
    expect(later.status).toBe("Sending");
  });

  it("disarms when the app comes back to the front", () => {
    const model = openGate();
    const armed = reduce(model, { type: "tap", at: model.now }).model;
    const back = reduce(armed, { type: "foreground" });
    expect(back.model.pendingOptionId).toBeUndefined();
    expect(back.effects).toEqual([{ type: "refresh" }]);
  });

  it("stamps a tap with the time it arrived", () => {
    expect(gestureEvent({ sysEvent: {} }, 42)).toEqual({ type: "tap", at: 42 });
  });

  it("pages a long question above the option row and only then moves the highlight", () => {
    const long = { ...allow, question: `START ${"word ".repeat(180)}END` };
    let model = withData();
    model = reduce(model, { type: "inbox", snapshot: { ...inbox, items: [long, ...inbox.items.slice(1)] } }).model;
    model = reduce(model, { type: "listSelect", index: 0 }).model;
    model = reduce(model, { type: "listSelect", index: 0 }).model;
    const first = pageFor(model);
    const inner = bodyInner(true);
    expect(first.pageCount).toBeGreaterThan(1);
    expect(first.text).toContain("START");
    expect(first.text).not.toContain("END");
    expect(first.text).toContain("1/");
    expect(pageFits(first.text, inner.width, inner.height)).toBe(true);
    expect(first.choices).toHaveLength(2);

    const next = reduce(model, { type: "scroll", direction: "down" });
    expect(next.model.pageIndex).toBe(1);
    expect(next.model.optionFocus).toBe(0);
    let paged = model;
    for (let step = 0; step < 8 && pageFor(paged).pageIndex < pageFor(paged).pageCount - 1; step++) {
      paged = reduce(paged, { type: "scroll", direction: "down" }).model;
    }
    const last = pageFor(paged);
    expect(last.pageIndex).toBe(last.pageCount - 1);
    expect(last.text).toContain("END");
    expect(pageFits(last.text, inner.width, inner.height)).toBe(true);
    const moved = reduce(paged, { type: "scroll", direction: "down" });
    expect(moved.model.optionFocus).toBe(1);
  });

  it("does not answer a free-text question", () => {
    let model = withData();
    model = reduce(model, { type: "listSelect", index: 0 }).model;
    const opened = reduce(model, { type: "listSelect", index: 1 });
    expect(opened.model.screen).toEqual({ name: "gate", id: "req-note" });
    const page = pageFor(opened.model);
    expect(page.listItems).toBeNull();
    expect(page.text).toContain("typed text");
    expect(reduce(opened.model, { type: "tap" }).effects).toEqual([]);
  });

  it("exits from the root and goes back from a detail", () => {
    let model = withData();
    expect(reduce(model, { type: "doubleTap" }).effects).toEqual([{ type: "exit" }]);
    model = reduce(model, { type: "listSelect", index: 1 }).model;
    expect(model.screen).toEqual({ name: "runs" });
    const back = reduce(model, { type: "doubleTap" });
    expect(back.effects).toEqual([]);
    expect(back.model.screen).toEqual({ name: "landing" });
    expect(back.model.stack).toEqual([]);
  });

  it("shows phase and a ticking elapsed time for a run", () => {
    let model = withData();
    model = reduce(model, { type: "listSelect", index: 1 }).model;
    model = reduce(model, { type: "listSelect", index: 0 }).model;
    const page = pageFor(model);
    expect(page.text).toContain("Phase running");
    expect(page.text).toContain("Elapsed 2m 0s");
    const later = reduce(model, { type: "clock", now: model.now + 5_000 }).model;
    expect(pageFor(later).text).toContain("Elapsed 2m 5s");
    expect(pageFor(later).rebuildKey).toBe(page.rebuildKey);
  });

  it("leaves a gate that disappeared and refreshes when the glasses come forward", () => {
    let model = withData();
    model = reduce(model, { type: "listSelect", index: 0 }).model;
    model = reduce(model, { type: "listSelect", index: 0 }).model;
    const settled = reduce(model, {
      type: "inbox",
      snapshot: { ...inbox, waiting: 1, items: inbox.items.filter((item) => item.kind !== "orrery" || item.id !== "req-allow") },
    });
    expect(settled.model.screen).toEqual({ name: "inbox" });
    expect(settled.model.status).toBe("Settled");
    expect(reduce(withData(), { type: "foreground" }).effects).toEqual([{ type: "refresh" }]);
  });

  it("keeps the firmware list at 20 rows and says when more are waiting", () => {
    const many = Array.from({ length: 21 }, (_, index) => ({ ...allow, id: `req-${index}`, question: `Question ${index}` }));
    let model = withData();
    model = reduce(model, { type: "inbox", snapshot: { ...inbox, waiting: 21, items: many } }).model;
    model = reduce(model, { type: "listSelect", index: 0 }).model;
    const page = pageFor(model);
    expect(page.listItems).toHaveLength(20);
    expect(page.listItems?.at(-1)).toContain("more on the computer");
    expect(page.selectable.at(-1)).toBe(false);
    expect(reduce(model, { type: "listSelect", index: 19 }).effects).toEqual([]);
  });

  it("keeps a failed answer on the gate without a second confirmation already armed", () => {
    let model = withData();
    model = reduce(model, { type: "listSelect", index: 0 }).model;
    model = reduce(model, { type: "listSelect", index: 0 }).model;
    model = reduce(model, { type: "tap" }).model;
    const confirmed = reduce(model, { type: "tap" });
    const failed = reduce(confirmed.model, { type: "answerResult", ok: false, detail: "Daemon refused" });
    expect(failed.model.screen).toEqual({ name: "gate", id: "req-allow" });
    expect(failed.model.pendingOptionId).toBeUndefined();
    expect(failed.model.status).toBe("Daemon refused");
    expect(failed.model.busy).toBe(false);
  });

  it("opens the mic test from the landing list without a slide", () => {
    let model = withData();
    const opened = reduce(model, { type: "listSelect", index: 2 });
    expect(opened.model.screen).toEqual({ name: "mictest" });
    expect(opened.model.stack).toEqual([{ name: "landing" }]);
    const page = pageFor(opened.model);
    expect(page.variant).toBe("text");
    expect(page.rebuildKey).toBe("mictest");
    expect(page.pageCount).toBe(1);
    expect(page.text).toContain("Mic test  Glasses");
    expect(page.text).toContain("Level");
    expect(reduce(opened.model, { type: "tap" }).effects).toEqual([{ type: "micToggle" }]);
    expect(reduce(opened.model, { type: "scroll", direction: "down" }).effects).toEqual([{ type: "micSwitch" }]);
    const back = reduce(opened.model, { type: "doubleTap" });
    expect(back.model.screen).toEqual({ name: "landing" });
    expect(back.effects).toEqual([{ type: "micStop" }]);
    const direct = reduce(model, { type: "openMicTest" });
    expect(direct.model.screen).toEqual({ name: "mictest" });
  });
});
