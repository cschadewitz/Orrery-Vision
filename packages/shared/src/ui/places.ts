import { LINE_HEIGHT } from "../pages.js";
import { formatElapsed, oneLine } from "../text.js";
import type { Input } from "../input.js";
import { MOOT_DIRECTIONS } from "../moot.js";
import { askOf, checkMark, checkText, currentStep, mootDirection, moving, needs, phaseText, progress, pulls, runAge, runs, stepMark, stepNote, stepsOf, waitingItems, wrapIndex } from "./data.js";
import { clip, cursorRows, fit, header, hint, INNER, page, text, windowStart } from "./draw.js";
import type { Box, MootStyle, OrreryStyle, Route, Step, Surface, World } from "./screen.js";

/** The screens every direction shares: Places, Runs, Pull requests, and Change screens. */

const ROWS = 7;
const TOP = 46;
const LIST_H = ROWS * LINE_HEIGHT + 2;
const OPEN = "Tap to open      Double-tap: back";
const BACK = "Double-tap: back";

/** Two columns that scroll together. The arrow is in the left one. */
function columns(rows: readonly (readonly [string, string])[], focus: number, split: number): Box[] {
  const left = cursorRows(rows.map((row) => row[0]), focus, split - 8);
  const side = rows.slice(left.from, left.from + ROWS).map((row) => fit(row[1], INNER - split));
  return [
    text("rows", TOP, left.text, { w: split, h: LIST_H }),
    text("side", TOP, side.join("\n"), { x: 8 + split, w: INNER - split, h: LIST_H, level: 2 }),
  ];
}

interface Pick {
  /** Kept by id, so new data never moves the arrow to another row. */
  id?: string;
  index: number;
}

/** Shared behaviour of a plain list: swipe moves, tap opens, double-tap goes back. */
function list<T>(items: (world: World) => T[], idOf: (item: T) => string, open: (item: T, world: World) => Step<Pick>, draw: (items: T[], focus: number, world: World) => Box[]): Surface<Pick> {
  const at = (state: Pick, all: T[]) => {
    const found = all.findIndex((item) => idOf(item) === state.id);
    return found >= 0 ? found : Math.min(state.index, Math.max(0, all.length - 1));
  };
  return {
    start(world, id) {
      const all = items(world);
      const index = Math.max(0, all.findIndex((item) => idOf(item) === id));
      const item = all[index];
      return { index, id: item && idOf(item) };
    },
    input(state, input, world) {
      const all = items(world);
      const index = at(state, all);
      if (input.action.do === "back") return { state, leave: true };
      if (input.action.do === "move") {
        const next = wrapIndex(index + (input.action.dir === "down" ? 1 : -1), all.length);
        const item = all[next];
        return { state: { index: next, id: item && idOf(item) } };
      }
      const item = all[index];
      if (input.action.do !== "select" || !item) return { state };
      return { ...open(item, world), state: { index, id: idOf(item) } };
    },
    page(state, world) {
      const all = items(world);
      return page(...draw(all, at(state, all), world));
    },
  };
}

const opens = (route: Route): Step<Pick> => ({ state: { index: 0 }, open: route });

interface Place {
  id: string;
  label: string;
  note: string;
  step: Step<Pick>;
}

function placeRows(world: World): Place[] {
  const all = runs(world);
  const failing = pulls(world).filter((pull) => pull.ci === "failing").length;
  const open = pulls(world).length;
  const moot = mootDirection(world);
  // A direction may give one row for all its messages, so count the messages.
  const mootWaiting = world.moot?.asks.length ?? 0;
  return [
    { id: "runs", label: "Runs", note: world.runs?.ok === false ? "not available" : `${all.length} active`, step: opens({ to: "runs" }) },
    {
      id: "pulls",
      label: "Pull requests",
      note: world.inbox?.github.ok === false ? "not available" : failing ? `${failing} failing, ${open} open` : `${open} open`,
      step: opens({ to: "pulls" }),
    },
    ...(moot ? [{ id: "moot", label: "Moot", note: mootWaiting ? `${mootWaiting} waiting on you` : "nothing waiting", step: opens({ to: "moot" }) }] : []),
    { id: "screens", label: "Change screens", note: "Pick another layout", step: opens({ to: "screens" }) },
    { id: "mic", label: "Mic test", note: "Glasses and phone microphones", step: { state: { index: 0 }, leave: true, effects: [{ type: "micTest" }] } },
    { id: "home", label: "Waiting on you", note: needs(waitingItems(world).length), step: { state: { index: 0 }, leave: true } },
  ];
}

export const placesScreen = list<Place>(
  placeRows,
  (place) => place.id,
  (place) => place.step,
  (all, focus, world) => [...header("Places", "", world), ...columns(all.map((place) => [place.label, place.note] as const), focus, 220), hint(OPEN)],
);

export const runsScreen = list(
  runs,
  (run) => run.id,
  (run) => opens({ to: "run", id: run.id }),
  (all, focus, world) => {
    const asking = all.length - moving(world).length;
    const status = all.length === 0 ? "" : `${moving(world).length} moving${asking ? `, ${asking} stopped` : ""}`;
    if (all.length === 0) {
      return [...header("Runs", status, world), text("rows", TOP, world.runs?.ok === false ? "Orrery did not send its runs." : "No active runs.", { level: 2 }), hint(BACK)];
    }
    const rows = all.map((run) => [run.name, progress(run, world, INNER - 200)] as const);
    return [...header("Runs", status, world), ...columns(rows, focus, 200), hint(OPEN)];
  },
);

export const pullsScreen = list(
  pulls,
  (pull) => pull.id,
  (pull) => opens({ to: "pull", id: pull.id }),
  (all, focus, world) => {
    const failing = all.filter((pull) => pull.ci === "failing").length;
    if (all.length === 0) {
      return [...header("Pull requests", "", world), text("rows", TOP, world.inbox?.github.ok === false ? "GitHub did not answer the bridge." : "No open pull requests.", { level: 2 }), hint(BACK)];
    }
    const rows = all.map((pull) => [`#${pull.number}  ${oneLine(pull.title)}`, `${checkMark(pull.ci)}  ${checkText(pull)}`] as const);
    return [...header("Pull requests", failing ? `${failing} failing` : `${all.length} open`, world), ...columns(rows, focus, 340), hint(OPEN)];
  },
);

interface Reading {
  id: string;
  title: string;
  top: number;
}

/** Swipes scroll a detail that is taller than the canvas. */
function scrolled(state: Reading, input: Input, count: number): Step<Reading> {
  if (input.action.do === "back") return { state, leave: true };
  if (input.action.do !== "move") return { state };
  const last = Math.max(0, count - ROWS);
  const top = Math.min(state.top, last) + (input.action.dir === "down" ? 1 : -1);
  return { state: { ...state, top: Math.max(0, Math.min(last, top)) } };
}

export const runScreen: Surface<Reading> = {
  start(world, id = "") {
    const run = runs(world).find((item) => item.id === id);
    const count = run?.steps?.length ?? 0;
    return { id, title: run?.name ?? "", top: windowStart(count, (run && currentStep(run)?.index) ?? 0, ROWS) };
  },
  input(state, input, world) {
    const run = runs(world).find((item) => item.id === state.id);
    const ask = run && askOf(world, run.id);
    if (input.action.do === "select" && ask) return { state, open: { to: "gate", id: ask.id } };
    return scrolled(state, input, run?.steps?.length ?? 0);
  },
  page(state, world) {
    const run = runs(world).find((item) => item.id === state.id);
    if (!run) return page(...header(state.title || "Run", "", world), text("steps", TOP, "This run is no longer active.", { level: 2 }), hint(BACK));
    const foot = hint(askOf(world, run.id) ? "Tap to answer      Double-tap: back" : BACK);
    const steps = stepsOf(run, world);
    if (steps.length === 0) {
      const lines = [phaseText(run, world), run.agentId ? oneLine(run.agentId) : "", run.waitingOn ? `Waiting on ${oneLine(run.waitingOn).replace(/-/g, " ")}` : ""];
      return page(...header(run.name, runAge(run, world), world), text("steps", TOP, lines.filter(Boolean).join("\n"), { h: LIST_H }), foot);
    }
    const from = Math.min(state.top, Math.max(0, steps.length - ROWS));
    const shown = steps.slice(from, from + ROWS);
    return page(
      ...header(run.name, runAge(run, world), world),
      text("steps", TOP, shown.map((step) => fit(`${stepMark(step.state)}  ${step.label}`, 210)).join("\n"), { w: 220, h: LIST_H }),
      text("notes", TOP, shown.map((step) => fit(stepNote(step, world), INNER - 220) || " ").join("\n"), { x: 228, w: INNER - 220, h: LIST_H, level: 2 }),
      foot,
    );
  },
};

const CHECK_ROWS = 4;

export const pullScreen: Surface<Reading> = {
  start(world, id = "") {
    return { id, title: pulls(world).find((pull) => pull.id === id)?.title ?? "", top: 0 };
  },
  input(state, input, world) {
    const checks = pulls(world).find((item) => item.id === state.id)?.checks ?? [];
    return scrolled(state, input, checks.length + ROWS - CHECK_ROWS);
  },
  page(state, world) {
    const pull = pulls(world).find((item) => item.id === state.id);
    if (!pull) return page(...header("Pull request", "", world), text("name", TOP, `${oneLine(state.title)}\nThis one is no longer open.`, { level: 2 }), hint(BACK));
    const checks = pull.checks ?? [];
    const from = Math.min(state.top, Math.max(0, checks.length - CHECK_ROWS));
    const shown = checks.slice(from, from + CHECK_ROWS);
    const took = (ms: number | undefined) => (ms === undefined ? "" : ` in ${ms < 60_000 ? `${Math.round(ms / 1000)}s` : formatElapsed(ms, "coarse")}`);
    const notes = shown.map((check) => (check.status === "passing" ? `passed${took(check.tookMs)}` : check.status === "failing" ? `failed${took(check.tookMs)}` : check.status === "pending" ? "running" : "no result"));
    const left = checks.length - from - shown.length;
    const updated = formatElapsed(Math.max(0, world.now - Date.parse(pull.updatedAt)), "coarse");
    return page(
      ...header(`#${pull.number}  ${pull.repo.split("/").pop() ?? pull.repo}`, `${updated} ago`, world),
      text("name", 36, clip(pull.title, INNER, 2), { h: 2 * LINE_HEIGHT + 2 }),
      text("checks", 104, shown.length ? shown.map((check) => fit(`${checkMark(check.status)}  ${check.name}`, 270)).join("\n") : `${checkMark(pull.ci)}  ${checkText(pull)}`, { w: 280, h: CHECK_ROWS * LINE_HEIGHT + 2 }),
      text("notes", 104, notes.join("\n"), { x: 288, w: INNER - 280, h: CHECK_ROWS * LINE_HEIGHT + 2, level: 2 }),
      text("readonly", 224, left > 0 ? `${left} more below.` : "GitHub is read only here.", { h: LINE_HEIGHT + 2, level: 2 }),
      hint(BACK),
    );
  },
};

export const ORRERY_LABELS: readonly { id: OrreryStyle; label: string }[] = [
  { id: "next-up", label: "Next up" },
  { id: "board", label: "Board" },
  { id: "edge", label: "Edge line" },
  { id: "map", label: "Orrery map" },
  { id: "classic", label: "Classic" },
];

type Choice = { id: string; label: string; group: "orrery"; value: OrreryStyle } | { id: string; label: string; group: "moot"; value: MootStyle };

const choices = (): Choice[] => [
  ...ORRERY_LABELS.map((entry): Choice => ({ id: `orrery:${entry.id}`, label: entry.label, group: "orrery", value: entry.id })),
  ...MOOT_DIRECTIONS.map((entry): Choice => ({ id: `moot:${entry.id}`, label: entry.label, group: "moot", value: entry.id })),
];

/** Pick a layout. The arrow runs down the Orrery column, then the Moot one. */
export const screensScreen = list<Choice>(
  choices,
  (choice) => choice.id,
  (choice, world) => ({
    state: { index: 0 },
    receipt: `Now using ${choice.label}.`,
    effects: [{ type: "styles", styles: choice.group === "orrery" ? { ...world.styles, orrery: choice.value } : { ...world.styles, moot: choice.value } }],
  }),
  (all, focus, world) => {
    const column = (group: Choice["group"]) => {
      const first = all.findIndex((choice) => choice.group === group);
      const rows = all.filter((choice) => choice.group === group).map((choice) => `${choice.label}${world.styles[group] === choice.value ? "  (on)" : ""}`);
      return first < 0 ? " " : cursorRows(rows, focus - first, 264).text;
    };
    return [
      text("title", 0, "Orrery", { w: 272, h: LINE_HEIGHT + 2 }),
      ...(all.some((choice) => choice.group === "moot") ? [text("moottitle", 0, "Moot", { x: 296, w: 80, h: LINE_HEIGHT + 2 })] : []),
      text("orrery", TOP, column("orrery"), { w: 272, h: LIST_H }),
      text("moot", TOP, column("moot"), { x: 296, w: 272, h: LIST_H }),
      hint("Tap to use      Double-tap: back"),
    ];
  },
);
