import type { Input } from "../input.js";
import { cursorRows, header, hint, INNER } from "../ui/draw.js";
import type { MootDirection, Page, Step, Surface, World } from "../ui/screen.js";
import { step, threadPage } from "./ask-cards.js";
import {
  age,
  body,
  cardFailed,
  cardHint,
  cardInput,
  cardUpdate,
  DONE,
  freshness,
  mootWaiting,
  newCard,
  openAsks,
  openedText,
  openEffect,
  problem,
  problemPage,
  reach,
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

/** Threads, then one thread, then the replies to it. */
export interface MailboxState {
  view: "threads" | "thread" | "reply";
  threadId?: string;
  /** The version of the open thread that was asked for. */
  fetched?: string;
  row: number;
  page: number;
  card?: Card;
  last?: { from: string; replyTo: string; reach: string };
  gone: string[];
  note?: string;
}

const MARK_READ: Choice = { ...DONE, label: "Mark read, no reply" };
export const replyChoices = (ask: MootAsk): Choice[] => (ask.answerable ? [...REPLIES, MARK_READ] : [MARK_READ]);

/** The newest ask in a thread is the one its last page ends with. */
function askIn(state: MailboxState, world: World): MootAsk | undefined {
  const asks = openAsks(world, state.gone);
  if (state.card) return asks.find((ask) => ask.id === state.card?.id);
  return asks.filter((ask) => ask.threadId === state.threadId).pop();
}

function openThread(state: MailboxState, threadId: string, world: World, note?: string): Step<MailboxState> {
  return {
    state: { ...state, view: "thread", threadId, page: -1, card: undefined, note, fetched: threadVersion(world, threadId) },
    effects: [openEffect(threadId)],
  };
}

function unreadIn(world: World, threadId: string | undefined): string[] {
  return (world.moot?.updates ?? []).filter((update) => update.threadId === threadId).map((update) => update.id);
}

const surface: Surface<MailboxState> = {
  start(world, focus) {
    const base: MailboxState = { view: "threads", row: 0, page: -1, gone: [] };
    if (!focus) return base;
    const threadId = openAsks(world).find((ask) => ask.id === focus)?.threadId ?? world.moot?.threads.find((thread) => thread.id === focus)?.id;
    const row = world.moot?.threads.findIndex((thread) => thread.id === threadId) ?? -1;
    // `start` cannot ask for the thread's text, so `update` does.
    return threadId && row >= 0 ? { ...base, view: "thread", threadId, row } : base;
  },
  input(state, event: Input, world): Step<MailboxState> {
    const { action } = event;
    if (state.view === "reply" && state.card) {
      const ask = askIn(state, world);
      if (!ask) return action.do === "back" ? openThread(state, state.threadId ?? "", world) : { state };
      const next = cardInput(state.card, event, world, ask, replyChoices(ask), 1);
      if (next.back) return { state: { ...state, view: "thread", card: undefined } };
      return { state: { ...state, card: next.card }, effects: next.effects };
    }
    if (state.view === "thread" && state.threadId) {
      if (action.do === "back") return { state: { ...state, view: "threads", note: undefined } };
      if (action.do === "move") {
        return { state: { ...state, note: undefined, page: readerTurn(openedText(world.moot?.opened?.[state.threadId], world.now), state.page, action.dir, "last") } };
      }
      if (action.do !== "select") return { state };
      const ask = askIn(state, world);
      if (ask) {
        return { state: { ...state, view: "reply", card: newCard(ask.id), last: { from: ask.from, replyTo: ask.replyTo, reach: reach(ask) }, note: undefined } };
      }
      const unread = unreadIn(world, state.threadId);
      if (unread.length === 0) return { state };
      return { state: { ...state, note: "Marking it read." }, effects: [{ type: "moot", command: { type: "read", messageIds: unread } }] };
    }
    if (action.do === "back") return { state, leave: true };
    const threads = world.moot?.threads ?? [];
    const row = Math.min(state.row, Math.max(0, threads.length - 1));
    if (action.do === "move") return { state: { ...state, row: step(row, action.dir, threads.length) } };
    const thread = threads[row];
    return action.do === "select" && thread ? openThread({ ...state, row }, thread.id, world) : { state };
  },
  update(state, world): Step<MailboxState> {
    if (state.view === "reply" && state.card) {
      if (state.card.confirm.sending || !world.moot) return { state };
      const ask = askIn(state, world);
      if (!ask) return openThread(state, state.threadId ?? "", world, "That one was already handled.");
      const card = cardUpdate(state.card, world, state.last?.reach, ask);
      if (card === state.card && state.last?.reach === reach(ask)) return { state };
      return { state: { ...state, card, last: { from: ask.from, replyTo: ask.replyTo, reach: reach(ask) } } };
    }
    if (state.view === "thread" && state.threadId && world.moot) {
      const version = threadVersion(world, state.threadId);
      if (version !== state.fetched) return { state: { ...state, fetched: version }, effects: [openEffect(state.threadId)] };
    }
    return { state };
  },
  result(state, result, world): Step<MailboxState> {
    if (!state.card?.confirm.sending) return { state: result.ok ? { ...state, note: undefined } : { ...state, note: result.detail ?? "That did not work." } };
    if (!result.ok) return { state: { ...state, card: cardFailed(state.card, result) } };
    const note = sentNote(state.card, state.last);
    return openThread({ ...state, gone: [...state.gone, state.card.id].slice(-50) }, state.threadId ?? "", world, note);
  },
  page(state, world): Page {
    if (state.view === "reply" && state.card) {
      const ask = askIn(state, world);
      if (!ask) return problemPage(world, state.card.confirm.sending ? `Sending to ${state.last?.replyTo ?? "Moot"}...` : "That one was already handled.");
      const choices = replyChoices(ask);
      const rows = cursorRows(choices.map((choice) => choice.reply ?? choice.label), state.card.confirm.focus, INNER).text;
      return {
        boxes: [
          ...header(ask.answerable ? `Reply to ${ask.from}, ${age(ask.at, world.now)}` : ask.from, freshness(world) ?? ask.subject, world),
          body(ask.blockedReason ? `${ask.blockedReason}\n\n${rows}` : rows, READER_LINES),
          hint(cardHint(state.card, ask, choices, 1)),
        ],
      };
    }
    const trouble = problem(world);
    if (trouble) return problemPage(world, trouble);
    if (state.view === "thread" && state.threadId) {
      const ask = askIn(state, world);
      const help = ask ? `Tap ${ask.answerable ? "to reply" : "for options"}. Swipe for older.` : unreadIn(world, state.threadId).length ? "Tap marks it read. Swipe for older." : "Swipe for older. Double-tap back.";
      return threadPage(world, state.threadId, state.page, state.note ?? help);
    }
    const threads = world.moot?.threads ?? [];
    const waiting = openAsks(world, state.gone).length;
    const rows = cursorRows(threads.map((thread) => threadRow(thread, world.now)), Math.min(state.row, Math.max(0, threads.length - 1)), INNER, READER_LINES);
    return {
      boxes: [
        ...header("Moot", freshness(world) ?? (waiting ? `${waiting} waiting` : "all clear"), world),
        body(rows.text || "No threads yet.", READER_LINES),
        hint(threads.length ? "Tap to open. Double-tap back." : "Double-tap back."),
      ],
    };
  },
};

export const mailbox: MootDirection = { id: "mailbox", label: "Mailbox", surface, waiting: mootWaiting };
