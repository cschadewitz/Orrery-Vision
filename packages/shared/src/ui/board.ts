import { LINE_HEIGHT, maxLines } from "../pages.js";
import { currentStep, moving, needs, pullsLine, trouble, waitingItems } from "./data.js";
import { clip, cursorRows, fit, hint, INNER, MARK, page, text } from "./draw.js";
import { answerLine, createGate, type GateView } from "./gate.js";
import { homeInput, settle, spotIndex, waitingStops, type Spot, type Stop } from "./home.js";
import type { Box, OrreryDirection, Page, World } from "./screen.js";

const ROWS = 6;
const TOP = 36;
const LIST_H = ROWS * LINE_HEIGHT + 2;
const RIGHT = 300;

/** The whole system at a glance. One arrow runs through the asks, the moving runs, then pull requests. */
export const board: OrreryDirection = {
  id: "board",
  label: "Board",
  home: {
    start: (world): Spot => settle({ index: 0 }, stops(world)),
    input: (state: Spot, input, world) => homeInput(state, input, world, stops(world)),
    update: (state: Spot, world) => ({ state: settle(state, stops(world)) }),
    page: draw,
  },
  gate: createGate({ px: 358, lines: (options) => maxLines(266) - 5 - (options > 2 ? options - 1 : 0), draw: beside }),
};

function stops(world: World): Stop[] {
  return [
    ...waitingStops(world),
    ...moving(world).map((run): Stop => ({ key: `run:${run.id}`, open: { to: "run", id: run.id } })),
    { key: "pulls", open: { to: "pulls" } },
  ];
}

function draw(state: Spot, world: World): Page {
  const asks = waitingItems(world);
  const going = moving(world);
  const at = spotIndex(state, stops(world));
  const wrong = trouble(world);
  const left = asks.length ? cursorRows(asks.map((item) => `${item.tag}  ${item.title}`), at, 270, ROWS).text : (wrong?.detail ?? "All clear.");
  const names = cursorRows(going.map((run) => run.name), at - asks.length, 158, ROWS);
  const steps = going.slice(names.from, names.from + ROWS).map((run) => fit(currentStep(run)?.step.label ?? run.phase, 104));
  const onPulls = at === asks.length + going.length;
  const news = world.arrived ? `${MARK.asking} ${world.arrived}` : world.receipt ? `${MARK.done}  ${world.receipt}` : "";
  const next = asks[at] ? `Tap to open: ${asks[at]?.title}` : onPulls ? "Tap for pull requests" : "Tap for steps";
  return page(
    text("title", 0, asks.length ? needs(asks.length) : "Needs you", { w: 270, h: LINE_HEIGHT + 2 }),
    text("moving", 0, wrong ? wrong.title : `Moving  ${going.length}`, { x: RIGHT, w: 268, h: LINE_HEIGHT + 2, level: wrong ? 4 : 3 }),
    text("asks", TOP, left, { w: 270, h: LIST_H, level: world.online ? 4 : 1 }),
    text("line", 0, " ", { x: 286, w: 2, h: 212, border: 1, level: 2 }),
    text("runs", TOP, going.length ? names.text : "Nothing is moving.", { x: RIGHT - 6, w: going.length ? 160 : 274, h: LIST_H, level: 2 }),
    ...(going.length ? [text("steps", TOP, steps.join("\n"), { x: 462, w: 106, h: LIST_H, level: 2 })] : []),
    text("pulls", 222, fit(`${onPulls ? `${MARK.cursor} ` : ""}${pullsLine(world)}`, INNER), { h: LINE_HEIGHT + 2, level: 3 }),
    news ? { ...hint(news), level: world.arrived ? 4 : 2 } : hint(world.online ? next : "Tap to retry"),
  );
}

/** The ask opens beside the list, which stays in view. Everything in the panel is one box, so it never flickers. */
function beside(view: GateView, world: World): Box[] {
  const asks = waitingItems(world);
  const focus = asks.findIndex((item) => item.key === `orrery:${view.item.id}`);
  const answer = view.armed || view.options.length <= 2 ? answerLine(view, 350) : tall(view);
  const body = view.armed ? clip(view.confirmText, 350, 5) : view.question;
  const extra = view.blocked && view.ready ? clip(view.blocked, 350, 2) : answer;
  const panel = [fit(view.tag, 350), body, "", extra, "", fit(view.hint, 350)].join("\n");
  return [
    text("title", 0, asks.length ? needs(asks.length) : "Needs you", { w: 180, h: LINE_HEIGHT + 2, level: 2 }),
    text("asks", TOP, cursorRows(asks.map((item) => item.title), focus, 178, 8).text, { w: 180, h: 8 * LINE_HEIGHT + 2, level: 2 }),
    text("panel", 0, panel, { x: 196, w: 380, h: 288, border: 1, radius: 8, pad: 10, capture: true }),
  ];
}

function tall(view: GateView): string {
  if (view.blocked || !view.ready) return "";
  return cursorRows(view.options.map((option) => option.label), view.focus, 350, view.options.length).text;
}

