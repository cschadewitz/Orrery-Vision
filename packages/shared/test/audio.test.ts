import { describe, expect, it } from "vitest";
import {
  encodeWav,
  initialMic,
  levelBar,
  mergeLevels,
  micStory,
  pcmBytes,
  pcmLevel,
  MIC_SAMPLE_RATE,
} from "../src/audio.js";

describe("pcm level", () => {
  it("is silent for zeros and full scale for one maximum sample", () => {
    expect(pcmLevel(new Uint8Array([0, 0, 0, 0]))).toMatchObject({ peak: 0, rms: 0, samples: 2 });
    const full = pcmLevel(new Uint8Array([0xff, 0x7f]));
    expect(full.samples).toBe(1);
    expect(full.peak).toBeCloseTo(32767 / 32768, 5);
    expect(full.rms).toBeCloseTo(32767 / 32768, 5);
  });

  it("merges windows without dropping the peak", () => {
    const quiet = pcmLevel(new Uint8Array([0, 0]));
    const loud = pcmLevel(new Uint8Array([0x00, 0x40]));
    const merged = mergeLevels(quiet, loud);
    expect(merged.samples).toBe(2);
    expect(merged.peak).toBe(loud.peak);
    expect(merged.rms).toBeLessThan(loud.rms);
  });

  it("draws an ASCII meter", () => {
    expect(levelBar(0)).toBe("..........");
    expect(levelBar(1)).toBe("##########");
    expect(levelBar(0.5)).toBe("#####.....");
  });

  it("accepts a byte list from the host", () => {
    const bytes = pcmBytes([0, 0, 1, 0]);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(pcmLevel(bytes ?? new Uint8Array()).samples).toBe(2);
  });
});

describe("wav", () => {
  it("writes a 16 kHz mono header around the pcm", () => {
    const pcm = new Uint8Array([0x00, 0x00, 0x10, 0x00]);
    const wav = encodeWav(pcm);
    const view = new DataView(wav.buffer);
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...wav.subarray(8, 12))).toBe("WAVE");
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(MIC_SAMPLE_RATE);
    expect(view.getUint32(40, true)).toBe(4);
    expect(Array.from(wav.subarray(44))).toEqual([0x00, 0x00, 0x10, 0x00]);
    expect(view.getUint32(4, true)).toBe(wav.byteLength - 8);
  });
});

describe("mic story", () => {
  it("shows the source, the meter, and the reported counts", () => {
    const mic = initialMic();
    mic.source = "phone";
    mic.phase = "recording";
    mic.startedAt = 1_000;
    mic.frames = 4;
    mic.level = 0.4;
    mic.peak = 0.8;
    mic.rms = 0.2;
    mic.counts = { glasses: 1, phone: 3, self: 2, other: 0, unknown: 2 };
    const text = micStory(mic, 2_500);
    expect(text).toContain("Mic test  Phone");
    expect(text).toContain("Recording  1.5s");
    expect(text).toContain("####");
    expect(text).toContain("source  phone 3  glasses 1");
    expect(text).toContain("role  self 2  other 0  ? 2");
  });
});
