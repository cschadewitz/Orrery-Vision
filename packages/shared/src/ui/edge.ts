import { LINE_HEIGHT } from "../pages.js";
import { oneLine } from "../text.js";
import { askAge, moving, needs, pulls, checkText, trouble, waitingItems } from "./data.js";
import { clip, fit, hint, INNER, MARK, page, text } from "./draw.js";
import { answerLine, createGate, type GateView } from "./gate.js";
import { homeInput, settle, spotIndex, waitingStops, type Spot } from "./home.js";
import type { Box, OrreryDirection, Step, World } from "./screen.js";

interface EdgeState extends Spot {
  /** Two lines are up instead of one. */
  peek?: boolean;
  /** The notice came by itself, so it also goes by itself. */
  until?: number;
  /** Asks that were already announced. */
  seen: string[];
}

const NOTICE_MS = 30_000;

/** One line at the bottom, so the rest of the view stays clear. Two when something arrives. */
export const edge: OrreryDirection = {
  id: "edge",
  label: "Edge line",
  home: {
    start: (world): EdgeState => ({ index: 0, seen: waitingStops(world).map((stop) => stop.key) }),
    input(state: EdgeState, input, world): Step<EdgeState> {
      const all = waitingStops(world);
      if (input.action.do === "back") {
        return state.peek ? { state: rest(state) } : { state, leave: true };
      }
      if (input.action.do === "move") {
        // Something that announced itself goes away with a swipe.
        if (state.until !== undefined) return { state: rest(state) };
        if (!state.peek) return all.length ? { state: { ...settle({ ...state, index: input.action.dir === "down" ? 0 : all.length - 1, key: undefined }, all), peek: true } } : { state, open: { to: "places" } };
        const step = homeInput(state, input, world, all);
        return step.open ? { ...step, state: rest(state) } : step;
      }
      if (input.action.do !== "select") return { state };
      const step = homeInput(state.peek ? state : { ...state, index: 0, key: undefined }, input, world, all);
      return step.open ? { ...step, state: rest(state) } : step;
    },
    update(state: EdgeState, world): Step<EdgeState> {
      const all = waitingStops(world);
      const keys = all.map((stop) => stop.key);
      const fresh = keys.find((key) => !state.seen.includes(key));
      const seen = fresh || state.seen.some((key) => !keys.includes(key)) ? keys : state.seen;
      if (fresh && !state.peek) return { state: { seen, key: fresh, index: keys.indexOf(fresh), peek: true, until: world.now + NOTICE_MS } };
      const gone = state.peek && !keys.includes(state.key ?? "");
      if (gone || (state.until !== undefined && world.now >= state.until)) return { state: rest({ ...state, seen }) };
      return { state: seen === state.seen ? settle(state, all) : { ...settle(state, all), seen } };
    },
    page(state: EdgeState, world) {
      const all = waitingItems(world);
      const item = state.peek ? all[spotIndex(state, all)] : undefined;
      const wrong = trouble(world);
      if (item) {
        const news = state.until !== undefined;
        const lead = `${MARK.asking}  ${news ? "New: " : ""}${item.tag}   ${item.title}   ${askAge(item, world)}`;
        return page(text("notice", 228, fit(lead, INNER), { h: LINE_HEIGHT + 2 }), { ...hint(news ? "Tap to open      Swipe to put away" : `Tap to open      Swipe: ${nextName(state, world)}`), capture: true });
      }
      const first = wrong && !world.online ? `${wrong.title}. Tap to retry.` : world.receipt ? `${MARK.done}  ${world.receipt}` : "";
      return page(text("notice", 228, fit(first, INNER), { h: LINE_HEIGHT + 2, level: 2 }), { ...hint(line(world)), capture: true });
    },
  },
  gate: createGate({ px: INNER, lines: () => 2, draw: low }),
};

function rest(state: EdgeState): EdgeState {
  return { index: 0, seen: state.seen };
}

function nextName(state: EdgeState, world: World): string {
  const all = waitingItems(world);
  const next = all[spotIndex(state, all) + 1];
  return next ? oneLine(next.title) : "places";
}

function line(world: World): string {
  if (world.inbox && !world.inbox.orrery.ok) return "Orrery is down";
  const failing = pulls(world).filter((pull) => pull.ci === "failing");
  const first = failing[0];
  const ci = failing.length === 1 && first ? `${MARK.failed}  #${first.number} ${checkText(first)}` : failing.length ? `${MARK.failed}  ${failing.length} failing` : "";
  return [needs(waitingItems(world).length), `${moving(world).length} moving`, ci].filter(Boolean).join("      ");
}

/** The lower half only. Arming swaps the words in place, so nothing jumps. */
function low(view: GateView): Box[] {
  const body = view.armed ? clip(view.confirmText, INNER, 2) : view.question;
  const answer = view.blocked && view.ready ? clip(view.blocked, INNER, 1) : answerLine(view);
  return [
    text("tag", 116, fit(view.tag, INNER), { h: LINE_HEIGHT + 2, level: 2 }),
    text("question", 146, body, { h: 2 * LINE_HEIGHT + 2 }),
    text("options", 214, answer, { h: LINE_HEIGHT + 2 }),
    hint(view.hint),
  ];
}
