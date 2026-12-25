import { visibleOptions } from "../options.js";
import { LINE_HEIGHT, paginate } from "../pages.js";
import type { GateOptionView, OrreryInboxItem } from "../protocol.js";
import { oneLine } from "../text.js";
import { SEND_TIMER, TIMING, confirmMove, confirmSelect, confirmTurn, disarm, expire, isArmed, newConfirm, release, type Confirm } from "./confirm.js";
import { askAge, sourceLine, tagOf } from "./data.js";
import { clip, hint, INNER, MARK, optionRow, page, text } from "./draw.js";
import type { Box, Step, Surface, World } from "./screen.js";

/** More than this does not fit side by side. The rest stay on the computer. */
export const GATE_OPTIONS = 3;

export interface GateState {
  id: string;
  /** Kept here so the ask stays readable while its answer is on the way. */
  item?: OrreryInboxItem;
  confirm: Confirm;
  page: number;
}

/** What a skin needs to draw. All the rules live in `createGate`. */
export interface GateView {
  item: OrreryInboxItem;
  /** "Ask   Fix the parser   2m" */
  tag: string;
  /** The page of the question being read. */
  question: string;
  source: string;
  options: GateOptionView[];
  focus: number;
  armed: boolean;
  /** Confirmed. It may still be waiting out the moment in which it can be stopped. */
  sending: boolean;
  /** What the armed option will do. */
  confirmText: string;
  /** What to do next, or what just went wrong. */
  hint: string;
  /** Set when the glasses cannot answer this one. */
  blocked?: string;
  /** False on an early page of a long question. The options wait for the last page. */
  ready: boolean;
}

export interface GateSkin {
  /** Width and lines for the question. */
  px: number;
  lines(options: number): number;
  draw(view: GateView, world: World): Box[];
}

export function createGate(skin: GateSkin): Surface<GateState> {
  const find = (id: string, world: World) =>
    world.inbox?.items.find((item): item is OrreryInboxItem => item.kind === "orrery" && item.id === id);
  const options = (item: OrreryInboxItem) => visibleOptions(item.options).slice(0, GATE_OPTIONS);
  const pagesOf = (item: OrreryInboxItem) => paginate(item.question, skin.px, skin.lines(options(item).length));

  return {
    start(world, id = "") {
      const item = find(id, world);
      // A destructive choice is never where the arrow starts.
      const focus = item ? Math.max(0, options(item).findIndex((option) => !option.destructive)) : 0;
      return { id, item, confirm: { ...newConfirm(), focus }, page: 0 };
    },

    input(state, input, world) {
      const { item, confirm } = state;
      const action = input.action;
      if (action.do === "back") {
        if (isArmed(confirm) && !confirm.sending) return { state: { ...state, confirm: disarm(confirm) } };
        return { state, leave: true };
      }
      if (action.do === "pause" || action.do === "talk") return { state: { ...state, confirm: disarm(confirm) } };
      if (!item) return { state };
      if (action.do === "timer") return action.token === SEND_TIMER ? send(state, item, world, input.at) : { state };
      if (action.do !== "move" && action.do !== "select") return { state };
      if (confirm.sending || confirm.held) return { state };

      const last = pagesOf(item).length - 1;
      const at = Math.min(state.page, last);
      const turn = (to: number): Step<GateState> => ({
        state: { ...state, page: to, confirm: confirmTurn(confirm, input.at) },
      });
      if (action.do === "move") {
        if (action.dir === "down" && at < last) return turn(at + 1);
        if (action.dir === "up" && at > 0) return turn(at - 1);
        if (!item.answerable) return { state };
        return { state: { ...state, confirm: confirmMove(confirm, action.dir, options(item).length, input.at) } };
      }
      // Nothing can be picked before the whole question has been on screen.
      if (at < last) return turn(at + 1);
      if (!item.answerable) return { state };
      const option = options(item)[confirm.focus];
      if (!option) return { state };
      const next = confirmSelect(confirm, option.id, input, world);
      return {
        state: { ...state, confirm: next.state },
        ...(next.hold ? { effects: [{ type: "timer", token: SEND_TIMER, ms: TIMING.holdMs }] } : {}),
      };
    },

    update(state, world) {
      const confirm = expire(state.confirm, world.now);
      if (confirm.sending || !world.inbox?.orrery.ok) return { state: { ...state, confirm } };
      const item = find(state.id, world);
      if (!item) {
        if (!state.item) return { state };
        return { state, leave: true, receipt: `${oneLine(state.item.runName)} was answered elsewhere.` };
      }
      if (!state.item || same(item, state.item)) return { state: { ...state, item, confirm } };
      // The ask changed under the finger, so any choice made on the old text is off.
      const focus = Math.min(confirm.focus, Math.max(0, options(item).length - 1));
      return { state: { ...state, item, confirm: { ...disarm(confirm, "This ask just changed."), focus } } };
    },

    result(state, result) {
      const { item, confirm } = state;
      if (!result.ok) return { state: { ...state, confirm: { focus: confirm.focus, note: result.detail ?? "Not sent. Try again." } } };
      const option = item && options(item).find((entry) => entry.id === confirm.sending);
      const sent = item ? `${oneLine(option?.label ?? "Answered")}: ${oneLine(item.runName)}.` : "Answered.";
      return { state, leave: true, receipt: result.detail ? `${sent} ${result.detail}` : sent };
    },

    page(state, world) {
      const { item, confirm } = state;
      if (!item) return page(text("title", 0, "That ask is gone"), text("body", 50, "It was answered, or its run ended.", { level: 2 }), hint("Double-tap: back"));
      const all = pagesOf(item);
      const at = Math.min(state.page, all.length - 1);
      const shown = options(item);
      const ready = at === all.length - 1;
      const more = visibleOptions(item.options).length - shown.length;
      const picked = shown.find((option) => option.id === (confirm.sending ?? confirm.held ?? confirm.armed?.id));
      const view: GateView = {
        item,
        tag: [tagOf(item), oneLine(item.runName), askAge(item, world), all.length > 1 ? `${at + 1} of ${all.length}` : ""].filter(Boolean).join("   "),
        question: all[at] ?? "",
        source: more > 0 ? `${more} more on the computer` : sourceLine(item, world),
        options: shown,
        focus: confirm.focus,
        armed: Boolean(picked),
        sending: Boolean(confirm.sending ?? confirm.held),
        confirmText: picked ? consequence(picked, item) : "",
        hint: "",
        blocked: item.answerable ? undefined : (item.blockedReason ?? "Answer this on the computer."),
        ready,
      };
      view.hint = hintFor(view, confirm, world);
      return page(...skin.draw(view, world));
    },
  };

  function send(state: GateState, item: OrreryInboxItem, world: World, at: number): Step<GateState> {
    if (!world.online && state.confirm.held) return { state: { ...state, confirm: disarm(state.confirm, "Not connected. Nothing was sent.") } };
    const next = release(state.confirm, at);
    if (!next.send) return { state: { ...state, confirm: next.state } };
    return {
      state: { ...state, confirm: next.state },
      effects: [{ type: "answer", requestId: item.id, runId: item.runId, optionId: next.send }],
    };
  }
}

function same(a: OrreryInboxItem, b: OrreryInboxItem): boolean {
  const key = (item: OrreryInboxItem) => JSON.stringify([item.question, item.answerable, item.liveState, item.options]);
  return key(a) === key(b);
}

function consequence(option: GateOptionView, item: OrreryInboxItem): string {
  const lead = option.destructive ? `${MARK.failed} ` : "";
  return `${lead}${oneLine(option.label)}?\n${oneLine(option.consequence ?? `${item.runName} gets this answer.`)}`;
}

function hintFor(view: GateView, confirm: Confirm, world: World): string {
  if (confirm.sending) return "Sending";
  if (confirm.held) return "Sending. Double-tap: stop";
  if (confirm.note) return confirm.note;
  if (view.armed) return "Swipe to change      Double-tap: back";
  if (!world.online) return "Not connected. Answers are off.";
  if (!view.ready) return "Tap or swipe to read on";
  if (view.blocked) return "Double-tap: back";
  return "Swipe to choose      Tap to pick";
}

/** The arrow line under the question, or what stands in for it. */
export function answerLine(view: GateView, px = INNER): string {
  if (view.armed) return view.sending ? "" : "Tap again to send";
  if (view.blocked || !view.ready) return "";
  return optionRow(view.options.map((option) => option.label), view.focus, px);
}

const FULL_LINES = 5;

/** The whole canvas for one ask. */
export const gateScreen = createGate({
  px: INNER,
  lines: () => FULL_LINES,
  draw(view) {
    const tag = text("tag", 0, clip(view.tag, INNER, 1), { h: LINE_HEIGHT + 2, level: 2 });
    if (view.armed) {
      return [
        tag,
        text("question", 38, clip(view.question, INNER, 2), { h: 2 * LINE_HEIGHT + 2, level: 1 }),
        text("confirm", 102, clip(view.confirmText, INNER - 24, 3), { h: 3 * LINE_HEIGHT + 26, border: 2, radius: 8, pad: 10 }),
        text("options", 214, answerLine(view), { h: LINE_HEIGHT + 2 }),
        hint(view.hint),
      ];
    }
    return [
      tag,
      text("question", 38, view.question, { h: FULL_LINES * LINE_HEIGHT + 2 }),
      text("source", 180, clip(view.blocked && view.ready ? view.blocked : view.source, INNER, 1), { h: LINE_HEIGHT + 2, level: 2 }),
      text("options", 214, answerLine(view), { h: LINE_HEIGHT + 2 }),
      hint(view.hint),
    ];
  },
});

