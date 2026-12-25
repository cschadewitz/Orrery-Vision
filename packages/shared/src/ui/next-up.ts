import { LINE_HEIGHT } from "../pages.js";
import { oneLine } from "../text.js";
import { askAge, moving, needs, phaseText, pullsLine, runs, track, trouble, waitingItems } from "./data.js";
import { clip, fit, header, hint, INNER, MARK, page, text } from "./draw.js";
import { homeInput, settle, spotIndex, waitingStops, type Spot } from "./home.js";
import type { Box, OrreryDirection, Page, World } from "./screen.js";

/** One card at a time, the most urgent first. */
export const nextUp: OrreryDirection = {
  id: "next-up",
  label: "Next up",
  home: {
    start: (world): Spot => settle({ index: 0 }, waitingStops(world)),
    input: (state: Spot, input, world) => homeInput(state, input, world, waitingStops(world)),
    update: (state: Spot, world) => ({ state: settle(state, waitingStops(world)) }),
    page: (state: Spot, world) => (waitingItems(world).length === 0 ? quiet(world) : card(state, world)),
  },
};

/** The same boxes on every card, so going to the next one does not flicker. */
function frame(title: string, status: string, world: World, body: { note?: string; tag: string; question: string; source: string; dim?: boolean; hint: string }): Page {
  return page(
    ...header(title, status, world),
    text("receipt", 34, fit(body.note ?? "", INNER), { h: LINE_HEIGHT + 2, level: 2 }),
    text("tag", 70, fit(body.tag, INNER), { h: LINE_HEIGHT + 2, level: 2 }),
    text("question", 100, clip(body.question, INNER, 4), { h: 4 * LINE_HEIGHT + 2, level: body.dim ? 1 : 4 }),
    text("source", 218, fit(body.source, INNER), { h: LINE_HEIGHT + 2, level: 2 }),
    hint(body.hint),
  );
}

function card(state: Spot, world: World): Page {
  const all = waitingItems(world);
  const at = spotIndex(state, all);
  const item = all[at];
  if (!item) return quiet(world);
  const after = all[at + 1];
  const wrong = trouble(world);
  return frame(needs(all.length), wrong?.title ?? `${at + 1} of ${all.length}`, world, {
    note: world.receipt ? `${MARK.done}  ${world.receipt}` : "",
    tag: `${item.tag}   ${item.title}   ${askAge(item, world)}`,
    question: item.question,
    source: wrong ? "The bridge is not answering. Answers are off." : (item.detail ?? ""),
    dim: Boolean(wrong),
    hint: world.online ? `Tap to open      Swipe: ${after ? oneLine(after.title) : "places"}` : "Tap to retry",
  });
}

function quiet(world: World): Page {
  const wrong = trouble(world);
  const on = moving(world).slice(0, 5);
  const rest = runs(world).length - on.length;
  const boxes: Box[] = [
    ...header(wrong && world.online ? "Orrery" : needs(0), wrong?.title ?? "", world),
    text("receipt", 34, world.receipt ? fit(`${MARK.done}  ${world.receipt}`, INNER) : "", { h: LINE_HEIGHT + 2, level: 2 }),
  ];
  const body = wrong ? wrong.detail : on.length ? on.map((run) => fit(run.name, 210)).join("\n") : "No runs are moving.";
  const side = wrong ? "" : on.map((run) => fit([track(run), phaseText(run, world)].filter(Boolean).join("  "), 330)).join("\n");
  return page(
    ...boxes,
    text("names", 70, body, { w: wrong || !on.length ? INNER : 220, h: 5 * LINE_HEIGHT + 2, level: 3 }),
    ...(side ? [text("tracks", 70, side, { x: 228, w: 340, h: 5 * LINE_HEIGHT + 2, level: 2 })] : []),
    text("pulls", 218, fit([rest > 0 && on.length ? `${rest} more runs` : "", pullsLine(world)].filter(Boolean).join("      "), INNER), { h: LINE_HEIGHT + 2, level: 2 }),
    hint(world.online ? "Tap for places" : "Tap to retry"),
  );
}
