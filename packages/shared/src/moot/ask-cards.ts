import type { Input } from "../input.js";
import { TIMING } from "../ui/confirm.js";
import { cursorRows, header, hint, INNER } from "../ui/draw.js";
import type { MootDirection, Page, Step, Surface, World } from "../ui/screen.js";
import {
  age,
  body,
  cardFailed,
  cardInput,
  cardPage,
  cardPages,
  cardUpdate,
  DONE,
  freshness,
  messageBody,
  mootWaiting,
  names,
  newCard,
  openAsks,
  openedText,
  openEffect,
  plural,
  problem,
  problemPage,
  reach,
  readerPage,
  readerTurn,
  READER_LINES,
  REPLIES,
  sentNote,
  threadRow,
  threadVersion,
  type Card,
  type Choice,
} from "./parts.js";
import type { MootAsk } from "./protocol.js";

const LATER: Choice = { id: "later", label: "Later", help: "Skips it. Still waiting." };
const THREAD: Choice = { id: "thread", label: "Thread", help: "Opens the whole thread." };

interface Last {
  from: string;
  replyTo: string;
  reach: string;
  /** When it was asked. Asks are in this order, so the next one can be found after this one is gone. */
  at: string;
}

/** One ask at a time. After the last one comes a menu with updates and all threads. */
export interface AskCardsState {
  view: "card" | "menu" | "updates" | "threads" | "thread";
  card?: Card;
  /** The ask on the card as last seen, for when it disappears. */
  last?: Last;
  gone: string[];
  menu: number;
  row: number;
  threadId?: string;
  /** The version of the open thread that was asked for. */
  fetched?: string;
  /** Page of a reader. -1 is the last page. */
  page: number;
  note?: string;
  /** What "mark read" on the updates page covers: only what was there when it was opened. */
  shown?: string[];
}

export const cardChoices = (ask: MootAsk): Choice[] => (ask.answerable ? [LATER, ...REPLIES, THREAD] : [LATER, DONE, THREAD]);

function start(world: World, focus?: string): AskCardsState {
  const base: AskCardsState = { view: "menu", gone: [], menu: 0, row: 0, page: 0 };
  const asks = openAsks(world);
  const ask = asks.find((item) => item.id === focus) ?? asks.find((item) => item.threadId === focus) ?? asks[0];
  return ask ? showCard(base, ask) : base;
}

function showCard(state: AskCardsState, ask: MootAsk, note?: string, quietUntil?: number): AskCardsState {
  return { ...state, view: "card", card: newCard(ask.id, 0, note, quietUntil), last: lastOf(ask), note: undefined };
}

const lastOf = (ask: MootAsk): Last => ({ from: ask.from, replyTo: ask.replyTo, reach: reach(ask), at: ask.at });

function toMenu(state: AskCardsState, note?: string): AskCardsState {
  return { ...state, view: "menu", card: undefined, menu: 0, note };
}

/** The first ask after a handled one, else the first of all, or the menu when none is left. */
function following(state: AskCardsState, world: World, after: string, note: string, quietUntil?: number): AskCardsState {
  const asks = openAsks(world, state.gone);
  const next = asks.find((ask) => ask.at >= after) ?? asks[0];
  return next ? showCard(state, next, note, quietUntil) : toMenu(state, note);
}

function menuRows(state: AskCardsState, world: World): { id: string; label: string }[] {
  const asks = openAsks(world, state.gone).length;
  const updates = world.moot?.updates.length ?? 0;
  return [
    ...(asks ? [{ id: "asks", label: `Go through ${plural(asks, "ask")}` }] : []),
    ...(updates ? [{ id: "updates", label: `Read ${plural(updates, "update")}` }] : []),
    { id: "threads", label: "All threads" },
  ];
}

function updatesText(world: World): string {
  return (world.moot?.updates ?? []).map((update) => `${update.from} ${age(update.at, world.now)}, ${update.subject}: ${messageBody(update)}`).join("\n\n") || "Nothing new.";
}

function input(state: AskCardsState, event: Input, world: World): Step<AskCardsState> {
  const { action } = event;
  if (state.view === "card") return onCard(state, event, world);
  if (problem(world)) return action.do === "back" ? { state, leave: true } : { state };

  if (state.view === "menu") {
    const rows = menuRows(state, world);
    const focus = Math.min(state.menu, rows.length - 1);
    if (action.do === "back") return { state, leave: true };
    if (action.do === "move") return { state: { ...state, note: undefined, menu: step(focus, action.dir, rows.length) } };
    if (action.do !== "select") return { state };
    const picked = rows[focus]?.id;
    if (picked === "asks") return { state: following(state, world, "", "") };
    if (picked === "updates") return { state: { ...state, view: "updates", page: 0, note: undefined, shown: world.moot?.updates.map((update) => update.id) } };
    return { state: { ...state, view: "threads", row: 0, note: undefined } };
  }

  if (state.view === "updates") {
    if (action.do === "back") return { state: toMenu(state) };
    if (action.do === "move") return { state: { ...state, page: readerTurn(updatesText(world), state.page, action.dir) } };
    if (action.do === "select" && state.shown?.length) {
      return { state: toMenu(state, "Marking them read."), effects: [{ type: "moot", command: { type: "read", messageIds: state.shown } }] };
    }
    return { state };
  }

  if (state.view === "threads") {
    const threads = world.moot?.threads ?? [];
    const focus = Math.min(state.row, Math.max(0, threads.length - 1));
    if (action.do === "back") return { state: toMenu(state) };
    if (action.do === "move") return { state: { ...state, row: step(focus, action.dir, threads.length) } };
    const thread = threads[focus];
    if (action.do !== "select" || !thread) return { state };
    return openThread({ ...state, row: focus }, thread.id, world);
  }

  if (action.do === "back") return { state: { ...state, view: state.card ? "card" : "threads" } };
  if (action.do === "move" && state.threadId) {
    return { state: { ...state, page: readerTurn(openedText(world.moot?.opened?.[state.threadId], world.now), state.page, action.dir, "last") } };
  }
  return { state };
}

function openThread(state: AskCardsState, threadId: string, world: World): Step<AskCardsState> {
  return { state: { ...state, view: "thread", threadId, page: -1, fetched: threadVersion(world, threadId) }, effects: [openEffect(threadId)] };
}

function onCard(state: AskCardsState, event: Input, world: World): Step<AskCardsState> {
  const asks = openAsks(world, state.gone);
  const index = asks.findIndex((ask) => ask.id === state.card?.id);
  const ask = asks[index];
  if (!state.card || !ask) return event.action.do === "back" ? { state, leave: true } : { state };
  const step = cardInput(state.card, event, world, ask, cardChoices(ask), cardPages(ask));
  const next = { ...state, card: step.card };
  if (step.back) return { state: next, leave: true };
  if (step.chose === "later") {
    const following = asks[index + 1];
    return { state: following ? showCard(next, following) : toMenu(next) };
  }
  if (step.chose === "thread") return openThread(next, ask.threadId, world);
  return { state: next, effects: step.effects };
}

function update(state: AskCardsState, world: World): Step<AskCardsState> {
  if (state.view === "thread" && state.threadId && world.moot) {
    const version = threadVersion(world, state.threadId);
    if (version !== state.fetched) return { state: { ...state, fetched: version }, effects: [openEffect(state.threadId)] };
  }
  if (!state.card) return { state };
  const ask = openAsks(world, state.gone).find((item) => item.id === state.card?.id);
  // While sending, the ask leaves the list before the outcome arrives.
  if (!ask) {
    if (state.card.confirm.sending || !world.moot) return { state };
    const note = "That one was already handled.";
    if (state.view !== "card") return { state: { ...state, card: undefined } };
    return { state: following({ ...state, card: undefined }, world, state.last?.at ?? "", note, world.now + TIMING.quietMs) };
  }
  const card = cardUpdate(state.card, world, state.last?.reach, ask);
  if (card === state.card && state.last?.reach === reach(ask)) return { state };
  return { state: { ...state, card, last: lastOf(ask) } };
}

export function step(focus: number, dir: "up" | "down", count: number): number {
  return Math.max(0, Math.min(count - 1, focus + (dir === "down" ? 1 : -1)));
}

const surface: Surface<AskCardsState> = {
  start,
  input,
  update,
  result(state, result, world) {
    if (!state.card?.confirm.sending) return { state: result.ok ? state : { ...state, note: result.detail ?? "That did not work." } };
    if (!result.ok) return { state: { ...state, card: cardFailed(state.card, result) } };
    const id = state.card.id;
    const note = sentNote(state.card, state.last);
    return { state: following({ ...state, gone: [...state.gone, id].slice(-50) }, world, state.last?.at ?? "", note, world.now + TIMING.quietMs) };
  },
  page(state, world): Page {
    if (state.view === "card" && state.card) {
      const asks = openAsks(world, state.gone);
      const index = asks.findIndex((ask) => ask.id === state.card?.id);
      const ask = asks[index];
      if (ask) return cardPage(state.card, world, ask, cardChoices(ask), `${index + 1}/${asks.length}  ${ask.from} asks, ${age(ask.at, world.now)}`);
      return problemPage(world, state.card.confirm.sending ? `Sending to ${state.last?.replyTo ?? "Moot"}...` : "That one was already handled.");
    }
    const trouble = problem(world);
    if (trouble) return problemPage(world, trouble);
    if (state.view === "updates") {
      return readerPage(world, "Updates", "none need an answer", updatesText(world), state.page, "Tap marks them read.");
    }
    if (state.view === "threads") {
      const threads = world.moot?.threads ?? [];
      const rows = cursorRows(threads.map((thread) => threadRow(thread, world.now)), Math.min(state.row, Math.max(0, threads.length - 1)), INNER, READER_LINES);
      return {
        boxes: [...header("Threads", freshness(world) ?? plural(threads.length, "thread"), world), body(rows.text || "No threads yet.", READER_LINES), hint("Tap to open. Double-tap back.")],
      };
    }
    if (state.view === "thread" && state.threadId) return threadPage(world, state.threadId, state.page, "Swipe for older. Double-tap back.");
    const asks = openAsks(world, state.gone);
    const rows = menuRows(state, world);
    const lead = asks.length ? `Still waiting: ${names(asks)}` : "All clear. No agent is waiting for you.";
    return {
      boxes: [
        ...header("Moot", freshness(world) ?? (asks.length ? `${asks.length} waiting` : "all clear"), world),
        body(`${lead}\n\n${cursorRows(rows.map((row) => row.label), Math.min(state.menu, rows.length - 1), INNER).text}`, READER_LINES),
        hint(state.note || "Tap to open. Double-tap back."),
      ],
    };
  },
};

export function threadPage(world: World, id: string, page: number, help: string): Page {
  const item = world.moot?.threads.find((thread) => thread.id === id);
  const opened = world.moot?.opened?.[id];
  return readerPage(world, item?.subject ?? opened?.page?.subject ?? "Thread", item?.who ?? "", openedText(opened, world.now), page, help, "last");
}

export const askCards: MootDirection = { id: "ask-cards", label: "Ask cards", surface, waiting: mootWaiting };
