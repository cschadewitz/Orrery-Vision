import type { Input } from "../input.js";
import { cursorRows, header, hint, INNER } from "../ui/draw.js";
import type { MootDirection, Step, Surface, World } from "../ui/screen.js";
import { step } from "./ask-cards.js";
import {
  age,
  askWaiting,
  body,
  cardFailed,
  cardInput,
  cardPage,
  cardPages,
  cardUpdate,
  DONE,
  freshness,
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
import type { MootAsk } from "./protocol.js";

/**
 * Every ask is a row on the shared home, next to Orrery's. A row opens the message like a gate,
 * and answering goes straight back. The list here is only for opening Moot from the menu.
 */
export interface OneInboxState {
  card?: Card;
  last?: { from: string; replyTo: string; reach: string };
  /** Opened from a row on the home, so there is no list to go back to. */
  direct: boolean;
  gone: string[];
  row: number;
  note?: string;
}

export const inboxChoices = (ask: MootAsk): readonly Choice[] => (ask.answerable ? REPLIES : [DONE]);

function open(state: OneInboxState, ask: MootAsk): OneInboxState {
  return { ...state, card: newCard(ask.id), last: { from: ask.from, replyTo: ask.replyTo, reach: reach(ask) }, note: undefined };
}

function close(state: OneInboxState, receipt?: string): Step<OneInboxState> {
  const next = { ...state, card: undefined, note: receipt };
  return state.direct ? { state: next, leave: true, receipt } : { state: next };
}

const surface: Surface<OneInboxState> = {
  start(world, focus) {
    const base: OneInboxState = { direct: false, gone: [], row: 0 };
    const asks = openAsks(world);
    const ask = focus ? (asks.find((item) => item.id === focus) ?? asks.find((item) => item.threadId === focus)) : undefined;
    return ask ? { ...open(base, ask), direct: true } : base;
  },
  input(state, event: Input, world): Step<OneInboxState> {
    const asks = openAsks(world, state.gone);
    const { action } = event;
    if (state.card) {
      const ask = asks.find((item) => item.id === state.card?.id);
      if (!ask) return action.do === "back" ? close(state) : { state };
      const next = cardInput(state.card, event, world, ask, inboxChoices(ask), cardPages(ask));
      if (next.back) return close({ ...state, card: next.card });
      return { state: { ...state, card: next.card }, effects: next.effects };
    }
    if (action.do === "back") return { state, leave: true };
    const row = Math.min(state.row, Math.max(0, asks.length - 1));
    if (action.do === "move") return { state: { ...state, note: undefined, row: step(row, action.dir, asks.length) } };
    const ask = asks[row];
    return action.do === "select" && ask ? { state: open({ ...state, row }, ask) } : { state };
  },
  update(state, world): Step<OneInboxState> {
    if (!state.card || state.card.confirm.sending || !world.moot) return { state };
    const ask = openAsks(world, state.gone).find((item) => item.id === state.card?.id);
    if (!ask) return close(state, "That one was already handled.");
    const card = cardUpdate(state.card, world, state.last?.reach, ask);
    if (card === state.card && state.last?.reach === reach(ask)) return { state };
    return { state: { ...state, card, last: { from: ask.from, replyTo: ask.replyTo, reach: reach(ask) } } };
  },
  result(state, result): Step<OneInboxState> {
    if (!state.card?.confirm.sending) return { state };
    if (!result.ok) return { state: { ...state, card: cardFailed(state.card, result) } };
    return close({ ...state, gone: [...state.gone, state.card.id].slice(-50) }, sentNote(state.card, state.last));
  },
  page(state, world) {
    const asks = openAsks(world, state.gone);
    if (state.card) {
      const ask = asks.find((item) => item.id === state.card?.id);
      if (ask) return cardPage(state.card, world, ask, inboxChoices(ask), `${ask.from} asks, ${age(ask.at, world.now)}`);
      return problemPage(world, state.card.confirm.sending ? `Sending to ${state.last?.replyTo ?? "Moot"}...` : "That one was already handled.");
    }
    const trouble = problem(world);
    if (trouble) return problemPage(world, trouble);
    const rows = cursorRows(asks.map((ask) => inboxRow(ask, world)), Math.min(state.row, Math.max(0, asks.length - 1)), INNER, READER_LINES);
    return {
      boxes: [
        ...header("Moot", freshness(world) ?? (asks.length ? plural(asks.length, "ask") : "all clear"), world),
        body(rows.text || "No agent is waiting for you.", READER_LINES),
        hint(state.note ?? (asks.length ? "Tap to open. Double-tap back." : "Double-tap back.")),
      ],
    };
  },
};

const inboxRow = (ask: MootAsk, world: World): string => `${ask.from} ${age(ask.at, world.now)} ${question(ask.body)}`;

/** The last sentence with a question mark says more on one line than the first words do. */
export function question(value: string): string {
  const sentences = value.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+/g) ?? [];
  return (sentences.filter((sentence) => sentence.trim().endsWith("?")).pop() ?? value).trim();
}

export const oneInbox: MootDirection = {
  id: "one-inbox",
  label: "One inbox",
  surface,
  waiting: (world) => openAsks(world).map((ask) => askWaiting(ask, world.now)),
};
