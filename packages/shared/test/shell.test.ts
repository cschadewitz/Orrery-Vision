import { beforeEach, describe, expect, it } from "vitest";
import { measureTextWrap } from "@evenrealities/pretext";
import {
  newShell,
  ORRERY_DIRECTIONS,
  shellInput,
  shellPage,
  shellResult,
  shellShown,
  shellUpdate,
  TIMING,
  type Action,
  type Facts,
  type InboxItem,
  type OrreryInboxItem,
  type OrreryStyle,
  type Page,
  type RunProgressItem,
  type Shell,
  type ShellEffect,
  type Source,
  type StepMark,
} from "../src/index.js";

const T0 = Date.parse("2026-12-25T04:00:00.000Z");
const LONG = "Allow the test command to rewrite the parser fixtures? ".repeat(14).trim();

const ask = (id: string, over: Partial<OrreryInboxItem> = {}): OrreryInboxItem => ({
  kind: "orrery",
  id,
  runId: `run-${id}`,
  runName: `Run ${id}`,
  inputKind: "decision",
  question: `Approve ${id}?`,
  options: [
    { id: "no", label: "Reject", destructive: true, consequence: "The run ends here." },
    { id: "yes", label: "Approve", consequence: "The build step starts." },
  ],
  freeText: false,
  answerable: true,
  waitingMs: 60_000,
  ...over,
});

const steps = (at: number, state: StepMark["state"], count = 7): StepMark[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `s${index}`,
    label: `Step ${index + 1}`,
    state: index < at ? "done" : index === at ? state : "todo",
    durationMs: index <= at ? 60_000 : undefined,
  }));
const run = (id: string, at = 2, state: StepMark["state"] = "running", over: Partial<RunProgressItem> = {}): RunProgressItem => ({
  id: `run-${id}`,
  name: `Run ${id}`,
  phase: state === "asking" ? "waiting" : "running",
  elapsedMs: 600_000,
  waitingOn: state === "asking" ? "human-input" : undefined,
  steps: steps(at, state),
  ...over,
});
const pull = (number: number, over: object = {}): InboxItem => ({
  kind: "github",
  id: `o/r#${number}`,
  repo: "o/r",
  number,
  title: "A pull request with a title that is much too long to fit on one line of the glasses display",
  url: "https://example.test",
  ci: "failing",
  checks: [{ name: "typecheck", status: "failing", tookMs: 41_000 }],
  updatedAt: new Date(T0).toISOString(),
  ...over,
});

let shell: Shell;
let now: number;
let facts: Facts;
let effects: ShellEffect[];

function given(style: OrreryStyle, items: InboxItem[], runs: RunProgressItem[] = []) {
  const asOf = new Date(T0).toISOString();
  shell = newShell();
  now = T0;
  effects = [];
  facts = {
    now,
    inbox: { asOf, waiting: items.filter((item) => item.kind === "orrery").length, items, orrery: { ok: true }, github: { ok: true } },
    runs: { asOf, runs, ok: true },
    moot: null,
    online: true,
    lastSeen: now,
    styles: { orrery: style, moot: "ask-cards" },
  };
  tick();
}

function take(step: { shell: Shell; effects: ShellEffect[] }) {
  shell = step.shell;
  effects.push(...step.effects);
  for (const { effect } of step.effects) if (effect.type === "styles") facts = { ...facts, styles: effect.styles };
  shell = shellShown(shell, now);
}
function pass(ms: number) {
  now += ms;
  facts = { ...facts, now };
}
/** Time goes by, or data arrives. */
function tick(ms = 0, items?: InboxItem[]) {
  pass(ms);
  if (items && facts.inbox) facts = { ...facts, inbox: { ...facts.inbox, items } };
  take(shellUpdate(shell, facts));
}
function act(action: Action, source: Source = "ring", wait = 2000) {
  pass(wait);
  take(shellInput(shell, { action, source, at: now }, facts));
}
const swipe = (dir: "up" | "down" = "down") => act({ do: "move", dir });
const tap = (wait?: number) => act({ do: "select" }, "ring", wait);
const back = () => act({ do: "back" });
function timer(ms: number = TIMING.holdMs) {
  const last = effects.at(-1);
  if (last?.effect.type !== "timer") throw new Error("No timer was asked for.");
  pass(ms);
  take(shellInput(shell, { action: { do: "timer", token: last.effect.token }, source: "touch", at: now }, facts, last.frame));
}
const answers = () => effects.map((entry) => entry.effect).filter((effect) => effect.type === "answer");
const shown = () => shellPage(shell, facts).boxes.map((box) => box.text ?? "").join("\n").replace(/\u00a0/g, " ");
const place = () => shell.frames.map((frame) => frame.route.to).join(">");

/** What the firmware refuses, or would cut off. */
function check(page: Page) {
  const images = page.boxes.filter((box) => box.kind === "image");
  expect(images.length).toBeLessThanOrEqual(4);
  expect(page.boxes.length - images.length).toBeLessThanOrEqual(8);
  expect(page.boxes.filter((box) => box.capture)).toHaveLength(1);
  expect(new Set(page.boxes.map((box) => box.name)).size).toBe(page.boxes.length);
  for (const box of page.boxes) {
    const at = `${box.name}: ${box.text}`;
    expect(box.name.length, at).toBeLessThanOrEqual(16);
    expect(box.x >= 0 && box.y >= 0 && box.x + box.w <= 576 && box.y + box.h <= 288, at).toBe(true);
    if (box.kind !== "text") continue;
    const edge = 2 * ((box.pad ?? 0) + (box.border ?? 0));
    expect((box.text ?? "").length, at).toBeLessThanOrEqual(900);
    if (box.text?.trim()) expect(measureTextWrap(box.text, box.w - edge).lineCount * 27 + edge, at).toBeLessThanOrEqual(box.h);
  }
  const text = page.boxes.filter((box) => box.name !== "line");
  for (const [index, a] of text.entries()) {
    for (const b of text.slice(index + 1)) {
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      expect(apart, `${a.name} over ${b.name}`).toBe(true);
    }
  }
}

const STYLES = ORRERY_DIRECTIONS.map((direction) => direction.id);

/** Get from the home to the first ask, whatever the layout. */
const openFirst = () => tap();

describe.each(STYLES)("answering a gate in %s", (style) => {
  beforeEach(() => {
    given(style, [ask("a")], [run("a", 2, "asking")]);
    openFirst();
  });

  it("starts on a choice that is not destructive, and takes two taps and a pause to send", () => {
    expect(place()).toBe("home>gate");
    tap();
    expect(shown()).toContain("Approve?");
    expect(shown()).toContain("The build step starts.");
    expect(answers()).toHaveLength(0);
    tap();
    expect(answers()).toHaveLength(0);
    timer();
    expect(answers()).toEqual([{ type: "answer", requestId: "a", runId: "run-a", optionId: "yes" }]);
    take(shellResult(shell, effects.at(-1)!.frame, { of: "answer", ok: true }, facts));
    expect(place()).toBe("home");
    expect(shown()).toContain("Approve: Run a.");
  });

  it("drops an armed choice after eight seconds", () => {
    tap();
    tick(TIMING.disarmMs);
    tap();
    tap(TIMING.disarmMs + 1);
    expect(effects.some((entry) => entry.effect.type === "timer")).toBe(false);
  });

  it("can be stopped with back, the menu or a hold while it waits to send", () => {
    for (const stop of [{ do: "back" }, { do: "pause" }, { do: "talk", phase: "start" }] as Action[]) {
      effects = [];
      tap();
      tap();
      const asked = effects.find((entry) => entry.effect.type === "timer");
      act(stop, "ring", 200);
      effects = asked ? [asked] : [];
      timer(TIMING.holdMs - 200);
      expect(answers()).toHaveLength(0);
      expect(place()).toBe("home>gate");
    }
  });

  it("ignores a tap that comes right after a swipe", () => {
    swipe();
    tap(200);
    expect(shown()).not.toContain("Reject?");
  });

  it("does not send a choice when the ask changes or goes away first", () => {
    tap();
    tap();
    const asked = effects.at(-1)!;
    tick(100, [ask("a", { question: "Something else?" })]);
    effects = [asked];
    timer();
    expect(answers()).toHaveLength(0);
    tap();
    tick(100, []);
    expect(place()).toBe("home");
    expect(answers()).toHaveLength(0);
  });

  it("sends nothing while the bridge is away", () => {
    facts = { ...facts, online: false };
    tap();
    tap();
    expect(effects.filter((entry) => entry.effect.type === "timer" || entry.effect.type === "answer")).toHaveLength(0);
  });

  it("says why when the bridge refuses, and stays on the ask", () => {
    tap();
    tap();
    timer();
    take(shellResult(shell, effects.at(-1)!.frame, { of: "answer", ok: false, detail: "Orrery said no." }, facts));
    expect(place()).toBe("home>gate");
    expect(shown()).toContain("Orrery said no.");
  });

  it("does not let a stray tap after sending open the next ask", () => {
    tick(0, [ask("a"), ask("b", { waitingMs: 10 })]);
    tap();
    tap();
    timer();
    tick(0, [ask("b", { waitingMs: 10 })]);
    take(shellResult(shell, effects.at(-1)!.frame, { of: "answer", ok: true }, facts));
    tap(200);
    expect(place()).toBe("home");
  });

  it("ignores a tap made before the screen was drawn", () => {
    pass(2000);
    shell = { ...shell, shownAt: undefined };
    take(shellInput(shell, { action: { do: "select" }, source: "ring", at: now }, facts));
    expect(shown()).not.toContain("Approve?");
  });

  it("does not redraw the page when the highlight moves", () => {
    const shape = () => JSON.stringify(shellPage(shell, facts).boxes.map(({ text: _text, level: _level, ...box }) => box));
    const before = shape();
    swipe();
    expect(shape()).toBe(before);
  });
});

describe.each(STYLES)("the %s layout", (style) => {
  it("shows a question it cannot answer, and why", () => {
    given(style, [ask("q", { inputKind: "question", options: [], freeText: true, answerable: false, blockedReason: "Type this one on the computer." })]);
    openFirst();
    expect(shown()).toContain("Type this one on the computer.");
    tap();
    tap();
    expect(effects).toHaveLength(0);
  });

  it("makes the person read all of a long question first", () => {
    given(style, [ask("a", { question: LONG })]);
    openFirst();
    let turns = 0;
    while (shown().includes("read on") && turns < 30) {
      tap();
      turns += 1;
    }
    expect(turns).toBeGreaterThan(0);
    expect(shown()).not.toContain("Approve?");
    expect(shown()).toContain("Swipe to choose");
  });

  it("goes to Places past either end, and leaves the app on back", () => {
    given(style, [ask("a")]);
    for (let count = 0; count < 6 && place() === "home"; count += 1) swipe();
    expect(place()).toBe("home>places");
    back();
    expect(place()).toBe("home");
    back();
    expect(effects.at(-1)?.effect).toEqual({ type: "exit" });
  });

  it("retries instead of opening an ask when the bridge is away", () => {
    given(style, [ask("a")]);
    facts = { ...facts, online: false };
    tap();
    expect(place()).toBe("home");
    expect(effects.at(-1)?.effect).toEqual({ type: "refresh" });
    expect(shown()).toMatch(/Tap to retry/);
  });

  it("keeps the person on their card when a more urgent ask arrives", () => {
    given(style, [ask("a", { waitingMs: 9 }), ask("b", { waitingMs: 5 })]);
    swipe();
    if (style === "edge") swipe();
    tick(1000, [ask("a", { waitingMs: 9 }), ask("b", { waitingMs: 5 }), ask("c", { inputKind: "permission" })]);
    expect(shown()).toContain(style === "edge" ? "Run b" : "New: Run c");
    tap();
    expect(shell.frames.at(-1)?.route).toEqual({ to: "gate", id: "b" });
  });

  it("draws every screen inside the canvas, in full and when things are missing", () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      ask(`${index}`, {
        runName: `A run with a rather long name, number ${index}`,
        question: index % 2 ? LONG : "Short?",
        agentLabel: "claude on a computer with a long name",
        options: index % 3 ? ask("x").options : Array.from({ length: 5 }, (_, at) => ({ id: `o${at}`, label: `A long option label ${at}`, consequence: LONG })),
        answerable: index !== 4,
      }),
    );
    const runs = [
      ...Array.from({ length: 9 }, (_, index) => run(`${index}`, index, index % 2 ? "asking" : "running", { name: "Another run with a long name", steps: steps(index, index % 2 ? "asking" : "running", 12) })),
      run("plain", 0, "running", { steps: undefined }),
      run("odd", 6, "failed"),
    ];
    const pulls = [pull(7), pull(400, { ci: "pending", checks: Array.from({ length: 9 }, (_, index) => ({ name: `check ${index}`, status: "pending" })) }), pull(3, { ci: "unknown", checks: undefined })];
    const worlds: [InboxItem[], RunProgressItem[]][] = [
      [[...many, ...pulls], runs],
      [[ask("a")], [run("a", 0, "asking")]],
      [[], runs.slice(0, 1)],
      [[], []],
    ];
    const routes = [
      { to: "home" },
      { to: "places" },
      { to: "runs" },
      { to: "pulls" },
      { to: "screens" },
      ...runs.map((item) => ({ to: "run", id: item.id }) as const),
      ...pulls.map((item) => ({ to: "pull", id: item.id }) as const),
      ...many.map((item) => ({ to: "gate", id: item.id }) as const),
      { to: "run", id: "gone" },
      { to: "pull", id: "gone" },
      { to: "gate", id: "gone" },
    ] as const;
    let pages = 0;
    for (const [items, list] of worlds) {
      for (const trouble of ["none", "offline", "orrery"]) {
        given(style, items, list);
        if (trouble === "offline") facts = { ...facts, online: false };
        if (trouble === "orrery" && facts.inbox) facts = { ...facts, inbox: { ...facts.inbox, items: items.filter((item) => item.kind === "github"), orrery: { ok: false } }, runs: { asOf: "", runs: [], ok: false } };
        for (const route of routes) {
          for (const receipt of [undefined, "Approve: A run with a rather long name, number 3. Resume failed."]) {
            shell = { ...newShell(), receipt, known: { keys: [], moot: true } };
            take(shellUpdate(shell, facts));
            if (route.to !== "home") {
              // Open it on top of the home the way the shell does.
              const opened = shellInput({ ...shell, frames: shell.frames }, { action: { do: "shortcut", id: "screens" }, source: "menu", at: now }, facts).shell;
              shell = { ...opened, frames: opened.frames.slice(0, 1), arrived: { key: "orrery:3", text: "New: A run with a rather long name", until: now + 1 } };
              shell = openRoute(shell, route);
            }
            check(shellPage(shell, facts));
            pages += 1;
            for (const input of ["down", "down", "tap", "tap", "up"]) {
              if (input === "tap") tap();
              else swipe(input as "up" | "down");
              check(shellPage(shell, facts));
              pages += 1;
            }
          }
        }
      }
    }
    expect(pages).toBeGreaterThan(1000);
  });
});

/** Reach any screen directly, by standing in for a home that opens it. */
function openRoute(from: Shell, route: object): Shell {
  const frame = from.frames[0]!;
  const direction = ORRERY_DIRECTIONS.find((entry) => entry.id === facts.styles.orrery)!;
  const input = direction.home.input;
  direction.home.input = (state) => ({ state, open: route as never });
  try {
    return shellShown(shellInput({ ...from, frames: [frame] }, { action: { do: "move", dir: "down" }, source: "ring", at: now }, facts).shell, now);
  } finally {
    direction.home.input = input;
  }
}

describe("moving around", () => {
  it("sorts stopped agents first, then the longest wait", () => {
    given("next-up", [ask("gate", { waitingMs: 9_000_000 }), ask("ask", { inputKind: "permission", waitingMs: 1000 })]);
    expect(shown()).toContain("Run ask");
    swipe();
    expect(shown()).toContain("Run gate");
  });

  it("opens a run and answers it from there", () => {
    given("next-up", [ask("a")], [run("b"), run("a", 3, "asking")]);
    act({ do: "shortcut", id: "orrery" }, "menu");
    swipe();
    tap();
    expect(place()).toBe("home>places>runs");
    swipe();
    tap();
    expect(shown()).toContain("Tap to answer");
    tap();
    expect(shell.frames.at(-1)?.route).toEqual({ to: "gate", id: "a" });
    back();
    back();
    expect(place()).toBe("home>places>runs");
  });

  it("changes the layout at once and says so", () => {
    given("next-up", [ask("a")]);
    act({ do: "shortcut", id: "screens" }, "menu");
    swipe();
    tap();
    expect(effects.at(-1)?.effect).toEqual({ type: "styles", styles: { orrery: "board", moot: "ask-cards" } });
    expect(place()).toBe("home");
    expect(shown()).toContain("Now using Board.");
    expect(shown()).toContain("Moving");
  });

  it("jumps through what is waiting from the menu, and never picks an answer", () => {
    given("board", [ask("a", { waitingMs: 9 }), ask("b", { waitingMs: 5 })]);
    act({ do: "shortcut", id: "next-waiting" }, "menu");
    act({ do: "select" }, "menu");
    expect(shown()).not.toContain("Approve?");
    act({ do: "shortcut", id: "next-waiting" }, "menu");
    expect(shell.frames.at(-1)?.route).toEqual({ to: "gate", id: "b" });
  });

  it("tells the home how an answer went after its screen was left", () => {
    given("next-up", [ask("a")]);
    take(shellResult(shell, 99, { of: "answer", ok: false, detail: "Orrery said no." }, facts));
    expect(shown()).toContain("Not sent. Orrery said no.");
  });

  it("puts away an edge notice with a swipe, and by itself after a while", () => {
    given("edge", []);
    tick(1000, [ask("a")]);
    expect(shown()).toContain("New: Gate   Run a");
    swipe();
    expect(shown()).toContain("1 needs you");
    expect(shown()).not.toContain("New:");
    tick(1000, [ask("a"), ask("b")]);
    expect(shown()).toContain("New: Gate   Run b");
    tick(31_000);
    expect(shown()).toContain("2 need you");
  });

  it("waits for the data, so nothing already waiting is announced as new", () => {
    given("board", [ask("a")], [run("b")]);
    const { inbox, runs } = facts;
    shell = newShell();
    facts = { ...facts, inbox: null, runs: null };
    tick(10);
    expect(shell.frames).toHaveLength(0);
    facts = { ...facts, inbox };
    tick(10);
    facts = { ...facts, runs };
    tick(10);
    expect(shown()).toContain("▶ Gate  Run a");
    expect(shown()).not.toContain("New:");
  });

  it("draws the map again only when the picture changes", () => {
    given("map", [ask("a")], [run("a", 2, "asking"), run("b", 4)]);
    const keys = () => shellPage(shell, facts).boxes.flatMap((box) => (box.image ? [box.image.key] : []));
    const first = keys();
    tick(5000);
    expect(keys()).toEqual(first);
    swipe();
    expect(keys()).not.toEqual(first);
    for (const box of shellPage(shell, facts).boxes) if (box.image) expect(box.image.data).toHaveLength(box.w * box.h);
  });

});
