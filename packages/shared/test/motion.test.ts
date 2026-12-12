import { measureTextWrap } from "@evenrealities/pretext";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MOTION,
  motionFromSearch,
  pageTransition,
  reverseFrames,
  riseFrames,
  runMotion,
  sweepFrames,
  SWEEP_PAD,
  wrapLines,
} from "../src/motion.js";

const story = "Allow the test command to rewrite the parser fixtures on this machine before anyone publishes a package.";

describe("page transitions", () => {
  it("raises a gate and sweeps a pull request or a run", () => {
    expect(pageTransition("inbox", "gate")).toEqual({ phase: "open", slide: "up" });
    expect(pageTransition("inbox", "pr")).toEqual({ phase: "open", slide: "right" });
    expect(pageTransition("runs", "run")).toEqual({ phase: "open", slide: "right" });
    expect(pageTransition("gate", "inbox")).toEqual({ phase: "close", slide: "up" });
    expect(pageTransition("pr", "inbox")).toEqual({ phase: "close", slide: "right" });
    expect(pageTransition("run", "runs")).toEqual({ phase: "close", slide: "right" });
    expect(pageTransition("landing", "inbox")).toBeNull();
    expect(pageTransition("landing", "mictest")).toBeNull();
    expect(pageTransition("mictest", "landing")).toBeNull();
    expect(pageTransition("inbox", "inbox")).toBeNull();
  });
});

describe("motion settings", () => {
  it("reads the query and falls back to four frames at 80 ms", () => {
    expect(motionFromSearch("")).toEqual(DEFAULT_MOTION);
    expect(motionFromSearch("?motion=0").enabled).toBe(false);
    expect(motionFromSearch("", "off").enabled).toBe(false);
    expect(motionFromSearch("?motion=1", "off").enabled).toBe(true);
    expect(motionFromSearch("?frames=6&frameMs=120")).toMatchObject({ frames: 6, frameMs: 120, enabled: true });
    expect(motionFromSearch("?frames=99&frameMs=1")).toMatchObject({ frames: 12, frameMs: 16 });
  });
});

describe("rise frames", () => {
  it("lifts the text from the bottom and settles on the original copy", () => {
    const text = "Ask  Fix the parser\nAllow the test command?\nSwipe moves option. Tap twice.";
    const frames = riseFrames(text, 8, 4);
    expect(frames).toHaveLength(4);
    expect(frames[3]).toBe(text);
    const blanks = frames.map((frame) => frame.split("\n").findIndex((line) => line.length > 0));
    expect(blanks[0]).toBeGreaterThan(blanks[1] ?? 0);
    expect(blanks[1]).toBeGreaterThan(blanks[2] ?? 0);
    expect(blanks[3]).toBe(0);
    for (const frame of frames) {
      expect(frame.split("\n").length).toBeLessThanOrEqual(8);
    }
  });

  it("rises a wrapped paragraph without exceeding the line budget", () => {
    const text = "Allow the test command to rewrite the parser fixtures on this machine before anyone publishes a package.";
    const width = 160;
    const frames = riseFrames(text, 4, 4, width);
    expect(measureTextWrap(text, width).lineCount).toBeGreaterThan(4);
    for (const frame of frames) {
      expect(measureTextWrap(frame, width).lineCount).toBeLessThanOrEqual(4);
      for (const line of frame.split("\n")) {
        if (line) expect(measureTextWrap(line, width).lineCount).toBeLessThanOrEqual(1);
      }
    }
    expect(frames[0]?.startsWith("\n")).toBe(true);
    expect(frames[3]).toBe(wrapLines(text, width).slice(0, 4).join("\n"));
  });
});

describe("sweep frames", () => {
  it("reveals a prefix from the right without wrapping onto a second line", () => {
    const width = 280;
    const frames = sweepFrames(story, width, 4);
    const settled = wrapLines(story, width).join("\n");
    expect(frames[3]).toBe(settled);
    expect(frames[0]?.includes(SWEEP_PAD)).toBe(true);
    const firstLine = frames[0]?.split("\n")[0] ?? "";
    const lastLine = frames[3]?.split("\n")[0] ?? "";
    expect(firstLine.replaceAll(SWEEP_PAD, "")).toBe(lastLine.slice(0, firstLine.replaceAll(SWEEP_PAD, "").length));
    for (const frame of frames) {
      for (const line of frame.split("\n")) {
        const measured = measureTextWrap(line, width);
        expect(measured.lineCount).toBeLessThanOrEqual(1);
      }
    }
    expect(reverseFrames(frames)[0]).toBe(settled);
  });

  it("keeps a narrow panel inside the line budget", () => {
    const frames = sweepFrames(story, 120, 3, 2);
    for (const frame of frames) expect(frame.split("\n").length).toBeLessThanOrEqual(2);
  });
});

describe("runMotion", () => {
  it("plays every frame when the paints keep up", async () => {
    let now = 0;
    const painted: number[] = [];
    await runMotion({
      frames: ["a", "b", "c", "d"],
      frameMs: 80,
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
      paint: async (_frame, index) => {
        painted.push(index);
      },
    });
    expect(painted).toEqual([0, 1, 2, 3]);
  });

  it("drops intermediate frames when a paint overruns the slot", async () => {
    let now = 0;
    const painted: number[] = [];
    await runMotion({
      frames: ["a", "b", "c", "d"],
      frameMs: 80,
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
      paint: async (_frame, index) => {
        painted.push(index);
        now += 200;
      },
    });
    expect(painted[0]).toBe(0);
    expect(painted.at(-1)).toBe(3);
    expect(painted).not.toContain(1);
  });

  it("skips to the settled frame", async () => {
    const painted: string[] = [];
    await runMotion({
      frames: ["a", "b", "c"],
      frameMs: 80,
      skipped: () => true,
      paint: async (frame) => {
        painted.push(frame);
      },
    });
    expect(painted).toEqual(["c"]);
  });
});
