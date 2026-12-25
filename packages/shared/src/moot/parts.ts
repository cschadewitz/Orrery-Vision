import type { Input } from "../input.js";
import { measureTextWrap } from "@evenrealities/pretext";
import { LINE_HEIGHT, paginate } from "../pages.js";
import { glassesText } from "../text.js";
import { formatElapsed, oneLine } from "../text.js";
import { confirmMove, confirmSelect, disarm, expire, isArmed, newConfirm, release, SEND_TIMER, TIMING, type Confirm } from "../ui/confirm.js";
import { header, hint, INNER, MARK, optionRow, text } from "../ui/draw.js";
import type { Box, Page, Result, UiEffect, Waiting, World } from "../ui/screen.js";
import type { MootAsk, MootCommand, MootMessage, MootOpened } from "./protocol.js";

/** A choice under a message. One with `reply` or `read` changes something, so it takes two taps. The rest only navigate. */
export interface Choice {
  id: string;
  label: string;
  help: string;
  reply?: string;
  read?: boolean;
}

export const YES: Choice = { id: "yes", label: "Yes", help: "Tap to answer yes.", reply: "Yes." };
export const NO: Choice = { id: "no", label: "No", help: "Tap to answer no.", reply: "No." };
export const NOT_NOW: Choice = { id: "not-now", label: "Not now", help: "Asks to be asked again tomorrow.", reply: "Not now. Ask me again tomorrow." };
export const DONE: Choice = { id: "done", label: "Mark read", help: "Marks it read without an answer.", read: true };
export const REPLIES: readonly Choice[] = [YES, NO, NOT_NOW];

export const BODY_Y = 32;
export const OPTIONS_Y = 228;
/** Lines of a message above the choices, and on a page without any. */
export const CARD_LINES = 7;
export const READER_LINES = 8;

// ---------------------------------------------------------------------------
// Reading the world
// ---------------------------------------------------------------------------

/** `gone` holds messages handled here that the bridge has not dropped yet. */
export function openAsks(world: World, gone: readonly string[] = []): MootAsk[] {
  return (world.moot?.asks ?? []).filter((ask) => !gone.includes(ask.id));
}

export function age(at: string, now: number): string {
  const then = Date.parse(at);
  return formatElapsed(Number.isFinite(then) ? now - then : 0, "coarse");
}

export function names(messages: readonly MootMessage[]): string {
  return [...new Set(messages.map((message) => message.from))].join(", ");
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Why nothing can be shown, or undefined when Moot is there. */
export function problem(world: World): string | undefined {
  const moot = world.moot;
  if (!moot) return "Waiting for the bridge.";
  if (!moot.configured) return "Moot is not set up on the bridge. Add MOOT_URL and MOOT_TOKEN there.";
  const empty = moot.asks.length + moot.updates.length + moot.threads.length === 0;
  if (!moot.ok && empty) return `Moot can't be read. ${moot.error ?? ""}`.trim();
  return undefined;
}

/** For the header: old data must not look current. */
export function freshness(world: World): string | undefined {
  if (!world.online) return `offline ${formatElapsed(world.now - world.lastSeen, "coarse")}`;
  if (world.moot && !world.moot.ok) return `Moot down ${age(world.moot.asOf, world.now)}`;
  return undefined;
}

export function askWaiting(ask: MootAsk, now: number): Waiting {
  return {
    key: `moot:${ask.id}`,
    source: "moot",
    tag: "Moot",
    title: `${ask.from}, ${ask.subject}`,
    question: ask.body,
    detail: ask.kind === "group" ? `group of ${ask.people}` : undefined,
    waitingMs: Math.max(0, now - Date.parse(ask.at) || 0),
    urgent: false,
    open: { to: "moot", focus: ask.id },
  };
}

/** One row for all of Moot. Its key follows the newest ask, so another one counts as news. */
export function mootWaiting(world: World): Waiting[] {
  const asks = openAsks(world);
  const oldest = asks[0];
  const newest = asks[asks.length - 1];
  if (!oldest || !newest) return [];
  if (asks.length === 1) return [askWaiting(oldest, world.now)];
  return [
    {
      ...askWaiting(oldest, world.now),
      key: `moot:${newest.id}`,
      title: `${asks.length} need you: ${names(asks)}`,
      question: asks.map((ask) => `${ask.from}, ${ask.subject}`).join("\n"),
      detail: undefined,
      open: { to: "moot" },
    },
  ];
}

// ---------------------------------------------------------------------------
// Paging
// ---------------------------------------------------------------------------

const paged = new Map<string, string[]>();

/** Screens are drawn every second, and wrapping a long thread is slow. */
export function pagesOf(value: string, lines: number, fill: "first" | "last" = "first"): string[] {
  const key = `${fill}:${lines}:${value}`;
  const known = paged.get(key);
  if (known) return known;
  const pages = fill === "last" ? pagesFromEnd(value, lines) : paginate(value, INNER, lines);
  if (paged.size >= 24) paged.delete(paged.keys().next().value as string);
  paged.set(key, pages);
  return pages;
}

/** Pages filled from the end, so a thread that opens on its newest page shows a full one. */
function pagesFromEnd(value: string, lines: number): string[] {
  let rest = glassesText(value).replace(/\n{3,}/g, "\n\n").trim();
  const pages: string[] = [];
  while (rest && measureTextWrap(rest, INNER).lineCount > lines) {
    const starts = [...rest.matchAll(/\s+/g)].map((gap) => gap.index + gap[0].length);
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (measureTextWrap(rest.slice(starts[middle]), INNER).lineCount <= lines) high = middle;
      else low = middle + 1;
    }
    // Start at a whole message when that still fills half the page.
    const message = starts.find((at, index) => index >= low && rest.slice(0, at).endsWith("\n\n"));
    const whole = message !== undefined && measureTextWrap(rest.slice(message), INNER).lineCount * 2 >= lines;
    const start = whole ? message : starts[low];
    // One word longer than a page: cut it from the front instead.
    if (start === undefined) return [...paginate(rest, INNER, lines), ...pages];
    pages.unshift(rest.slice(start));
    rest = rest.slice(0, start).trimEnd();
  }
  return rest || pages.length === 0 ? [rest, ...pages] : pages;
}

export function messageBody(message: MootMessage): string {
  return message.cut ? `${message.body}\n\nThe rest is in Moot.` : message.body;
}

/** What the glasses keep of a thread. Wrapping gets slow long before a thread gets this long. */
const THREAD_CHARS = 6000;

export function threadText(messages: readonly MootMessage[], older: boolean, now: number): string {
  const parts: string[] = [];
  let size = 0;
  let index = messages.length - 1;
  for (; index >= 0; index -= 1) {
    const message = messages[index]!;
    const part = `${message.mine ? "You" : message.from} ${age(message.at, now)}: ${messageBody(message)}`;
    if (parts.length > 0 && size + part.length > THREAD_CHARS) break;
    parts.unshift(part);
    size += part.length;
  }
  if (index >= 0 || older) parts.unshift("Older messages are in Moot.");
  return parts.join("\n\n") || "This thread is empty.";
}

export function openedText(opened: MootOpened | undefined, now: number): string {
  if (!opened) return "Opening the thread...";
  if (!opened.page) return `The thread can't be read. ${opened.error}`;
  return threadText(opened.page.messages, opened.page.older, now);
}

/** Names one version of a thread. A screen fetches the thread again when this changes. */
export function threadVersion(world: World, id: string): string {
  return `${id}@${world.moot?.threads.find((thread) => thread.id === id)?.lastAt ?? ""}`;
}

export const openEffect = (threadId: string): UiEffect => ({ type: "moot", command: { type: "open", threadId } });

export function turn(page: number, dir: "up" | "down", count: number): number {
  return Math.max(0, Math.min(count - 1, page + (dir === "down" ? 1 : -1)));
}

/** A page of text with no choices. Page -1 is the last one. */
export function readerPage(world: World, title: string, status: string, value: string, page: number, help: string, fill?: "first" | "last"): Page {
  const pages = pagesOf(value, READER_LINES, fill);
  const index = page < 0 ? pages.length - 1 : Math.min(page, pages.length - 1);
  return {
    boxes: [
      ...header(title, freshness(world) ?? status, world),
      body(pages[index] ?? "", READER_LINES),
      hint(pages.length > 1 ? `${index + 1}/${pages.length}  ${help}` : help),
    ],
  };
}

export function readerTurn(value: string, page: number, dir: "up" | "down", fill?: "first" | "last"): number {
  const count = pagesOf(value, READER_LINES, fill).length;
  return turn(page < 0 ? count - 1 : Math.min(page, count - 1), dir, count);
}

export function body(value: string, lines: number): Box {
  return text("body", BODY_Y, value, { h: lines * LINE_HEIGHT + 2, capture: true });
}

export function problemPage(world: World, message: string): Page {
  return { boxes: [...header("Moot", freshness(world) ?? "", world), body(message, READER_LINES), hint("Double-tap back.")] };
}

// ---------------------------------------------------------------------------
// Answering
// ---------------------------------------------------------------------------

export interface Card {
  id: string;
  page: number;
  confirm: Confirm;
  /** Names the running hold timer, so one from an answer that was undone cannot release the next. */
  token?: string;
  /** A stray extra tap after sending must not act on what comes next. */
  quietUntil?: number;
  /** What a hold in progress was agreed to reach. */
  reaches?: string;
}

export interface CardStep {
  card: Card;
  effects?: UiEffect[];
  /** A choice that only navigates. */
  chose?: string;
  back?: boolean;
}

export const newCard = (id: string, focus = 0, note?: string, quietUntil?: number): Card => ({
  id,
  page: 0,
  confirm: { ...newConfirm(), focus, note },
  quietUntil,
});

export const reach = (ask: MootAsk): string => `${ask.replyPrefix}|${ask.replyTo}`;

export function cardInput(card: Card, input: Input, world: World, ask: MootAsk, choices: readonly Choice[], pageCount: number): CardStep {
  const { confirm } = card;
  const { action } = input;
  const page = Math.min(card.page, pageCount - 1);
  switch (action.do) {
    case "move": {
      if (confirm.held || confirm.sending) return { card };
      const next = turn(page, action.dir, pageCount);
      // Going back to earlier text also goes back to the first choice, so nothing is picked out of sight.
      if (next !== page) return { card: { ...card, page: next, confirm: { focus: action.dir === "up" ? 0 : confirm.focus, movedAt: input.at } } };
      if (page < pageCount - 1) return { card: { ...card, confirm: { ...disarm(confirm), movedAt: input.at } } };
      const onlyPage = pageCount === 1;
      if (action.dir === "up" && !onlyPage) return { card };
      return { card: { ...card, page, confirm: confirmMove(confirm, action.dir, choices.length, input.at) } };
    }
    case "select": {
      if (card.quietUntil !== undefined && input.at < card.quietUntil) return { card };
      const choice = choices[Math.min(confirm.focus, choices.length - 1)];
      if (!choice) return { card };
      if (!choice.reply && !choice.read) return confirm.held || confirm.sending ? { card } : { card, chose: choice.id };
      if (page < pageCount - 1) {
        return { card: { ...card, page: page + 1, confirm: { ...disarm(confirm), movedAt: input.at } } };
      }
      if (world.moot && !world.moot.ok) return { card: { ...card, confirm: disarm(confirm, "Moot can't be reached. Nothing was sent.") } };
      const picked = confirmSelect(confirm, choice.id, input, world);
      if (!picked.hold) return { card: { ...card, page, confirm: picked.state } };
      const token = `${SEND_TIMER}:${input.at}`;
      return {
        card: { ...card, page, confirm: picked.state, token, reaches: reach(ask) },
        effects: [{ type: "timer", token, ms: TIMING.holdMs }],
      };
    }
    case "timer": {
      if (action.token !== card.token) return { card };
      if (!world.online || world.moot?.ok === false) return { card: { ...card, token: undefined, confirm: disarm(confirm, "Connection lost. Nothing was sent.") } };
      if (card.reaches !== reach(ask)) return { card: { ...card, token: undefined, confirm: disarm(confirm, CHANGED) } };
      const released = release(confirm);
      const choice = choices.find((item) => item.id === released.send);
      const next = { ...card, token: undefined, confirm: released.state };
      if (!choice) return { card: next };
      return { card: next, effects: [{ type: "moot", command: commandFor(ask, choice) }] };
    }
    case "back":
      if (isArmed(confirm)) return { card: { ...card, token: undefined, confirm: disarm(confirm) } };
      return { card, back: true };
    case "talk":
      return action.phase === "stop" ? { card } : { card: { ...card, token: undefined, confirm: disarm(confirm, "Voice answers aren't built yet.") } };
    default:
      return { card: { ...card, token: undefined, confirm: disarm(confirm) } };
  }
}

const CHANGED = "Who this reaches has changed. Check it.";

/** Call from `update`. */
export function cardUpdate(card: Card, world: World, before: string | undefined, ask: MootAsk): Card {
  if (card.confirm.sending) return card;
  if (before !== undefined && before !== reach(ask) && isArmed(card.confirm)) {
    return { ...card, token: undefined, confirm: disarm(card.confirm, CHANGED) };
  }
  if (!world.online && isArmed(card.confirm)) {
    return { ...card, token: undefined, confirm: disarm(card.confirm, "Connection lost. Nothing was sent.") };
  }
  const confirm = expire(card.confirm, world.now);
  return confirm === card.confirm ? card : { ...card, confirm };
}

export function cardFailed(card: Card, result: Result): Card {
  return { ...card, confirm: { focus: card.confirm.focus, note: `Not sent. ${result.detail ?? "Try again."}` } };
}

export function sentNote(card: Card, ask: { from: string; replyTo: string } | undefined): string {
  if (card.confirm.sending === DONE.id) return "Marked read.";
  return ask ? `Sent to ${ask.replyTo}.` : "Sent.";
}

export function cardHint(card: Card, ask: MootAsk, choices: readonly Choice[], pageCount: number): string {
  const { confirm } = card;
  const choice = choices[Math.min(confirm.focus, choices.length - 1)];
  const page = Math.min(card.page, pageCount - 1);
  if (confirm.sending) return choice?.read ? "Marking it read..." : `Sending to ${ask.replyTo}...`;
  if (confirm.held) return choice?.read ? "Marking it read. Double-tap stops it." : `Sending to ${ask.replyTo}. Double-tap stops it.`;
  if (confirm.armed && choice) return choice.read ? "Tap again to mark it read." : `Tap again: "${ask.replyPrefix}${choice.reply}" to ${ask.replyTo}`;
  if (confirm.note) return confirm.note;
  if (page < pageCount - 1) return `${page + 1}/${pageCount}  Swipe down for more.`;
  return `${pageCount > 1 ? `${page + 1}/${pageCount}  ` : ""}${choice?.help ?? "Double-tap back."}`;
}

export function askBody(ask: MootAsk): string {
  return ask.blockedReason ? `${ask.blockedReason}\n\n${messageBody(ask)}` : messageBody(ask);
}

export const cardPages = (ask: MootAsk): number => pagesOf(askBody(ask), CARD_LINES).length;

export function cardPage(card: Card, world: World, ask: MootAsk, choices: readonly Choice[], title: string): Page {
  const pages = pagesOf(askBody(ask), CARD_LINES);
  const page = Math.min(card.page, pages.length - 1);
  const where = ask.kind === "group" ? `${ask.subject}, group of ${ask.people}` : ask.subject;
  return {
    boxes: [
      ...header(title, freshness(world) ?? where, world),
      body(pages[page] ?? "", CARD_LINES),
      text("options", OPTIONS_Y, optionRow(choices.map((choice) => choice.label), Math.min(card.confirm.focus, choices.length - 1)), { h: LINE_HEIGHT + 2 }),
      hint(cardHint(card, ask, choices, pages.length)),
    ],
  };
}

function commandFor(ask: MootAsk, choice: Choice): MootCommand {
  if (choice.reply === undefined) return { type: "read", messageIds: [ask.id] };
  return { type: "reply", messageId: ask.id, text: choice.reply, replyKey: replyKey(choice.reply) };
}

/**
 * The same answer to the same message always has the same key. If the first try arrived but its
 * confirmation got lost, trying again cannot post it twice.
 */
export function replyKey(value: string): string {
  let hash = 0x811c9dc5;
  for (const char of value) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193);
  return `text-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

/** A thread row. The mark says it needs an answer. */
export function threadRow(item: { subject: string; who: string; lastAt: string; needsYou: boolean; unread: number; closed: boolean }, now: number): string {
  const news = item.closed ? ", closed" : item.unread > 0 ? `, ${item.unread} new` : "";
  return oneLine(`${item.needsYou ? `${MARK.asking} ` : ""}${age(item.lastAt, now)} ${item.subject}, ${item.who}${news}`);
}
