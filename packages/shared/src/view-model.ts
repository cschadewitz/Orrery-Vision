import { interpretHubEvent, type Gesture, type HubEventLike } from "./events.js";
import { visibleOptions } from "./options.js";
import type { InboxItem, InboxSnapshot, OrreryInboxItem, RunProgressItem, RunsSnapshot } from "./protocol.js";
import { clampChars, formatElapsed, oneLine } from "./text.js";

export const LIST_ITEM_MAX = 64;
export const LIST_MAX = 20;

export type Screen =
  | { name: "booting" }
  | { name: "pair" }
  | { name: "landing" }
  | { name: "inbox" }
  | { name: "gate"; id: string }
  | { name: "pr"; id: string }
  | { name: "runs" }
  | { name: "run"; id: string }
  | { name: "message"; message: string; retry: boolean };

export interface Model {
  paired: boolean;
  screen: Screen;
  stack: Screen[];
  inbox: InboxSnapshot | null;
  runs: RunsSnapshot | null;
  pendingOptionId?: string;
  status?: string;
  busy: boolean;
  now: number;
  pairCode?: string;
}

export type Effect =
  | { type: "exit" }
  | { type: "refresh" }
  | { type: "startPair" }
  | { type: "retry" }
  | { type: "answer"; requestId: string; runId: string; optionId: string };

export type ModelEvent =
  | Gesture
  | { type: "inbox"; snapshot: InboxSnapshot }
  | { type: "runs"; snapshot: RunsSnapshot }
  | { type: "paired" }
  | { type: "unpaired" }
  | { type: "pairCode"; code: string }
  | { type: "answerResult"; ok: boolean; detail?: string }
  | { type: "clock"; now: number }
  | { type: "connectionError"; message: string };

export interface Reduction {
  model: Model;
  effects: Effect[];
}

export interface PageModel {
  root: boolean;
  /** Changes when the container structure or list contents change. Header copy can change without it. */
  rebuildKey: string;
  variant: "menu" | "gate" | "text";
  text: string;
  listItems: string[] | null;
  selectable: boolean[];
}

export function initialModel(now: number): Model {
  return {
    paired: false,
    screen: { name: "booting" },
    stack: [],
    inbox: null,
    runs: null,
    busy: false,
    now,
  };
}

export function reduce(model: Model, event: ModelEvent): Reduction {
  switch (event.type) {
    case "doubleTap":
      if (model.stack.length === 0) return { model, effects: [{ type: "exit" }] };
      return { model: { ...pop(model), status: undefined }, effects: [] };
    case "foreground":
      return model.paired ? { model, effects: [{ type: "refresh" }] } : { model, effects: [] };
    case "longPress":
      if (model.paired) return { model, effects: [{ type: "refresh" }] };
      if (model.screen.name === "pair") return { model, effects: [{ type: "startPair" }] };
      return { model, effects: [] };
    case "tap":
      if (model.screen.name === "message" && model.screen.retry) {
        return {
          model: { ...model, screen: { name: "booting" }, status: undefined, busy: false },
          effects: [{ type: "retry" }],
        };
      }
      return { model, effects: [] };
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
      return { model: { ...model, now: event.now }, effects: [] };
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
      return textPage(root, "boot", bootingText());
    case "pair":
      return textPage(root, "pair", pairText(model));
    case "message":
      return textPage(root, `message:${model.screen.message}`, messageText(model.screen, root));
    case "landing":
      return {
        root,
        rebuildKey: "landing",
        variant: "menu",
        text: landingText(model),
        listItems: ["Inbox", "Agent runs"],
        selectable: [true, true],
      };
    case "inbox":
      return listPage(root, "menu", inboxText(model), inboxEntries(model.inbox));
    case "runs":
      return listPage(root, "menu", runsText(model), runEntries(model.runs));
    case "gate":
      return gatePage(model, root);
    case "pr":
      return textPage(root, `pr:${model.screen.id}:${prOf(model)?.ci ?? ""}`, prText(model));
    case "run":
      return textPage(root, `run:${model.screen.id}:${runOf(model)?.phase ?? ""}`, runText(model));
    default:
      return textPage(root, "boot", bootingText());
  }
}

export function gestureEvent(event: HubEventLike): ModelEvent | null {
  return interpretHubEvent(event);
}

function select(model: Model, index: number): Reduction {
  if (model.busy) return { model, effects: [] };
  const page = pageFor(model);
  if (!page.listItems || !page.selectable[index]) return { model, effects: [] };

  if (model.screen.name === "landing") {
    if (index === 0) return go(model, { name: "inbox" });
    if (index === 1) return go(model, { name: "runs" });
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

  if (model.screen.name === "gate") {
    const gate = gateOf(model);
    if (!gate || !gate.answerable) return { model, effects: [] };
    const option = visibleOptions(gate.options)[index];
    if (!option) return { model, effects: [] };
    if (model.pendingOptionId === option.id) {
      return {
        model: { ...model, busy: true, status: "Sending" },
        effects: [{ type: "answer", requestId: gate.id, runId: gate.runId, optionId: option.id }],
      };
    }
    const hint = option.destructive ? "Destructive. Tap again to confirm." : "Tap again to confirm.";
    return { model: { ...model, pendingOptionId: option.id, status: hint }, effects: [] };
  }

  return { model, effects: [] };
}

function applyInbox(model: Model, snapshot: InboxSnapshot): Reduction {
  let next: Model = { ...model, inbox: snapshot };
  if (next.screen.name === "gate") {
    const id = next.screen.id;
    if (!snapshot.items.some((item) => item.kind === "orrery" && item.id === id)) {
      next = { ...pop(next), status: "Settled" };
    }
  }
  return { model: next, effects: [] };
}

function go(model: Model, screen: Screen): Reduction {
  return {
    model: { ...model, stack: [...model.stack, model.screen], screen, pendingOptionId: undefined, status: undefined },
    effects: [],
  };
}

function pop(model: Model): Model {
  const stack = model.stack.slice();
  const screen = stack.pop() ?? (model.paired ? { name: "landing" as const } : { name: "pair" as const });
  return { ...model, stack, screen, pendingOptionId: undefined };
}

function textPage(root: boolean, rebuildKey: string, text: string): PageModel {
  return { root, rebuildKey, variant: "text", text, listItems: null, selectable: [] };
}

function listPage(
  root: boolean,
  variant: "menu" | "gate",
  text: string,
  rows: { label: string; selectable: boolean; key: string }[],
): PageModel {
  const shown = rows.slice(0, LIST_MAX);
  const labels = shown.map((row) => clampChars(row.label, LIST_ITEM_MAX));
  return {
    root,
    rebuildKey: `${variant}:${shown.map((row) => row.key + row.label).join("|")}`,
    variant,
    text,
    listItems: labels,
    selectable: shown.map((row) => row.selectable),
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
      label: `${run.phase} ${formatElapsed(run.elapsedMs, "coarse")} ${oneLine(run.name)}`,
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
  if (!gate) return textPage(root, "gate:missing", "That ask is gone.\n\nDouble-tap back.");
  if (!gate.answerable) {
    return textPage(root, `gate:${gate.id}:blocked`, blockedGateText(gate));
  }
  const options = visibleOptions(gate.options);
  return {
    root,
    rebuildKey: `gate:${gate.id}:${options.map((option) => option.id).join(",")}`,
    variant: "gate",
    text: gateText(model, gate),
    listItems: options.map((option) => clampChars(`${option.destructive ? "! " : ""}${oneLine(option.label)}`, LIST_ITEM_MAX)),
    selectable: options.map(() => true),
  };
}

function landingText(model: Model): string {
  const inbox = model.inbox;
  const waiting = inbox?.orrery.ok ? String(inbox.waiting) : "--";
  const gates = inbox?.orrery.ok ? String(inbox.waiting) : "down";
  const prs = inbox ? inbox.items.filter((item) => item.kind === "github").length : 0;
  const github = inbox?.github.ok ? String(prs) : "down";
  return join(
    "Orrery Vision",
    `Needs you: ${waiting}`,
    `Orrery ${gates}   GitHub ${github}`,
    model.status ?? "Tap a row. Double-tap exits.",
  );
}

function inboxText(model: Model): string {
  const waiting = model.inbox?.orrery.ok ? String(model.inbox.waiting) : "--";
  return join("Inbox", `${waiting} waiting`, model.status ?? "Tap to open. Double-tap back.");
}

function runsText(model: Model): string {
  const count = model.runs?.runs.length ?? 0;
  const line = model.runs?.ok === false ? "Orrery runs unavailable" : `${count} active`;
  return join("Agent runs", line, model.status ?? "Tap for phase and time.");
}

function gateText(model: Model, gate: OrreryInboxItem): string {
  const selected = visibleOptions(gate.options).find((option) => option.id === model.pendingOptionId);
  const hint = model.status ?? (selected ? `Selected: ${oneLine(selected.label)}\nTap again to confirm.` : "Swipe to move. Tap to select.");
  return join(`${tag(gate)}  ${oneLine(gate.runName)}`, clampChars(oneLine(gate.question), 140), hint);
}

function blockedGateText(gate: OrreryInboxItem): string {
  return join(
    `${tag(gate)}  ${oneLine(gate.runName)}`,
    clampChars(oneLine(gate.question), 280),
    gate.blockedReason ?? "Answer this on the computer.",
    "Double-tap back.",
  );
}

function prText(model: Model): string {
  const pr = prOf(model);
  if (!pr) return "That pull request is gone.\n\nDouble-tap back.";
  return join(
    `${pr.repo} #${pr.number}`,
    clampChars(oneLine(pr.title), 180),
    `CI ${pr.ci}`,
    `Updated ${formatElapsed(ageMs(pr.updatedAt, model.now), "coarse")} ago`,
    "Read only. Double-tap back.",
  );
}

function runText(model: Model): string {
  const run = runOf(model);
  if (!run || !model.runs) return "That run is gone.\n\nDouble-tap back.";
  const elapsed = run.elapsedMs + Math.max(0, model.now - Date.parse(model.runs.asOf));
  return join(
    oneLine(run.name),
    `Phase ${run.phase}`,
    `Elapsed ${formatElapsed(elapsed, "fine")}`,
    run.waitingOn ? `Waiting on ${oneLine(run.waitingOn)}` : "Not waiting",
    run.agentId ? `Agent ${oneLine(run.agentId)}` : "",
    "Double-tap back.",
  );
}

function pairText(model: Model): string {
  const code = model.pairCode ?? "......";
  return join(
    "Pair Orrery Vision",
    `Code ${code}`,
    "On the computer, in this repo:",
    `pnpm pair ${code}`,
    model.status ?? "Double-tap exits.",
  );
}

function bootingText(): string {
  return join("Orrery Vision", "Connecting to the bridge.", "Double-tap exits.");
}

function messageText(screen: Extract<Screen, { name: "message" }>, root: boolean): string {
  return join(screen.message, screen.retry ? "Tap to retry." : "", root ? "Double-tap exits." : "Double-tap back.");
}

function orreryLabel(item: OrreryInboxItem): string {
  return `${tag(item)} ${formatElapsed(item.waitingMs, "coarse")} ${oneLine(item.question)}`;
}

function prLabel(item: Extract<InboxItem, { kind: "github" }>): string {
  const ci = item.ci === "passing" ? "pass" : item.ci === "failing" ? "fail" : item.ci === "pending" ? "pend" : "ci?";
  return `PR ${ci} ${item.repo} #${item.number}`;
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
