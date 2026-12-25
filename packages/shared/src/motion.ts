import { getTextWidth, measureTextWrap } from "@evenrealities/pretext";
import { maxLines } from "./pages.js";
import { glassesText } from "./text.js";

/**
 * LVGL drops a normal space at the start of a line, so a left pad of " " never
 * moves glyphs. U+00A0 is in the firmware font, has the same advance as a space,
 * and is not skipped. The right-hand sweep uses it as the indent.
 */
export const SWEEP_PAD = "\u00A0";

export interface MotionSettings {
  enabled: boolean;
  /** Frames in one direction, including the settled frame. */
  frames: number;
  /** Budget for each frame. A slower glasses update drops intermediate frames. */
  frameMs: number;
}

export const DEFAULT_MOTION: MotionSettings = {
  enabled: true,
  frames: 4,
  frameMs: 80,
};

export type DetailSlide = "up" | "right";
export type MotionPhase = "open" | "close";

export interface PageTransition {
  phase: MotionPhase;
  slide: DetailSlide;
}

const LIST_SCREENS = new Set(["landing", "inbox", "runs"]);

/** Gates and questions rise. Pull requests, run details, and messages sweep in from the right. */
export function detailSlide(screenName: string): DetailSlide | null {
  if (screenName === "gate") return "up";
  if (screenName === "pr" || screenName === "run" || screenName === "message") return "right";
  return null;
}

export function pageTransition(fromName: string, toName: string): PageTransition | null {
  if (fromName === toName) return null;
  const from = detailSlide(fromName);
  const to = detailSlide(toName);
  if (!from && to && LIST_SCREENS.has(fromName)) return { phase: "open", slide: to };
  if (from && !to && LIST_SCREENS.has(toName)) return { phase: "close", slide: from };
  return null;
}

export function resolveMotion(input?: Partial<MotionSettings> | null): MotionSettings {
  return {
    enabled: input?.enabled ?? DEFAULT_MOTION.enabled,
    frames: clampInt(input?.frames, 1, 12, DEFAULT_MOTION.frames),
    frameMs: clampInt(input?.frameMs, 16, 500, DEFAULT_MOTION.frameMs),
  };
}

/** `motion=0` turns animation off. `frames` and `frameMs` override the defaults. */
export function motionFromSearch(search: string, stored?: string | null): MotionSettings {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const motion = params.get("motion");
  const storedOff = stored === "0" || stored === "off" || stored === "false";
  const enabled = motion == null ? (storedOff ? false : undefined) : motion !== "0" && motion !== "off" && motion !== "false";
  const frames = numberParam(params.get("frames"));
  const frameMs = numberParam(params.get("frameMs"));
  return resolveMotion({ enabled, frames, frameMs });
}

export function textLineBudget(height: number, pad: number, border: number): number {
  return maxLines(height - 2 * (pad + border));
}

/**
 * Lines of `text` rising from the bottom of a fixed line budget.
 * Wrapping is counted, not just newline characters, so a long paragraph cannot
 * spill past the container and start firmware scrolling. The last frame is the
 * settled top-aligned text when that text already fits.
 */
export function riseFrames(text: string, maxLines: number, frameCount: number, innerWidth = 572): string[] {
  const budget = Math.max(1, maxLines);
  const visual = wrapLines(text, innerWidth);
  const count = Math.max(1, frameCount);
  const frames: string[] = [];
  for (let index = 0; index < count; index += 1) {
    if (index === count - 1) {
      frames.push(visual.length <= budget ? text : visual.slice(0, budget).join("\n"));
      continue;
    }
    const revealed = (index + 1) / count;
    const blank = Math.round((1 - revealed) * (budget - 1));
    frames.push(riseStep(visual, budget, blank));
  }
  return frames;
}

/** Pre-wrap so a later indent cannot change where the firmware breaks the line. */
export function wrapLines(text: string, innerWidth: number): string[] {
  const width = Math.max(8, innerWidth);
  const clean = glassesText(text);
  const paragraphs = clean.split("\n");
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    if (!paragraph) {
      lines.push("");
      continue;
    }
    lines.push(...wrapParagraph(paragraph, width));
  }
  return lines.length > 0 ? lines : [""];
}

/**
 * Reveal wrapped text from the right edge. Each intermediate line is a prefix
 * of the settled line, pushed right with SWEEP_PAD so it still fits on one line.
 */
export function sweepFrames(text: string, innerWidth: number, frameCount: number, lineBudget?: number): string[] {
  const width = Math.max(8, innerWidth);
  const wrapped = wrapLines(text, width);
  const lines = lineBudget != null && lineBudget > 0 ? wrapped.slice(0, lineBudget) : wrapped;
  const count = Math.max(1, frameCount);
  const frames: string[] = [];
  for (let index = 0; index < count; index += 1) {
    if (index === count - 1) {
      frames.push(lines.join("\n"));
      continue;
    }
    const reveal = (index + 1) / count;
    frames.push(lines.map((line) => sweepLine(line, width, reveal)).join("\n"));
  }
  return frames;
}

export function reverseFrames(frames: readonly string[]): string[] {
  return [...frames].reverse();
}

/**
 * Play frames one at a time. If a paint finishes after its slot, later frames
 * are skipped so a slow upgrade cannot queue a backlog. `skipped` jumps to the
 * settled frame.
 */
export async function runMotion(options: {
  frames: readonly string[];
  frameMs: number;
  paint: (frame: string, index: number) => Promise<void>;
  skipped?: () => boolean;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<void> {
  const frames = options.frames;
  if (frames.length === 0) return;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? delay;
  const skipped = options.skipped ?? (() => false);
  const frameMs = Math.max(1, options.frameMs);
  if (skipped()) {
    await options.paint(frames[frames.length - 1] ?? "", frames.length - 1);
    return;
  }
  const start = now();
  let index = 0;
  while (index < frames.length) {
    if (skipped()) index = frames.length - 1;
    else {
      const due = Math.floor((now() - start) / frameMs);
      if (due > index) index = Math.min(frames.length - 1, due);
    }
    await options.paint(frames[index] ?? "", index);
    if (index >= frames.length - 1) return;
    index += 1;
    const wait = start + index * frameMs - now();
    if (wait > 0) await sleep(wait);
  }
}

function riseStep(lines: string[], budget: number, blank: number): string {
  const room = Math.max(1, budget - blank);
  const shown = lines.slice(0, Math.min(lines.length, room));
  const visible = shown.length > 0 ? shown : [""];
  const gap = Math.min(blank, Math.max(0, budget - visible.length));
  return [...Array(gap).fill(""), ...visible].join("\n");
}

function wrapParagraph(paragraph: string, width: number): string[] {
  const words = paragraph.split(/\s+/).filter((word) => word.length > 0);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (getTextWidth(next) <= width) {
      current = next;
      continue;
    }
    if (current) lines.push(current);
    if (getTextWidth(word) <= width) {
      current = word;
      continue;
    }
    const pieces = breakWord(word, width);
    lines.push(...pieces.slice(0, -1));
    current = pieces[pieces.length - 1] ?? "";
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

function breakWord(word: string, width: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const char of Array.from(word)) {
    const next = current + char;
    if (current && getTextWidth(next) > width) {
      lines.push(current);
      current = char;
      continue;
    }
    current = next;
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

function sweepLine(line: string, width: number, reveal: number): string {
  if (!line) return "";
  const budget = Math.max(getTextWidth(SWEEP_PAD), Math.round(width * reveal));
  const prefix = prefixFit(line, Math.min(width, budget));
  const padWidth = Math.max(1, getTextWidth(SWEEP_PAD));
  let count = Math.max(0, Math.floor((width - getTextWidth(prefix)) / padWidth));
  let composed = SWEEP_PAD.repeat(count) + prefix;
  while (count > 0 && (getTextWidth(composed) > width || measureTextWrap(composed, width).lineCount > 1)) {
    count -= 1;
    composed = SWEEP_PAD.repeat(count) + prefix;
  }
  return composed;
}

function prefixFit(line: string, budget: number): string {
  const chars = Array.from(line);
  let low = 1;
  let high = chars.length;
  let best = chars[0] ?? "";
  while (low <= high) {
    const mid = (low + high) >> 1;
    const slice = chars.slice(0, mid).join("");
    if (getTextWidth(slice) <= budget) {
      best = slice;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

function numberParam(value: string | null): number | undefined {
  if (value == null || value.trim() === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function clampInt(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value == null || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
