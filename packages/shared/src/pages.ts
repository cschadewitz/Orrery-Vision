import { measureTextWrap, pxTruncate } from "@evenrealities/pretext";
import { glassesText, oneLine } from "./text.js";

export const CANVAS_WIDTH = 576;
export const CANVAS_HEIGHT = 288;
/** Firmware line height. Text size is fixed, so this is the density unit. */
export const LINE_HEIGHT = 27;
export const BODY_PAD = 2;
/** One text line, plus padding and a 2px selection border. */
export const OPTION_ROW = 36;
export const OPTION_PAD = 2;
export const OPTION_BORDER = 2;
/** Pixels of list-row text inside the firmware highlight. */
export const LIST_ROW_PX = 520;
/** Body plus chips must stay within the 8 non-image container limit. */
export const MAX_CHOICES = 7;

export function bodyInner(hasChoices: boolean): { width: number; height: number } {
  const height = hasChoices ? CANVAS_HEIGHT - OPTION_ROW : CANVAS_HEIGHT;
  return { width: CANVAS_WIDTH - 2 * BODY_PAD, height: height - 2 * BODY_PAD };
}

export function maxLines(innerHeight: number): number {
  return Math.max(1, Math.floor(innerHeight / LINE_HEIGHT));
}

export function choiceInnerWidth(count: number): number {
  const slot = Math.floor(CANVAS_WIDTH / Math.max(1, count));
  return Math.max(1, slot - 2 * (OPTION_PAD + OPTION_BORDER));
}

export function chipLabel(label: string, focused: boolean, innerPx: number): string {
  const body = oneLine(label);
  const text = focused ? `[${body}]` : body;
  return pxTruncate(text, Math.max(innerPx, 16));
}

export function rowLabel(label: string): string {
  return pxTruncate(oneLine(label), LIST_ROW_PX);
}

/** Header height for a menu, tight to the wrapped lines. `width` is the container width. */
export function menuHeaderHeight(text: string, width = CANVAS_WIDTH): number {
  const inner = Math.max(8, width - 2 * BODY_PAD);
  const lines = Math.max(1, measureTextWrap(text, inner).lineCount);
  const height = lines * LINE_HEIGHT + 2 * BODY_PAD;
  return Math.min(CANVAS_HEIGHT - OPTION_ROW, height);
}

export function paginate(text: string, innerWidth: number, lineBudget: number): string[] {
  const clean = glassesText(text).replace(/\n{3,}/g, "\n\n").trim();
  if (!clean) return [""];
  const width = Math.max(8, innerWidth);
  const budget = Math.max(1, lineBudget);
  if (measureTextWrap(clean, width).lineCount <= budget) return [clean];

  const pages: string[] = [];
  let rest = clean;
  for (let guard = 0; rest.length > 0 && guard < 40; guard++) {
    if (measureTextWrap(rest, width).lineCount <= budget) {
      pages.push(rest);
      break;
    }
    const chars = Array.from(rest);
    let take = fitPrefix(rest, width, budget);
    if (take < 1) take = 1;
    const chunk = chars.slice(0, take).join("").trimEnd();
    const next = chars.slice(take).join("").replace(/^\s+/, "");
    if (!chunk || next === rest) break;
    pages.push(chunk);
    rest = next;
  }
  return pages.length > 0 ? pages : [clean];
}

/**
 * Split story text into pages that fit the body, leaving a line for the hint
 * and, when there is more than one page, a line for the page number.
 */
export function composePages(
  story: string,
  hint: string | ((index: number, count: number) => string),
  innerWidth: number,
  innerHeight: number,
): string[] {
  const capacity = maxLines(innerHeight);
  const sample = typeof hint === "string" ? hint : hint(0, 2);
  const reserve = sample.trim() ? 1 : 0;
  let pages = paginate(story, innerWidth, Math.max(1, capacity - reserve));
  if (pages.length > 1) pages = paginate(story, innerWidth, Math.max(1, capacity - reserve - 1));
  return pages.map((page, index) => {
    const raw = typeof hint === "function" ? hint(index, pages.length) : hint;
    const line = raw.trim() ? pxTruncate(oneLine(raw), innerWidth) : "";
    const lines = [page];
    if (line) lines.push(line);
    if (pages.length > 1) lines.push(`${index + 1}/${pages.length}`);
    return lines.join("\n");
  });
}

export function pageFits(text: string, innerWidth: number, innerHeight: number): boolean {
  return measureTextWrap(text, innerWidth).lineCount <= maxLines(innerHeight);
}

function fitPrefix(text: string, width: number, lines: number): number {
  const chars = Array.from(text);
  let low = 1;
  let high = chars.length;
  let best = 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const slice = chars.slice(0, mid).join("");
    if (measureTextWrap(slice, width).lineCount <= lines) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (best < chars.length) {
    const prefix = chars.slice(0, best).join("");
    const breakAt = Math.max(prefix.lastIndexOf("\n"), prefix.lastIndexOf(" "));
    if (breakAt > 0) return Array.from(prefix.slice(0, breakAt)).length;
  }
  return best;
}
