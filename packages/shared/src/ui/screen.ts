import type { Input } from "../input.js";
import type { MootCommand, MootSnapshot } from "../moot.js";
import type { InboxSnapshot, RunsSnapshot } from "../protocol.js";

/** Text brightness on the glasses. 4 is the brightest. */
export type Level = 1 | 2 | 3 | 4;

export interface GrayImage {
  width: number;
  height: number;
  /** One byte per pixel. */
  data: Uint8Array;
  /** Changes when the picture does, so an unchanged picture is never sent again. */
  key: string;
}

/**
 * One container on the 576 by 288 canvas. Give each box a stable `name` (16 characters at most).
 * The painter compares geometry by itself: if only `text`, `level` or `image` changed it updates in
 * place, which does not flicker. So show focus with the arrow from `cursorRows`, never by moving a
 * border.
 */
export interface Box {
  name: string;
  kind: "text" | "list" | "image";
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  level?: Level;
  items?: string[];
  image?: GrayImage;
  border?: number;
  radius?: number;
  pad?: number;
  /** Exactly one text or list box per page. The shell picks the first text box when none is marked. */
  capture?: boolean;
}

export interface Page {
  boxes: Box[];
}

export type OrreryStyle = "classic" | "next-up" | "board" | "edge" | "map";
export type MootStyle = "ask-cards" | "one-inbox" | "mailbox" | "by-agent";

export interface Styles {
  orrery: OrreryStyle;
  moot: MootStyle;
}

/** Everything a screen may read. Screens never fetch. */
export interface World {
  now: number;
  inbox: InboxSnapshot | null;
  runs: RunsSnapshot | null;
  moot: MootSnapshot | null;
  /** False while the bridge is unreachable. Nothing may be sent then. */
  online: boolean;
  /** When the bridge was last heard from. */
  lastSeen: number;
  styles: Styles;
  /** One line about what was just sent. The home shows it until the next input. */
  receipt?: string;
  /** When the current screen finished drawing. Undefined until it has. */
  shownAt?: number;
  /** Set for a while after a new ask arrives, for the corner notice. */
  arrived?: string;
  /** The `key` of the item that arrived last. It stays set. */
  arrivedKey?: string;
}

/** Where a screen can send the person. The shell keeps the stack. */
export type Route =
  | { to: "home" }
  | { to: "places" }
  | { to: "gate"; id: string }
  | { to: "runs" }
  | { to: "run"; id: string }
  | { to: "pulls" }
  | { to: "pull"; id: string }
  /** `focus` is a message or thread id that the Moot direction understands. */
  | { to: "moot"; focus?: string }
  | { to: "screens" };

export type UiEffect =
  | { type: "answer"; requestId: string; runId: string; optionId: string }
  | { type: "moot"; command: MootCommand }
  | { type: "refresh" }
  | { type: "exit" }
  | { type: "micTest" }
  | { type: "styles"; styles: Styles }
  /** Comes back to the same screen as a `timer` action, unless the person has left it. */
  | { type: "timer"; token: string; ms: number };

export interface Step<S> {
  state: S;
  /** Close this screen and go back one. */
  leave?: boolean;
  /** Open another screen on top of this one. With `leave`, replace this one. */
  open?: Route;
  effects?: UiEffect[];
  /** Shown on the home after `leave`. */
  receipt?: string;
}

export interface Result {
  of: "answer" | "moot";
  ok: boolean;
  detail?: string;
}

/**
 * A screen, or a small family of screens that keep their own place. All functions are pure.
 * On `back` at its first level a surface returns `leave: true`. The shell does the rest.
 */
export interface Surface<S = unknown> {
  start(world: World, focus?: string): S;
  input(state: S, input: Input, world: World): Step<S>;
  page(state: S, world: World): Page;
  /** Runs when data arrives and once a second. Use it to expire an armed choice. */
  update?(state: S, world: World): Step<S>;
  /** The outcome of an `answer` or `moot` effect this surface sent. */
  result?(state: S, result: Result, world: World): Step<S>;
}

/** Something that waits for the person, from either system. */
export interface Waiting {
  /** Unique across both systems, for example `orrery:req-1` or `moot:msg-1`. */
  key: string;
  source: "orrery" | "moot";
  /** Short kind, for example "Ask", "Gate", "Question", "Moot". */
  tag: string;
  /** The run or thread. */
  title: string;
  question: string;
  detail?: string;
  /** Milliseconds waited when the snapshot was taken. */
  waitingMs: number;
  /** An agent is stopped until this is answered. These sort first. */
  urgent: boolean;
  open: Route;
}

export interface OrreryDirection {
  id: OrreryStyle;
  label: string;
  home: Surface<any>;
  /** The screen that answers a gate, when this direction draws its own. */
  gate?: Surface<any>;
}

export interface MootDirection {
  id: MootStyle;
  label: string;
  surface: Surface<any>;
  /** What this direction puts on the shared home. */
  waiting(world: World): Waiting[];
}
