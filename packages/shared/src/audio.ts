import { clampChars } from "./text.js";

/** PCM from `audioControl`: 16 kHz, signed 16-bit little-endian, mono. */
export const MIC_SAMPLE_RATE = 16_000;
/** A clip stops itself here so Phone and Glasses takes are about the same length. */
export const MIC_CLIP_MS = 8_000;
/** How long to wait for the first PCM frame before treating the mic as silent. */
export const MIC_SILENCE_MS = 3_000;

export type MicSourceName = "glasses" | "phone";
export type MicRole = "self" | "other" | "unknown";

export interface MicCounts {
  glasses: number;
  phone: number;
  self: number;
  other: number;
  unknown: number;
}

export type MicPhase = "idle" | "recording" | "saving" | "saved" | "error";

export interface MicTestState {
  source: MicSourceName;
  phase: MicPhase;
  startedAt: number | null;
  frames: number;
  /** Latest window, 0 to 1, for the live bar. */
  level: number;
  /** Loudest sample in the clip, 0 to 1. */
  peak: number;
  /** Clip RMS, 0 to 1. */
  rms: number;
  counts: MicCounts;
  detail: string;
}

export function initialMic(): MicTestState {
  return {
    source: "glasses",
    phase: "idle",
    startedAt: null,
    frames: 0,
    level: 0,
    peak: 0,
    rms: 0,
    counts: { glasses: 0, phone: 0, self: 0, other: 0, unknown: 0 },
    detail: "",
  };
}

export interface LevelStats {
  /** 0 to 1. */
  peak: number;
  /** 0 to 1. */
  rms: number;
  samples: number;
  /** Sum of signed-sample squares. Kept so windows can be merged. */
  sumSquares: number;
}

export function emptyLevel(): LevelStats {
  return { peak: 0, rms: 0, samples: 0, sumSquares: 0 };
}

/** Level of one little-endian PCM buffer. An odd trailing byte is ignored. */
export function pcmLevel(pcm: Uint8Array): LevelStats {
  const samples = Math.floor(pcm.byteLength / 2);
  if (samples === 0) return emptyLevel();
  const view = new DataView(pcm.buffer, pcm.byteOffset, samples * 2);
  let peak = 0;
  let sumSquares = 0;
  for (let i = 0; i < samples; i += 1) {
    const value = view.getInt16(i * 2, true);
    const abs = Math.abs(value);
    if (abs > peak) peak = abs;
    sumSquares += value * value;
  }
  return {
    peak: Math.min(1, peak / 32768),
    rms: Math.min(1, Math.sqrt(sumSquares / samples) / 32768),
    samples,
    sumSquares,
  };
}

export function mergeLevels(left: LevelStats, right: LevelStats): LevelStats {
  const samples = left.samples + right.samples;
  const sumSquares = left.sumSquares + right.sumSquares;
  return {
    peak: Math.max(left.peak, right.peak),
    samples,
    sumSquares,
    rms: samples === 0 ? 0 : Math.min(1, Math.sqrt(sumSquares / samples) / 32768),
  };
}

/** ASCII bar. The firmware font has no block glyphs. */
export function levelBar(level: number, width = 10): string {
  const cells = Math.max(1, width);
  const filled = Math.max(0, Math.min(cells, Math.round(clamp01(level) * cells)));
  return "#".repeat(filled) + ".".repeat(cells - filled);
}

/**
 * Wrap 16-bit mono PCM in a WAV other players can open.
 * `sampleRate` defaults to the SDK rate.
 */
export function encodeWav(pcm: Uint8Array, sampleRate = MIC_SAMPLE_RATE): Uint8Array {
  const dataBytes = pcm.byteLength - (pcm.byteLength % 2);
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataBytes, true);
  new Uint8Array(buffer).set(pcm.subarray(0, dataBytes), 44);
  return new Uint8Array(buffer);
}

/** Host payloads use a Uint8Array, a number list, or base64. */
export function pcmBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value.byteLength > 0 ? value : null;
  if (Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "number")) {
    return Uint8Array.from(value);
  }
  if (typeof value === "string" && value.length > 0) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes.byteLength > 0 ? bytes : null;
  }
  return null;
}

export function micSourceName(value: unknown): MicSourceName | "unknown" {
  if (value === "glasses" || value === "phone") return value;
  return "unknown";
}

export function micRole(value: unknown): MicRole {
  if (value === "self" || value === "other") return value;
  return "unknown";
}

export function micStory(mic: MicTestState, now: number): string {
  const source = mic.source === "phone" ? "Phone" : "Glasses";
  const elapsed = mic.startedAt == null ? 0 : Math.max(0, now - mic.startedAt);
  const state =
    mic.phase === "recording"
      ? `Recording  ${(elapsed / 1000).toFixed(1)}s`
      : mic.phase === "saving"
        ? "Saving clip"
        : mic.phase === "saved"
          ? "Saved"
          : mic.phase === "error"
            ? "Error"
            : "Idle";
  const peak = mic.frames > 0 ? mic.peak.toFixed(2) : "--";
  const rms = mic.frames > 0 ? mic.rms.toFixed(2) : "--";
  const lines = [
    `Mic test  ${source}`,
    state,
    `Level  ${levelBar(mic.level)}`,
    `Peak ${peak}  RMS ${rms}`,
    `Frames ${mic.frames}`,
    `source  phone ${mic.counts.phone}  glasses ${mic.counts.glasses}`,
    `role  self ${mic.counts.self}  other ${mic.counts.other}  ? ${mic.counts.unknown}`,
  ];
  if (mic.detail) lines.push(clampChars(mic.detail, 64));
  return lines.join("\n");
}

export function micHint(mic: MicTestState): string {
  if (mic.phase === "recording") return "Tap stop. Double-tap back.";
  if (mic.phase === "saving") return "Saving. Double-tap back.";
  return "Tap record. Swipe source.";
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
}
