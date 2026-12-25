import type { Input } from "../input.js";
import { LINE_HEIGHT } from "../pages.js";
import { clip, cursorRows, fit, header, hint, INNER, INSET, MARK, text } from "../ui/draw.js";
import type { MootDirection, Page, Step, Surface, World } from "../ui/screen.js";
import { step } from "./ask-cards.js";
import {
  age,
  body,
  BODY_Y,
  cardFailed,
  cardInput,
  cardPage,
  cardPages,
  cardUpdate,
  DONE,
  freshness,
  messageBody,
  mootWaiting,
  newCard,
  openAsks,
  plural,
  problem,
  problemPage,
  reach,
  READER_LINES,
  REPLIES,
  sentNote,
  type Card,
  type Choice,
} from "./parts.js";
import type { MootAsk, MootMessage } from "./protocol.js";
import { TIMING } from "../ui/confirm.js";

const NEXT: Choice = { id: "next", label: "Next", help: "Goes to the next ask. This one keeps waiting." };

/** Who wants something, then everything that agent wants, then the answer. */
export interface ByAgentState {
  view: "list" | "agent" | "card";
  /** The focused agent, by id, so a new message does not move the arrow to someone else. */
  agent?: string;
  card?: Card;
  last?: { from: string; replyTo: string; reach: string };
  gone: string[];
  note?: string;
}

interface Row {
  id: string;
  name: string;
  paused: boolean;
  asks: MootAsk[];
  updates: MootMessage[];
}

export const agentChoices = (ask: MootAsk): Choice[] => (ask.answerable ? [...REPLIES, NEXT] : [DONE, NEXT]);

/** Longest wait first, then agents with news, then the quiet ones. */
export function agentRows(world: World, gone: readonly string[] = []): Row[] {
  const asks = openAsks(world, gone);
  const updates = world.moot?.updates ?? [];
  const rows = new Map<string, Row>();
  for (const agent of world.moot?.agents ?? []) rows.set(agent.id, { ...agent, asks: [], updates: [] });
  for (const message of [...asks, ...updates]) {
    // Someone who has since been removed from Moot can still have a message waiting.
    if (!rows.has(message.fromId)) rows.set(message.fromId, { id: message.fromId, name: message.from, paused: false, asks: [], updates: [] });
  }
  for (const ask of asks) rows.get(ask.fromId)?.asks.push(ask);
  for (const update of updates) rows.get(update.fromId)?.updates.push(update);
  const rank = (row: Row) => (row.asks.length ? 0 : row.updates.length ? 1 : 2);
  return [...rows.values()].sort(
    (a, b) => rank(a) - rank(b) || (a.asks[0] && b.asks[0] ? asks.indexOf(a.asks[0]) - asks.indexOf(b.asks[0]) : a.name.localeCompare(b.name)),
  );
}

function rowText(row: Row, now: number): string {
  const oldest = row.asks[0];
  const news = row.updates.length ? plural(row.updates.length, "update") : "";
  if (oldest) {
    const asks = row.asks.length > 1 ? `${row.asks.length} asks` : "asks";
    return `${MARK.asking} ${row.name} ${asks}, ${age(oldest.at, now)}${news ? `, and ${news}` : ""}`;
  }
  return `${row.name}, ${news || (row.paused ? "paused" : "quiet")}`;
}

function focusOf(state: ByAgentState, rows: Row[]): number {
  return Math.max(0, rows.findIndex((row) => row.id === state.agent));
}

function openCard(state: ByAgentState, ask: MootAsk, note?: string, quietUntil?: number): ByAgentState {
  return {
    ...state,
    view: "card",
    agent: ask.fromId,
    card: newCard(ask.id, 0, note, quietUntil),
    last: { from: ask.from, replyTo: ask.replyTo, reach: reach(ask) },
    note: undefined,
  };
}

/** The ask after this one: the same agent's first, then the next agent's. */
function nextAsk(ask: MootAsk, world: World, gone: readonly string[]): MootAsk | undefined {
  const all = agentRows(world, gone).flatMap((row) => row.asks);
  const at = all.findIndex((item) => item.id === ask.id);
  return at < 0 ? undefined : all[at + 1];
}

function back(state: ByAgentState, view: "list" | "agent", note?: string): ByAgentState {
  return { ...state, view, card: undefined, note };
}

const NAMES_W = 150;
const PANEL_X = INSET + NAMES_W + 10;
const PANEL_W = 576 - PANEL_X - INSET;

function panelText(row: Row, now: number): string {
  const ask = row.asks[0];
  const parts: string[] = [];
  if (ask) {
    parts.push(`${fit(`${ask.subject}, ${age(ask.at, now)}`, PANEL_W - 22)}\n${clip(messageBody(ask), PANEL_W - 22, row.updates.length || row.asks.length > 1 ? 4 : 6)}`);
  }
  if (row.asks.length > 1) parts.push(`And ${plural(row.asks.length - 1, "more ask")}.`);
  if (row.updates.length && row.asks.length <= 1) {
    const update = row.updates[0]!;
    parts.push(`${fit(`${update.subject}, ${age(update.at, now)}`, PANEL_W - 22)}\n${clip(messageBody(update), PANEL_W - 22, ask ? 1 : 5)}`);
  }
  return parts.join("\n") || `${row.name} wants nothing from you.${row.paused ? " It is paused." : ""}`;
}

const surface: Surface<ByAgentState> = {
  start(world, focus) {
    const base: ByAgentState = { view: "list", gone: [] };
    if (!focus) return base;
    const ask = openAsks(world).find((item) => item.id === focus || item.threadId === focus);
    return ask ? openCard(base, ask) : base;
  },
  input(state, event: Input, world): Step<ByAgentState> {
    const { action } = event;
    if (state.view === "card" && state.card) {
      const ask = openAsks(world, state.gone).find((item) => item.id === state.card?.id);
      if (!ask) return action.do === "back" ? { state: back(state, "list") } : { state };
      const next = cardInput(state.card, event, world, ask, agentChoices(ask), cardPages(ask));
      if (next.back) return { state: back(state, "agent") };
      if (next.chose === "next") {
        const after = nextAsk(ask, world, state.gone);
        return { state: after ? openCard(state, after) : back(state, "list", "That was the last ask.") };
      }
      return { state: { ...state, card: next.card }, effects: next.effects };
    }
    if (action.do === "back") return state.view === "agent" ? { state: back(state, "list") } : { state, leave: true };
    if (problem(world)) return { state };
    const rows = agentRows(world, state.gone);
    const focus = focusOf(state, rows);
    const row = rows[focus];
    if (!row) return { state };
    if (action.do === "move") return { state: { ...state, note: undefined, agent: rows[step(focus, action.dir, rows.length)]?.id } };
    if (action.do !== "select") return { state };
    if (state.view === "list") return { state: { ...state, view: "agent", agent: row.id, note: undefined } };
    const ask = row.asks[0];
    if (ask) return { state: openCard(state, ask) };
    // Only the update on screen, because the others have not been seen.
    const update = row.updates[0];
    if (!update) return { state };
    return { state: { ...state, note: "Marking it read." }, effects: [{ type: "moot", command: { type: "read", messageIds: [update.id] } }] };
  },
  update(state, world): Step<ByAgentState> {
    if (!state.card || state.card.confirm.sending || !world.moot) return { state };
    const ask = openAsks(world, state.gone).find((item) => item.id === state.card?.id);
    if (!ask) return { state: back(state, "list", "That one was already handled.") };
    const card = cardUpdate(state.card, world, state.last?.reach, ask);
    if (card === state.card && state.last?.reach === reach(ask)) return { state };
    return { state: { ...state, card, last: { from: ask.from, replyTo: ask.replyTo, reach: reach(ask) } } };
  },
  result(state, result, world): Step<ByAgentState> {
    if (!state.card?.confirm.sending) return { state: { ...state, note: result.ok ? undefined : (result.detail ?? "That did not work.") } };
    if (!result.ok) return { state: { ...state, card: cardFailed(state.card, result) } };
    const note = sentNote(state.card, state.last);
    const next = { ...state, gone: [...state.gone, state.card.id].slice(-50) };
    // Stay with this agent while it still asks for something.
    const more = agentRows(world, next.gone).find((row) => row.id === state.agent)?.asks[0];
    return { state: more ? openCard(next, more, note, world.now + TIMING.quietMs) : back(next, "list", note) };
  },
  page(state, world): Page {
    if (state.view === "card" && state.card) {
      const ask = openAsks(world, state.gone).find((item) => item.id === state.card?.id);
      if (ask) return cardPage(state.card, world, ask, agentChoices(ask), `${ask.from}, ${age(ask.at, world.now)}`);
      return problemPage(world, state.card.confirm.sending ? `Sending to ${state.last?.replyTo ?? "Moot"}...` : "That one was already handled.");
    }
    const trouble = problem(world);
    if (trouble) return problemPage(world, trouble);
    const rows = agentRows(world, state.gone);
    const focus = focusOf(state, rows);
    const row = rows[focus];
    const waiting = openAsks(world, state.gone).length;
    const top = header("Agents", freshness(world) ?? (waiting ? `${waiting} waiting on you` : "all clear"), world);
    if (state.view === "agent" && row) {
      const names = rows.map((item) => (item.asks.length ? `${item.name} ${MARK.asking}` : item.name));
      const help = row.asks.length ? `Tap to answer ${row.name}.` : row.updates.length ? "Tap marks it read." : "Swipe for another agent.";
      return {
        boxes: [
          ...top,
          text("names", BODY_Y, cursorRows(names, focus, NAMES_W, READER_LINES).text, { w: NAMES_W, h: READER_LINES * LINE_HEIGHT + 2, level: 3 }),
          text("panel", BODY_Y, panelText(row, world.now), { x: PANEL_X, w: PANEL_W, h: READER_LINES * LINE_HEIGHT + 10, border: 1, pad: 6, capture: true }),
          hint(state.note ?? help),
        ],
      };
    }
    const list = cursorRows(rows.map((item) => rowText(item, world.now)), focus, INNER, READER_LINES);
    return { boxes: [...top, body(list.text || "No agents yet.", READER_LINES), hint(state.note ?? "Tap for what one agent wants.")] };
  },
};

export const byAgent: MootDirection = { id: "by-agent", label: "By agent", surface, waiting: mootWaiting };
