import type { Input, Shortcut } from "../input.js";
import { board } from "./board.js";
import { TIMING } from "./confirm.js";
import { mootDirection, waitingItems } from "./data.js";
import { text } from "./draw.js";
import { edge } from "./edge.js";
import { gateScreen } from "./gate.js";
import { orreryMap } from "./map.js";
import { nextUp } from "./next-up.js";
import { placesScreen, pullScreen, pullsScreen, runScreen, runsScreen, screensScreen } from "./places.js";
import type { OrreryDirection, Page, Result, Route, Step, Styles, Surface, UiEffect, World } from "./screen.js";

export const ORRERY_DIRECTIONS: readonly OrreryDirection[] = [nextUp, board, edge, orreryMap];

export const DEFAULT_STYLES: Styles = { orrery: "next-up", moot: "ask-cards" };

const ORRERY_STYLES = ["classic", "next-up", "board", "edge", "map"] as const;
const MOOT_STYLES = ["ask-cards", "one-inbox", "mailbox", "by-agent"] as const;

/** Stored or typed names, checked. Anything unknown keeps the fallback. */
export function readStyles(orrery: string | null | undefined, moot: string | null | undefined, fallback: Styles = DEFAULT_STYLES): Styles {
  return {
    orrery: ORRERY_STYLES.find((id) => id === orrery) ?? fallback.orrery,
    moot: MOOT_STYLES.find((id) => id === moot) ?? fallback.moot,
  };
}

interface Frame {
  /** Never reused, so a late timer or result cannot reach the wrong screen. */
  id: number;
  route: Route;
  state: unknown;
}

/** The stack of open screens, and the few things that outlive one screen. */
export interface Shell {
  frames: Frame[];
  nextId: number;
  receipt?: string;
  shownAt?: number;
  /** Taps before this are strays from the one that sent something. */
  quietUntil: number;
  /** What was waiting at the last look, and whether Moot had been read by then. */
  known?: { keys: string[]; moot: boolean };
  arrived?: { key: string; text: string; until: number };
}

/** An effect with the frame that asked for it. */
export interface ShellEffect {
  frame: number;
  effect: UiEffect;
}

export interface ShellStep {
  shell: Shell;
  effects: ShellEffect[];
}

const ARRIVED_MS = 10_000;

export const newShell = (): Shell => ({ frames: [], nextId: 1, quietUntil: 0 });

/** What the app knows. The shell adds the rest of `World`. */
export type Facts = Omit<World, "receipt" | "shownAt" | "arrived" | "arrivedKey">;

function worldOf(shell: Shell, facts: Facts): World {
  return { ...facts, receipt: shell.receipt, shownAt: shell.shownAt, arrived: facts.now < (shell.arrived?.until ?? 0) ? shell.arrived?.text : undefined, arrivedKey: shell.arrived?.key };
}

/** In Classic only the screens opened over it belong to the shell. */
export function shellShows(shell: Shell, styles: Styles): boolean {
  return styles.orrery !== "classic" || shell.frames.length > 1;
}

const nothing: Surface<null> = {
  start: () => null,
  input: (state) => ({ state }),
  page: () => ({ boxes: [text("main", 0, " ", { h: 288, capture: true })] }),
};

function surfaceFor(route: Route, world: World): Surface<any> {
  const direction = ORRERY_DIRECTIONS.find((entry) => entry.id === world.styles.orrery);
  switch (route.to) {
    case "home":
      return direction?.home ?? nothing;
    case "gate":
      return direction?.gate ?? gateScreen;
    case "places":
      return placesScreen;
    case "runs":
      return runsScreen;
    case "run":
      return runScreen;
    case "pulls":
      return pullsScreen;
    case "pull":
      return pullScreen;
    case "moot":
      return mootDirection(world)?.surface ?? nothing;
    case "screens":
      return screensScreen;
  }
}

function push(shell: Shell, route: Route, world: World): Shell {
  const focus = "id" in route ? route.id : route.to === "moot" ? route.focus : undefined;
  const frame = { id: shell.nextId, route, state: surfaceFor(route, world).start(world, focus) };
  return { ...shell, frames: [...shell.frames, frame], nextId: shell.nextId + 1, shownAt: undefined };
}

function home(shell: Shell, world: World): Shell {
  return push({ ...shell, frames: [] }, { to: "home" }, world);
}

/** Apply what one screen returned. */
function apply(shell: Shell, frame: Frame, step: Step<unknown>, facts: Facts): ShellStep {
  const at = shell.frames.findIndex((entry) => entry.id === frame.id);
  let next: Shell = { ...shell, frames: shell.frames.map((entry) => (entry.id === frame.id ? { ...entry, state: step.state } : entry)) };
  const effects = (step.effects ?? []).map((effect) => ({ frame: frame.id, effect }));
  if (step.receipt) next = { ...next, receipt: step.receipt };

  const styled = step.effects?.find((effect) => effect.type === "styles");
  if (styled?.type === "styles") {
    // Show the new layout right away.
    const world = worldOf(next, { ...facts, styles: styled.styles });
    next = home(next, world);
    if (styled.styles.moot !== facts.styles.moot) next = push(next, { to: "moot" }, world);
    return { shell: next, effects };
  }
  if (step.leave) {
    if (at === 0 && !step.open) return { shell: next, effects: [...effects, { frame: frame.id, effect: { type: "exit" } }] };
    next = { ...next, frames: next.frames.slice(0, at), shownAt: undefined };
  }
  if (step.open) next = push(next, step.open, worldOf(next, facts));
  return { shell: next, effects };
}

export function shellInput(shell: Shell, input: Input, facts: Facts, frameId?: number): ShellStep {
  if (!facts.inbox || !facts.runs) {
    const type = input.action.do === "back" ? "exit" : input.action.do === "select" ? "refresh" : undefined;
    return { shell, effects: type ? [{ frame: 0, effect: { type } }] : [] };
  }
  let current = shell.frames.length ? shell : home(shell, worldOf(shell, facts));
  const frame = current.frames.at(-1);
  if (!frame) return { shell: current, effects: [] };
  const action = input.action;

  if (action.do === "timer") {
    // The person has left the screen that asked for this.
    if (frameId !== undefined && frame.id !== frameId) return { shell: current, effects: [] };
    const world = worldOf(current, facts);
    return apply(current, frame, surfaceFor(frame.route, world).input(frame.state, input, world), facts);
  }
  if (action.do === "select") {
    // A tap counts only for a screen the person has seen.
    if (current.shownAt === undefined || input.at < current.shownAt || input.at < current.quietUntil) return { shell: current, effects: [] };
  }
  if (action.do === "shortcut") return shortcut({ ...current, receipt: undefined }, action.id, facts);

  const world = worldOf(current, facts);
  const step = surfaceFor(frame.route, world).input(frame.state, input, world);
  if (action.do !== "pause") current = { ...current, receipt: undefined };
  const done = apply({ ...current, shownAt: undefined }, frame, step, facts);
  if (action.do === "pause") done.effects.push({ frame: frame.id, effect: { type: "refresh" } });
  return done;
}

function shortcut(shell: Shell, id: Shortcut, facts: Facts): ShellStep {
  const world = worldOf(shell, facts);
  const root = () => home(shell, world);
  switch (id) {
    case "refresh":
      return { shell, effects: [{ frame: 0, effect: { type: "refresh" } }] };
    case "screens":
      return { shell: push(root(), { to: "screens" }, world), effects: [] };
    case "orrery":
      return { shell: root(), effects: [] };
    case "moot":
      return { shell: mootDirection(world) ? push(root(), { to: "moot" }, world) : { ...root(), receipt: "Moot is not set up here." }, effects: [] };
    case "next-waiting": {
      const all = waitingItems(world);
      const open = shell.frames.at(-1)?.route;
      const at = all.findIndex((item) => JSON.stringify(item.open) === JSON.stringify(open));
      const next = all[(at + 1) % Math.max(1, all.length)];
      return { shell: next ? push(root(), next.open, world) : { ...root(), receipt: "Nothing needs you." }, effects: [] };
    }
  }
}

/** Runs when data arrives and once a second. */
export function shellUpdate(shell: Shell, facts: Facts): ShellStep {
  // Wait for both, or the arrow would start on whatever happened to load first.
  if (!facts.inbox || !facts.runs) return { shell, effects: [] };
  let next = shell.frames.length ? shell : home(shell, worldOf(shell, facts));
  const effects: ShellEffect[] = [];
  next = notice(next, facts);
  // Top first, so a closed ask is off the stack before the home below it is looked at.
  for (const frame of [...next.frames].reverse()) {
    const world = worldOf(next, facts);
    const step = surfaceFor(frame.route, world).update?.(frame.state, world);
    if (!step) continue;
    const top = next.frames.at(-1)?.id === frame.id;
    // A screen lower down may keep itself up to date, but not open or close anything.
    const done = apply(next, frame, top ? step : { state: step.state }, facts);
    next = step.leave && top ? { ...done.shell, quietUntil: facts.now + TIMING.quietMs } : done.shell;
    effects.push(...done.effects);
  }
  return { shell: next, effects };
}

function notice(shell: Shell, facts: Facts): Shell {
  if (!facts.inbox) return shell;
  const all = waitingItems(worldOf(shell, facts));
  const known = shell.known;
  // Messages that were there when Moot was first read are not news.
  const fresh = known && all.find((item) => !known.keys.includes(item.key) && (item.source === "orrery" || known.moot));
  const arrived = fresh ? { key: fresh.key, text: `New: ${fresh.title}`, until: facts.now + ARRIVED_MS } : shell.arrived;
  return { ...shell, known: { keys: all.map((item) => item.key), moot: facts.moot !== null }, arrived };
}

/** The bridge answered. The screen that sent it may be gone, and then the home says what happened. */
export function shellResult(shell: Shell, frameId: number, result: Result, facts: Facts): ShellStep {
  const frame = shell.frames.find((entry) => entry.id === frameId);
  const world = worldOf(shell, facts);
  const surface = frame && surfaceFor(frame.route, world);
  if (!frame || !surface?.result) {
    const receipt = result.ok ? ["Answered.", result.detail].filter(Boolean).join(" ") : `Not sent. ${result.detail ?? ""}`.trim();
    return { shell: { ...shell, receipt }, effects: [] };
  }
  const step = surface.result(frame.state, result, world);
  const done = apply(shell, frame, step, facts);
  return { ...done, shell: { ...done.shell, quietUntil: step.leave ? facts.now + TIMING.quietMs : done.shell.quietUntil } };
}

export function shellPage(shell: Shell, facts: Facts): Page {
  const world = worldOf(shell, facts);
  const frame = shell.frames.at(-1);
  const drawn = frame ? surfaceFor(frame.route, world).page(frame.state, world) : { boxes: [text("main", 0, facts.online ? "Orrery Vision\nReading what needs you." : "The bridge is not answering.\nTap to retry.", { h: 288, capture: true })] };
  if (drawn.boxes.some((box) => box.capture)) return drawn;
  const first = drawn.boxes.findIndex((box) => box.kind !== "image");
  return { boxes: drawn.boxes.map((box, index) => (index === first ? { ...box, capture: true } : box)) };
}

/** Call when a paint has finished. Only the first one after an input counts. */
export function shellShown(shell: Shell, at: number): Shell {
  return shell.shownAt === undefined ? { ...shell, shownAt: at } : shell;
}
