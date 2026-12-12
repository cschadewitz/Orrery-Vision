import { describe, expect, it } from "vitest";
import { initialMic, type MicTestState } from "@orrery-vision/shared";
import { createMicController } from "../src/mic.js";

function harness(options?: { fallback?: boolean; mock?: boolean; opened?: boolean | Promise<boolean> }) {
  const published: MicTestState[] = [];
  let state = initialMic();
  const timers: { ms: number; fn: () => void; dead: boolean }[] = [];
  const uploads: Uint8Array[] = [];
  const control: { open: boolean; source?: string }[] = [];
  const mic = createMicController({
    now: () => 10_000,
    read: () => state,
    publish: (next) => {
      state = next;
      published.push(next);
    },
    simulatorFallback: options?.fallback ?? false,
    forceMock: options?.mock ?? false,
    silenceMs: 3000,
    clipMs: 8000,
    schedule: (fn, ms) => {
      const timer = { ms, fn, dead: false };
      timers.push(timer);
      return () => {
        timer.dead = true;
      };
    },
    audioControl: async (open, source) => {
      control.push({ open, source });
      if (!open) return true;
      const opened = options?.opened ?? true;
      return opened instanceof Promise ? opened : opened;
    },
    upload: async (wav) => {
      uploads.push(wav);
      return { id: "clip.wav" };
    },
  });
  return {
    mic,
    published,
    uploads,
    control,
    state: () => state,
    fire(ms: number) {
      for (const timer of timers) {
        if (!timer.dead && timer.ms === ms) timer.fn();
      }
    },
  };
}

describe("mic controller", () => {
  it("reports a denied microphone without waiting for frames", async () => {
    const rig = harness({ opened: false });
    await rig.mic.toggle();
    expect(rig.published.at(-1)?.phase).toBe("error");
    expect(rig.published.at(-1)?.detail).toBe("Mic unavailable or denied.");
  });

  it("errors when no frames arrive within 3 seconds", async () => {
    const rig = harness();
    await rig.mic.toggle();
    expect(rig.state().phase).toBe("recording");
    rig.fire(3000);
    await new Promise((resolve) => setImmediate(resolve));
    expect(rig.state().phase).toBe("error");
    expect(rig.state().detail).toContain("3s");
  });

  it("counts reported source and speaker role, then uploads a wav", async () => {
    const rig = harness();
    await rig.mic.toggle();
    rig.mic.ingest({ pcm: new Uint8Array([0, 0, 0x10, 0x00]), source: "phone", role: "self" });
    rig.mic.ingest({ pcm: [0, 0], source: "glasses", role: "other" });
    await rig.mic.toggle();
    expect(rig.state().frames).toBe(2);
    expect(rig.state().counts).toMatchObject({ phone: 1, glasses: 1, self: 1, other: 1 });
    expect(rig.state().peak).toBeGreaterThan(0);
    expect(rig.uploads).toHaveLength(1);
    expect(String.fromCharCode(...rig.uploads[0]!.subarray(0, 4))).toBe("RIFF");
    expect(rig.control.some((call) => call.open === false)).toBe(true);
    expect(rig.state().phase).toBe("saved");
  });

  it("uses a tone immediately when mock audio is requested", async () => {
    const rig = harness({ mock: true });
    await rig.mic.toggle();
    rig.fire(0);
    expect(rig.state().frames).toBeGreaterThan(0);
    expect(rig.state().detail).toContain("Simulator tone");
    expect(rig.control).toEqual([]);
  });
});
