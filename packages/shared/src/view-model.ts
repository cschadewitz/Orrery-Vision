import { initialMic, micHint, micStory, type MicTestState } from "./audio.js";
import { interpretHubEvent, type Gesture, type HubEventLike } from "./events.js";
import { visibleOptions } from "./options.js";
import {
  bodyInner,
  chipLabel,
  choiceInnerWidth,
  composePages,
  MAX_CHOICES,
  rowLabel,
} from "./pages.js";
import type { GateOptionView, InboxItem, InboxSnapshot, OrreryInboxItem, RunProgressItem, RunsSnapshot } from "./protocol.js";
import { clampChars, formatElapsed, glassesText, oneLine } from "./text.js";

export const LIST_ITEM_MAX = 64;
export const LIST_MAX = 20;
/** An armed gate choice is dropped after this long, so a later stray tap cannot send it. */
export const ARM_EXPIRES_MS = 8000;

export interface ChoiceChip {
  id: string;
  label: string;
  focused: boolean;
}

export type Screen =
  | { name: "booting" }
  | { name: "pair" }
  | { name: "landing" }
  | { name: "inbox" }
  | { name: "gate"; id: string }
  | { name: "pr"; id: string }
  | { name: "runs" }
  | { name: "run"; id: string }
  | { name: "message"; message: string; retry: boolean }
  | { name: "mictest" };

export interface Model {
  paired: boolean;
  screen: Screen;
  stack: Screen[];
  inbox: InboxSnapshot | null;
  runs: RunsSnapshot | null;
  pendingOptionId?: string;
  /** When `pendingOptionId` was armed. */
  armedAt?: number;
  /** Highlighted choice on a gate. Swipe moves this. It is not a firmware list index. */
  optionFocus: number;
  /** Body page when the story is taller than the text container. */
  pageIndex: number;
  status?: string;
  busy: boolean;
  now: number;
  pairCode?: string;
  mic: MicTestState;
}

export type Effect =
  | { type: "exit" }
  | { type: "refresh" }
  | { type: "startPair" }
  | { type: "retry" }
  | { type: "answer"; requestId: string; runId: string; optionId: string }
  | { type: "micToggle" }
  | { type: "micSwitch" }
  | { type: "micStop" };

export type ModelEvent =
  | Gesture
  | { type: "inbox"; snapshot: InboxSnapshot }
  | { type: "runs"; snapshot: RunsSnapshot }
  | { type: "paired" }
  | { type: "unpaired" }
  | { type: "pairCode"; code: string }
  | { type: "answerResult"; ok: boolean; detail?: string }
  | { type: "clock"; now: number }
  | { type: "connectionError"; message: string }
  | { type: "openMicTest" }
  | { type: "micUpdate"; mic: MicTestState };

export interface Reduction {
  model: Model;
  effects: Effect[];
}

export interface PageModel {
  root: boolean;
  /** Changes when the container structure or list contents change. Header copy can change without it. */
  rebuildKey: string;
  variant: "menu" | "choices" | "text";
  text: string;
  listItems: string[] | null;
  selectable: boolean[];
  /** Side-by-side actions. Null on menus and read-only pages. */
  choices: ChoiceChip[] | null;
  pageCount: number;
  pageIndex: number;
}

export function initialModel(now: number): Model {
  return {
    paired: false,
    screen: { name: "booting" },
    stack: [],
    inbox: null,
    runs: null,
    optionFocus: 0,
    pageIndex: 0,
    busy: false,
    now,
    mic: initialMic(),
  };
}

export function reduce(model: Model, event: ModelEvent): Reduction {
  switch (event.type) {
    case "doubleTap":
      if (model.stack.length === 0) return { model, effects: [{ type: "exit" }] };
      return {
        model: { ...pop(model), status: undefined },
        effects: model.screen.name === "mictest" ? [{ type: "micStop" }] : [],
      };
    case "foreground": {
      const next = model.busy || !model.pendingOptionId ? model : disarm(model);
      return { model: next, effects: model.paired ? [{ type: "refresh" }] : [] };
    }
    case "longPress":
      if (model.paired) return { model, effects: [{ type: "refresh" }] };
      if (model.screen.name === "pair") return { model, effects: [{ type: "startPair" }] };
      return { model, effects: [] };
    case "tap":
      if (model.screen.name === "mictest") return { model, effects: [{ type: "micToggle" }] };
      if (model.screen.name === "message" && model.screen.retry) {
        return {
          model: { ...model, screen: { name: "booting" }, status: undefined, busy: false },
          effects: [{ type: "retry" }],
        };
      }
      return tapChoice(model, event.at ?? model.now);
    case "scroll":
      if (model.screen.name === "mictest") return { model, effects: [{ type: "micSwitch" }] };
      return scroll(model, event.direction);
    case "listSelect":
      return select(model, event.index);
    case "inbox":
      return applyInbox(model, event.snapshot);
    case "runs":
      return { model: { ...model, runs: event.snapshot }, effects: [] };
    case "paired":
      if (model.screen.name === "booting" || model.screen.name === "pair" || model.screen.name === "message") {
        return {
          model: {
            ...model,
            paired: true,
            screen: { name: "landing" },
            stack: [],
            pairCode: undefined,
            status: undefined,
            busy: false,
          },
          effects: [],
        };
      }
      return { model: { ...model, paired: true }, effects: [] };
    case "unpaired":
      if (model.screen.name === "pair" && model.pairCode) {
        return { model: { ...model, paired: false }, effects: [] };
      }
      return {
        model: {
          ...model,
          paired: false,
          screen: { name: "pair" },
          stack: [],
          pairCode: undefined,
          pendingOptionId: undefined,
          busy: false,
          status: undefined,
        },
        effects: [{ type: "startPair" }],
      };
    case "pairCode":
      return { model: { ...model, screen: { name: "pair" }, pairCode: event.code, stack: [] }, effects: [] };
    case "answerResult": {
      if (!event.ok) {
        return {
          model: { ...model, busy: false, pendingOptionId: undefined, status: event.detail ?? "Answer failed" },
          effects: [],
        };
      }
      const after = model.screen.name === "gate" ? pop(model) : model;
      return {
        model: { ...after, busy: false, pendingOptionId: undefined, status: event.detail ? `Answered. ${event.detail}` : "Answered" },
        effects: [{ type: "refresh" }],
      };
    }
    case "clock":
      return { model: expireArmed({ ...model, now: event.now }), effects: [] };
    case "openMicTest":
      if (!model.paired || model.screen.name === "mictest") return { model, effects: [] };
      return go(model, { name: "mictest" });
    case "micUpdate":
      return { model: { ...model, mic: event.mic }, effects: [] };
    case "connectionError":
      if (!model.paired || model.screen.name === "booting") {
        return {
          model: {
            ...model,
            screen: { name: "message", message: event.message, retry: true },
            stack: [],
            busy: false,
          },
          effects: [],
        };
      }
      return { model: { ...model, status: event.message, busy: false }, effects: [] };
    default:
      return { model, effects: [] };
  }
}

export function pageFor(model: Model): PageModel {
  const root = model.stack.length === 0;
  switch (model.screen.name) {
    case "booting":
      return textPage(model, root, "boot", "Orrery Vision\nConnecting to the bridge.", "Double-tap exits.");
    case "pair":
      return textPage(model, root, "pair", pairStory(model), model.status ?? "Double-tap exits.");
    case "message":
      return textPage(
        model,
        root,
        `message:${model.screen.message}`,
        model.screen.message,
        join(model.screen.retry ? "Tap to retry." : "", root ? "Double-tap exits." : "Double-tap back."),
      );
    case "landing":
      return menuPage(root, "landing", landingText(model), ["Inbox", "Agent runs", "Mic test"], [true, true, true]);
    case "inbox":
      return listPage(root, "menu", inboxText(model), inboxEntries(model.inbox));
    case "runs":
      return listPage(root, "menu", runsText(model), runEntries(model.runs));
    case "gate":
      return gatePage(model, root);
    case "pr":
      return textPage(model, root, `pr:${model.screen.id}:${prOf(model)?.ci ?? ""}`, prStory(model), "Read only. Double-tap back.");
    case "run":
      return textPage(model, root, `run:${model.screen.id}:${runOf(model)?.phase ?? ""}`, runStory(model), "Double-tap back.");
    case "mictest":
      return textPage(model, root, "mictest", micStory(model.mic, model.now), micHint(model.mic));
    default:
      return textPage(model, root, "boot", "Orrery Vision\nConnecting to the bridge.", "Double-tap exits.");
  }
}

export function gestureEvent(event: HubEventLike, at: number): ModelEvent | null {
  const gesture = interpretHubEvent(event);
  return gesture?.type === "tap" ? { ...gesture, at } : gesture;
}

function select(model: Model, index: number): Reduction {
  if (model.busy) return { model, effects: [] };
  const page = pageFor(model);
  if (!page.listItems || !page.selectable[index]) return { model, effects: [] };

  if (model.screen.name === "landing") {
    if (index === 0) return go(model, { name: "inbox" });
    if (index === 1) return go(model, { name: "runs" });
    if (index === 2) return go(model, { name: "mictest" });
    return { model, effects: [] };
  }

  if (model.screen.name === "inbox") {
    const item = model.inbox?.items[index];
    if (!item) return { model, effects: [] };
    if (item.kind === "github") return go(model, { name: "pr", id: item.id });
    return go(model, { name: "gate", id: item.id });
  }

  if (model.screen.name === "runs") {
    const run = model.runs?.runs[index];
    if (!run) return { model, effects: [] };
    return go(model, { name: "run", id: run.id });
  }

  return { model, effects: [] };
}

/** Timers can freeze while the phone is locked, so the tap's own time decides, not the last clock tick. */
function armExpired(model: Model, at: number): boolean {
  if (model.armedAt === undefined) return true;
  const age = at - model.armedAt;
  return age < 0 || age >= ARM_EXPIRES_MS;
}

function disarm(model: Model, status?: string): Model {
  return { ...model, pendingOptionId: undefined, armedAt: undefined, status };
}

function expireArmed(model: Model): Model {
  if (model.busy || !model.pendingOptionId || !armExpired(model, model.now)) return model;
  return disarm(model, "Timed out. Tap to pick again.");
}

function tapChoice(model: Model, at: number): Reduction {
  if (model.busy || model.screen.name !== "gate") return { model, effects: [] };
  const gate = gateOf(model);
  if (!gate || !gate.answerable) return { model, effects: [] };
  const options = shownOptions(gate);
  const option = options[Math.min(model.optionFocus, Math.max(0, options.length - 1))];
  if (!option) return { model, effects: [] };
  if (model.pendingOptionId === option.id && !armExpired(model, at)) {
    return {
      model: { ...model, busy: true, status: "Sending" },
      effects: [{ type: "answer", requestId: gate.id, runId: gate.runId, optionId: option.id }],
    };
  }
  const status = option.destructive ? "Destructive. Tap again." : "Tap again to confirm.";
  return { model: { ...model, pendingOptionId: option.id, armedAt: at, status }, effects: [] };
}

function scroll(model: Model, direction: "up" | "down"): Reduction {
  if (model.busy) return { model, effects: [] };
  const page = pageFor(model);
  const index = Math.min(model.pageIndex, Math.max(0, page.pageCount - 1));
  if (page.choices && page.choices.length > 0) {
    const last = page.pageCount - 1;
    if (direction === "down" && index < last) return { model: { ...model, pageIndex: index + 1 }, effects: [] };
    if (direction === "up" && index > 0) return { model: { ...model, pageIndex: index - 1 }, effects: [] };
    const count = page.choices.length;
    const focus = Math.min(model.optionFocus, count - 1);
    const next = direction === "down" ? (focus + 1) % count : (focus - 1 + count) % count;
    return {
      model: { ...model, optionFocus: next, pageIndex: index, pendingOptionId: undefined, status: undefined },
      effects: [],
    };
  }
  if (page.pageCount > 1) {
    if (direction === "down" && index < page.pageCount - 1) return { model: { ...model, pageIndex: index + 1 }, effects: [] };
    if (direction === "up" && index > 0) return { model: { ...model, pageIndex: index - 1 }, effects: [] };
  }
  return { model, effects: [] };
}

function applyInbox(model: Model, snapshot: InboxSnapshot): Reduction {
  let next: Model = { ...model, inbox: snapshot };
  if (next.screen.name === "gate") {
    const id = next.screen.id;
    const still = snapshot.items.find((item) => item.kind === "orrery" && item.id === id);
    if (!still || still.kind !== "orrery") {
      next = { ...pop(next), status: "Settled" };
    } else if (next.pendingOptionId && !shownOptions(still).some((option) => option.id === next.pendingOptionId)) {
      next = { ...next, pendingOptionId: undefined };
    }
  }
  return { model: next, effects: [] };
}

function go(model: Model, screen: Screen): Reduction {
  return {
    model: {
      ...model,
      stack: [...model.stack, model.screen],
      screen,
      pendingOptionId: undefined,
      status: undefined,
      optionFocus: 0,
      pageIndex: 0,
    },
    effects: [],
  };
}

function pop(model: Model): Model {
  const stack = model.stack.slice();
  const screen = stack.pop() ?? (model.paired ? { name: "landing" as const } : { name: "pair" as const });
  return { ...model, stack, screen, pendingOptionId: undefined, optionFocus: 0, pageIndex: 0 };
}

function textPage(model: Model, root: boolean, rebuildKey: string, story: string, hint = ""): PageModel {
  const inner = bodyInner(false);
  const pages = composePages(story, hint, inner.width, inner.height);
  const pageIndex = Math.min(model.pageIndex, pages.length - 1);
  return {
    root,
    rebuildKey,
    variant: "text",
    text: pages[pageIndex] ?? "",
    listItems: null,
    selectable: [],
    choices: null,
    pageCount: pages.length,
    pageIndex,
  };
}

function menuPage(root: boolean, rebuildKey: string, text: string, items: string[], selectable: boolean[]): PageModel {
  return {
    root,
    rebuildKey,
    variant: "menu",
    text,
    listItems: items,
    selectable,
    choices: null,
    pageCount: 1,
    pageIndex: 0,
  };
}

function listPage(
  root: boolean,
  variant: "menu",
  text: string,
  rows: { label: string; selectable: boolean; key: string }[],
): PageModel {
  const shown = rows.slice(0, LIST_MAX);
  const labels = shown.map((row) => clampChars(rowLabel(row.label), LIST_ITEM_MAX));
  return {
    root,
    rebuildKey: `${variant}:${shown.map((row) => row.key + row.label).join("|")}`,
    variant,
    text,
    listItems: labels,
    selectable: shown.map((row) => row.selectable),
    choices: null,
    pageCount: 1,
    pageIndex: 0,
  };
}

function inboxEntries(snapshot: InboxSnapshot | null): { label: string; selectable: boolean; key: string }[] {
  const items = snapshot?.items ?? [];
  if (items.length === 0) return [{ label: "All clear", selectable: false, key: "empty" }];
  return capRows(
    items.map((item) => ({
      label: item.kind === "orrery" ? orreryLabel(item) : prLabel(item),
      selectable: true,
      key: item.id,
    })),
  );
}

function runEntries(snapshot: RunsSnapshot | null): { label: string; selectable: boolean; key: string }[] {
  const runs = snapshot?.runs ?? [];
  if (runs.length === 0) {
    return [{ label: snapshot?.ok === false ? "Runs unavailable" : "No active runs", selectable: false, key: "empty" }];
  }
  return capRows(
    runs.map((run) => ({
      label: `${shortPhase(run.phase)} ${formatElapsed(run.elapsedMs, "coarse")} ${oneLine(run.name)}`,
      selectable: true,
      key: `${run.id}:${run.phase}`,
    })),
  );
}

/** The firmware list holds 20 rows. The last row says when something did not fit. */
function capRows(rows: { label: string; selectable: boolean; key: string }[]): { label: string; selectable: boolean; key: string }[] {
  if (rows.length <= LIST_MAX) return rows;
  const shown = rows.slice(0, LIST_MAX - 1);
  shown.push({ label: `${rows.length - shown.length} more on the computer`, selectable: false, key: "more" });
  return shown;
}

function gatePage(model: Model, root: boolean): PageModel {
  const gate = gateOf(model);
  if (!gate) return textPage(model, root, "gate:missing", "That ask is gone.", "Double-tap back.");
  if (!gate.answerable) {
    return textPage(model, root, `gate:${gate.id}:blocked`, blockedStory(gate), "Double-tap back.");
  }
  const options = shownOptions(gate);
  const focus = options.length === 0 ? 0 : Math.min(model.optionFocus, options.length - 1);
  const inner = bodyInner(true);
  const extra = visibleOptions(gate.options).length - options.length;
  const pages = composePages(gateStory(gate, extra), (index, count) => choiceHint(model, index, count), inner.width, inner.height);
  const pageIndex = Math.min(model.pageIndex, pages.length - 1);
  const innerPx = choiceInnerWidth(options.length);
  return {
    root,
    rebuildKey: `choices:${gate.id}:${options.map((option) => option.id).join(",")}:${focus}`,
    variant: "choices",
    text: pages[pageIndex] ?? "",
    listItems: null,
    selectable: [],
    choices: options.map((option, index) => ({
      id: option.id,
      label: chipLabel(optionText(option), index === focus, innerPx),
      focused: index === focus,
    })),
    pageCount: pages.length,
    pageIndex,
  };
}

function landingText(model: Model): string {
  const inbox = model.inbox;
  const waiting = inbox?.orrery.ok ? String(inbox.waiting) : "--";
  const gates = inbox?.orrery.ok ? String(inbox.waiting) : "down";
  const prs = inbox ? inbox.items.filter((item) => item.kind === "github").length : 0;
  const github = inbox?.github.ok ? String(prs) : "down";
  return join(`Needs you: ${waiting}`, `Orrery ${gates}   GitHub ${github}`, model.status ?? "Tap a row. Double-tap exits.");
}

function inboxText(model: Model): string {
  const waiting = model.inbox?.orrery.ok ? String(model.inbox.waiting) : "--";
  return join(`Inbox  ${waiting} waiting`, model.status ?? "Tap open. Double-tap back.");
}

function runsText(model: Model): string {
  const count = model.runs?.runs.length ?? 0;
  const line = model.runs?.ok === false ? "unavailable" : `${count} active`;
  return join(`Agent runs  ${line}`, model.status ?? "Tap for phase and time.");
}

function choiceHint(model: Model, pageIndex: number, pageCount: number): string {
  if (model.status) return model.status;
  if (pageCount > 1 && pageIndex < pageCount - 1) return "Down for more.";
  if (pageCount > 1) return "Down moves option. Up for text.";
  return "Swipe moves option. Tap twice.";
}

function gateStory(gate: OrreryInboxItem, extra: number): string {
  return join(
    `${tag(gate)}  ${oneLine(gate.runName)}`,
    storyText(gate.question),
    gate.agentLabel ? oneLine(gate.agentLabel) : "",
    extra > 0 ? `${extra} more on the computer` : "",
  );
}

function blockedStory(gate: OrreryInboxItem): string {
  return join(
    `${tag(gate)}  ${oneLine(gate.runName)}`,
    storyText(gate.question),
    gate.blockedReason ?? "Answer this on the computer.",
  );
}

function prStory(model: Model): string {
  const pr = prOf(model);
  if (!pr) return "That pull request is gone.";
  return join(
    `${pr.repo} #${pr.number}`,
    storyText(pr.title),
    `CI ${pr.ci}`,
    `Updated ${formatElapsed(ageMs(pr.updatedAt, model.now), "coarse")} ago`,
  );
}

function runStory(model: Model): string {
  const run = runOf(model);
  if (!run || !model.runs) return "That run is gone.";
  const elapsed = run.elapsedMs + Math.max(0, model.now - Date.parse(model.runs.asOf));
  return join(
    oneLine(run.name),
    `Phase ${run.phase}`,
    `Elapsed ${formatElapsed(elapsed, "fine")}`,
    run.waitingOn ? `Waiting on ${oneLine(run.waitingOn)}` : "Not waiting",
    run.agentId ? `Agent ${oneLine(run.agentId)}` : "",
  );
}

function pairStory(model: Model): string {
  const code = model.pairCode ?? "......";
  return join("Pair Orrery Vision", `Code ${code}`, "On the computer, in this repo:", `pnpm pair ${code}`);
}

function orreryLabel(item: OrreryInboxItem): string {
  return `${tag(item)} ${formatElapsed(item.waitingMs, "coarse")} ${oneLine(item.question)}`;
}

function prLabel(item: Extract<InboxItem, { kind: "github" }>): string {
  const ci = item.ci === "passing" ? "pass" : item.ci === "failing" ? "fail" : item.ci === "pending" ? "pend" : "ci?";
  return `${ci} #${item.number} ${oneLine(item.title)}`;
}

function shortPhase(phase: string): string {
  switch (phase) {
    case "running":
      return "run";
    case "waiting":
      return "wait";
    case "blocked":
      return "block";
    case "held":
      return "hold";
    case "stale":
      return "stale";
    default:
      return oneLine(phase);
  }
}

function shownOptions(gate: OrreryInboxItem): GateOptionView[] {
  return visibleOptions(gate.options).slice(0, MAX_CHOICES);
}

function optionText(option: GateOptionView): string {
  const label = oneLine(option.label);
  return option.destructive ? `! ${label}` : label;
}

function storyText(value: string): string {
  return glassesText(value).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function tag(item: OrreryInboxItem): string {
  if (item.inputKind === "permission") return "Ask";
  if (item.inputKind === "decision") return "Gate";
  return "Q";
}

function gateOf(model: Model): OrreryInboxItem | undefined {
  if (model.screen.name !== "gate" || !model.inbox) return undefined;
  const id = model.screen.id;
  const item = model.inbox.items.find((entry) => entry.kind === "orrery" && entry.id === id);
  return item?.kind === "orrery" ? item : undefined;
}

function prOf(model: Model) {
  if (model.screen.name !== "pr" || !model.inbox) return undefined;
  const id = model.screen.id;
  const item = model.inbox.items.find((entry) => entry.kind === "github" && entry.id === id);
  return item?.kind === "github" ? item : undefined;
}

function runOf(model: Model): RunProgressItem | undefined {
  if (model.screen.name !== "run") return undefined;
  const id = model.screen.id;
  return model.runs?.runs.find((run) => run.id === id);
}

function ageMs(iso: string, now: number): number {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return 0;
  return Math.max(0, now - then);
}

function join(...lines: string[]): string {
  return lines.filter((line) => line.length > 0).join("\n");
}
