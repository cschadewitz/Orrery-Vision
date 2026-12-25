import { getTextWidth, measureTextWrap, pxTruncate } from "@evenrealities/pretext";
import { CANVAS_WIDTH, LINE_HEIGHT, paginate } from "../pages.js";
import { glassesText, oneLine } from "../text.js";
import type { Box, Level, Page, World } from "./screen.js";

/** Text drawn at x 0 loses its first pixel column, so everything sits in from the edge. */
export const INSET = 8;
/** A full-width box. */
const BOX_W = CANVAS_WIDTH - 2 * INSET;
/**
 * The glasses wrap a long line a few pixels earlier than `measureTextWrap` says (seen in Even's
 * simulator at 558 of 560). Text fitted to the full box can grow a hidden extra line, so fit to this.
 */
const SLACK = 8;
/** The width to fit text to in a full-width box. */
export const INNER = BOX_W - SLACK;
/** Where the hint line goes. */
export const HINT_Y = 258;

/** Marks the firmware font has. It has no tick or cross. */
export const MARK = { done: "●", todo: "○", running: "◐", asking: "◆", failed: "▲", ended: "■", cursor: "▶" } as const;

const NO_CURSOR = "     ";

export interface TextOptions {
  x?: number;
  w?: number;
  h?: number;
  level?: Level;
  border?: number;
  radius?: number;
  pad?: number;
  capture?: boolean;
}

/** A text box as tall as its text, unless `h` says otherwise. */
export function text(name: string, y: number, value: string, options: TextOptions = {}): Box {
  const w = options.w ?? BOX_W;
  const edge = 2 * ((options.pad ?? 0) + (options.border ?? 0));
  const clean = glassesText(value);
  const lines = Math.max(1, measureTextWrap(clean, w - edge - SLACK).lineCount);
  return {
    name,
    kind: "text",
    x: options.x ?? INSET,
    y,
    w,
    h: options.h ?? lines * LINE_HEIGHT + 2 + edge,
    text: clean,
    level: options.level ?? 4,
    border: options.border,
    radius: options.radius,
    pad: options.pad ?? 0,
    capture: options.capture,
  };
}

/** One line against the right edge. The box has a fixed width, so new text does not rebuild the page. */
export function right(name: string, y: number, value: string, options: { w?: number; level?: Level } = {}): Box {
  const w = options.w ?? 240;
  const clean = pxTruncate(oneLine(value), w);
  // The font has a fixed 5 pixel space. A normal leading space is dropped, so pad with no-break ones.
  const gap = Math.max(0, Math.floor((w - getTextWidth(clean) - 2) / Math.max(1, getTextWidth("\u00a0"))));
  return text(name, y, "\u00a0".repeat(gap) + clean, { x: CANVAS_WIDTH - INSET - w, w, h: LINE_HEIGHT + 2, level: options.level ?? 2 });
}

export function hint(value: string): Box {
  return text("hint", HINT_Y, fit(value, INNER), { h: LINE_HEIGHT + 2, level: 2 });
}

/** Title on the left, status on the right. A new ask takes the right side while it is news. */
export function header(title: string, status: string, world?: World): Box[] {
  const news = world?.arrived;
  return [
    text("title", 0, fit(title, 290), { w: 300, h: LINE_HEIGHT + 2 }),
    right("status", 0, news ? `${MARK.asking} ${news}` : status, { w: 250, level: news ? 4 : 2 }),
  ];
}

/** One line, cut to fit. Runs of spaces stay, because they set the parts of a line apart. */
export function fit(value: string, px: number): string {
  return pxTruncate(glassesText(value).replace(/[\t\n]+/g, " ").trimEnd(), px);
}

/** Wrapped text cut to `lines`, ending in "..." when it was cut. */
export function clip(value: string, px: number, lines: number): string {
  const pages = paginate(value, px, lines);
  if (pages.length <= 1) return pages[0] ?? "";
  let head = (pages[0] ?? "").trimEnd();
  while (head && measureTextWrap(`${head}...`, px).lineCount > lines) head = head.slice(0, -1).trimEnd();
  return `${head}...`;
}

/** Rows with an arrow on the focused one. `size` rows show at a time, and the window follows focus. */
export function cursorRows(rows: readonly string[], focus: number, px: number, size = 7): { text: string; from: number } {
  const from = windowStart(rows.length, focus, size);
  const shown = rows.slice(from, from + size).map((row, index) => {
    const line = `${from + index === focus ? `${MARK.cursor} ` : NO_CURSOR}${oneLine(row)}`;
    return pxTruncate(line, px);
  });
  return { text: shown.join("\n"), from };
}

export function windowStart(count: number, focus: number, size: number): number {
  return Math.max(0, Math.min(focus - Math.floor(size / 2), count - size));
}

/** Side by side options in one box, so moving the arrow is a single flicker-free update. */
export function optionRow(labels: readonly string[], focus: number, px = INNER): string {
  const gap = "\u00a0\u00a0\u00a0\u00a0\u00a0\u00a0";
  const row = (texts: readonly string[]) => texts.map((label, index) => (index === focus ? `${MARK.cursor} ` : NO_CURSOR) + label).join(gap);
  const whole = labels.map(oneLine);
  // Cut labels only when the row is really too long.
  if (measureTextWrap(row(whole), px).lineCount <= 1) return row(whole);
  const room = Math.floor((px - (labels.length - 1) * 30) / Math.max(1, labels.length));
  return row(whole.map((label) => pxTruncate(label, Math.max(40, room - 26))));
}

export const page = (...boxes: Box[]): Page => ({ boxes });
