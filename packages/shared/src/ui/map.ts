import { LINE_HEIGHT } from "../pages.js";
import type { RunProgressItem } from "../protocol.js";
import { askAge, currentStep, isAsking, needs, phaseText, runAge, runs, trouble, waitingItems } from "./data.js";
import { clip, fit, HINT_Y, MARK, page, text } from "./draw.js";
import { homeInput, settle, spotIndex, type Spot, type Stop } from "./home.js";
import { Raster } from "./raster.js";
import type { GrayImage, OrreryDirection, Page, World } from "./screen.js";

const SIZE = 288;
const CENTER = SIZE / 2;
const INNER_RING = 34;
const OUTER_RING = 134;
const TEXT = { x: 310, w: 258 };

/**
 * Orrery as an orrery. Each run is a planet. Its ring is the step it is on, first step in the
 * middle, and it lines up at the top when it waits for you.
 */
export const orreryMap: OrreryDirection = {
  id: "map",
  label: "Orrery map",
  home: {
    start: (world): Spot => settle({ index: 0 }, stops(world)),
    input: (state: Spot, input, world) => homeInput(state, input, world, stops(world)),
    update: (state: Spot, world) => ({ state: settle(state, stops(world)) }),
    page: draw,
  },
};

interface MapStop extends Stop {
  runId?: string;
  lines: [name: string, state: string, age: string];
  hint: string;
}

/** What waits for the person first, then every other run. */
function stops(world: World): MapStop[] {
  const asks = waitingItems(world).map((item): MapStop => {
    const ask = item.open.to === "gate" ? item.open.id : undefined;
    const runId = world.inbox?.items.find((entry) => entry.kind === "orrery" && entry.id === ask);
    const run = runId?.kind === "orrery" ? runs(world).find((entry) => entry.id === runId.runId) : undefined;
    const step = run && currentStep(run)?.step.label;
    return {
      key: item.key,
      open: item.open,
      runId: runId?.kind === "orrery" ? runId.runId : undefined,
      lines: [item.title, step ? `${step}, asking you` : `${item.tag}, asking you`, askAge(item, world)],
      hint: "Tap to answer",
    };
  });
  const covered = new Set(asks.map((stop) => stop.runId));
  const others = runs(world)
    .filter((run) => !covered.has(run.id))
    .map((run): MapStop => ({ key: `run:${run.id}`, runId: run.id, open: { to: "run", id: run.id }, lines: [run.name, phaseText(run, world), `${runAge(run, world)} in all`], hint: "Tap for steps" }));
  return [...asks, ...others];
}

function draw(state: Spot, world: World): Page {
  const all = stops(world);
  const stop = all[spotIndex(state, all)];
  const wrong = trouble(world);
  const [top, bottom] = picture(world, stop, all.filter((entry) => entry.key.startsWith("moot:")).map((entry) => entry.key));
  const news = world.arrived ? `${MARK.asking} ${world.arrived}` : world.receipt ? `${MARK.done} ${world.receipt}` : "";
  const story = wrong ? wrong.detail : stop ? stop.lines.map((line) => fit(line, TEXT.w)).join("\n") : "No active runs.";
  return page(
    { name: "maptop", kind: "image", x: 0, y: 0, w: SIZE, h: CENTER, image: top },
    { name: "mapbottom", kind: "image", x: 0, y: CENTER, w: SIZE, h: CENTER, image: bottom },
    text("title", 0, fit(wrong?.title ?? needs(waitingItems(world).length), TEXT.w), { ...TEXT, h: LINE_HEIGHT + 2, capture: true }),
    text("news", 34, clip(news, TEXT.w, 2), { ...TEXT, h: 2 * LINE_HEIGHT + 2, level: world.arrived ? 4 : 2 }),
    text("story", 104, story, { ...TEXT, h: 4 * LINE_HEIGHT + 2 }),
    text("hint", HINT_Y, !world.online ? "Tap to retry" : (stop?.hint ?? "Tap for places"), { ...TEXT, h: LINE_HEIGHT + 2, level: 2 }),
  );
}

let last: { key: string; tiles: [GrayImage, GrayImage] } | undefined;

function picture(world: World, focus: MapStop | undefined, messages: string[]): [GrayImage, GrayImage] {
  const all = [...runs(world)].sort((a, b) => a.id.localeCompare(b.id));
  const rings = Math.max(3, Math.min(8, all.reduce((most, run) => Math.max(most, run.steps?.length ?? 0), 0)));
  const bodies = place(all, rings, world);
  const key = JSON.stringify([rings, bodies, focus?.key, messages]);
  if (last?.key === key) return last.tiles;

  const art = new Raster(SIZE, SIZE);
  for (let ring = 0; ring < rings; ring += 1) art.circle(CENTER, CENTER, radius(ring, rings), 68, 1.2);
  if (bodies.some((body) => body.asking)) art.line(CENTER, CENTER - OUTER_RING, CENTER - 18, 102);
  art.circle(CENTER, CENTER, 14, 255);
  for (const body of bodies) {
    const size = body.asking ? 8 : 6.5;
    // A dark rim keeps two planets apart where they pass.
    art.circle(body.x, body.y, size + 2, 0);
    art.circle(body.x, body.y, size, body.asking ? 255 : 170);
    if (focus?.runId === body.id) art.circle(body.x, body.y, size + 5, 255, 2);
  }
  messages.slice(0, 6).forEach((message, index) => {
    const x = 14 + index * 24;
    art.diamond(x, 14, 7, 255);
    if (focus?.key === message) art.circle(x, 14, 12, 255, 2);
  });
  const tiles: [GrayImage, GrayImage] = [art.tile(0, CENTER), art.tile(CENTER, CENTER)];
  last = { key, tiles };
  return tiles;
}

const radius = (ring: number, rings: number) => INNER_RING + ((OUTER_RING - INNER_RING) * ring) / (rings - 1);

interface Body {
  id: string;
  x: number;
  y: number;
  asking: boolean;
}

function place(all: RunProgressItem[], rings: number, world: World): Body[] {
  const others = all.filter((run) => !isAsking(run, world));
  const onRing = new Map<number, number>();
  return all.map((run) => {
    const count = run.steps?.length ?? 0;
    const index = currentStep(run)?.index ?? 0;
    const ring = count > rings ? Math.round((index * (rings - 1)) / (count - 1)) : index;
    const r = radius(ring, rings);
    const asking = isAsking(run, world);
    let angle: number;
    if (asking) {
      // Straight up. A second one on the same ring sits beside the first.
      const beside = onRing.get(ring) ?? 0;
      onRing.set(ring, beside + 1);
      const side = beside % 2 ? 1 : -1;
      angle = -90 + side * Math.ceil(beside / 2) * ((26 / r) * (180 / Math.PI));
    } else {
      angle = -10 + (200 * (others.indexOf(run) + 0.5)) / others.length;
    }
    const turn = (angle * Math.PI) / 180;
    return { id: run.id, asking, x: Math.round(CENTER + r * Math.cos(turn)), y: Math.round(CENTER + r * Math.sin(turn)) };
  });
}
