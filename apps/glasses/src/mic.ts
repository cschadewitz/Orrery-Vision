import {
  MIC_CLIP_MS,
  MIC_SAMPLE_RATE,
  MIC_SILENCE_MS,
  emptyLevel,
  encodeWav,
  mergeLevels,
  micRole,
  micSourceName,
  pcmBytes,
  pcmLevel,
  type LevelStats,
  type MicCounts,
  type MicSourceName,
  type MicTestState,
} from "@orrery-vision/shared";

export interface MicFrame {
  pcm: unknown;
  source?: unknown;
  role?: unknown;
}

export interface MicControllerOptions {
  now: () => number;
  audioControl: (open: boolean, source: MicSourceName) => Promise<boolean>;
  upload: (wav: Uint8Array, source: MicSourceName) => Promise<{ id: string }>;
  publish: (mic: MicTestState) => void;
  read: () => MicTestState;
  /** Dev server on localhost: play a tone when the host has no microphone. */
  simulatorFallback: boolean;
  /** `?mic=mock` records the tone immediately. */
  forceMock: boolean;
  silenceMs?: number;
  clipMs?: number;
  schedule?: (fn: () => void, ms: number) => () => void;
}

export interface MicController {
  toggle(): Promise<void>;
  switchSource(): void;
  stop(): Promise<void>;
  ingest(frame: MicFrame): void;
}

const MOCK_HZ = 440;
const MOCK_AMP = 0.35;

export function createMicController(options: MicControllerOptions): MicController {
  const silenceMs = options.silenceMs ?? MIC_SILENCE_MS;
  const clipMs = options.clipMs ?? MIC_CLIP_MS;
  const schedule =
    options.schedule ??
    ((fn, ms) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    });

  let generation = 0;
  let recording = false;
  let saving = false;
  let source: MicSourceName = "glasses";
  let startedAt = 0;
  let frames = 0;
  let chunks: Uint8Array[] = [];
  let stats: LevelStats = emptyLevel();
  let counts: MicCounts = emptyCounts();
  let detail = "";
  let level = 0;
  let lastPublish = 0;
  let cancelSilence: (() => void) | null = null;
  let cancelClip: (() => void) | null = null;
  let cancelMock: (() => void) | null = null;
  let mockPhase = 0;

  function push(frame: MicFrame): void {
    if (!recording) return;
    const pcm = pcmBytes(frame.pcm);
    if (!pcm) return;
    frames += 1;
    if (frames === 1) {
      cancelSilence?.();
      cancelSilence = null;
    }
    const reported = micSourceName(frame.source);
    if (reported === "glasses") counts.glasses += 1;
    if (reported === "phone") counts.phone += 1;
    counts[micRole(frame.role)] += 1;
    chunks.push(pcm);
    const chunkLevel = pcmLevel(pcm);
    stats = mergeLevels(stats, chunkLevel);
    level = chunkLevel.rms;
    const now = options.now();
    if (frames === 1 || now - lastPublish >= 200) publishNow("recording", detail);
  }

  function sineChunk(samples: number, hz: number, amp: number): Uint8Array {
    const bytes = new Uint8Array(samples * 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < samples; i += 1) {
      const value = Math.round(Math.sin(2 * Math.PI * hz * (mockPhase / MIC_SAMPLE_RATE)) * amp * 32767);
      view.setInt16(i * 2, value, true);
      mockPhase += 1;
    }
    return bytes;
  }

  function clearTimers(): void {
    cancelSilence?.();
    cancelClip?.();
    cancelMock?.();
    cancelSilence = null;
    cancelClip = null;
    cancelMock = null;
  }

  function snapshot(phase: MicTestState["phase"], extra = ""): MicTestState {
    return {
      source,
      phase,
      startedAt: phase === "idle" ? null : startedAt,
      frames,
      level,
      peak: stats.peak,
      rms: stats.rms,
      counts: { ...counts },
      detail: extra || detail,
    };
  }

  function publishNow(phase: MicTestState["phase"], extra = ""): void {
    options.publish(snapshot(phase, extra));
    lastPublish = options.now();
  }

  async function closeHost(): Promise<void> {
    try {
      await options.audioControl(false, source);
    } catch {
      /* the host may already have closed the mic */
    }
  }

  function beginMock(gen: number): void {
    const tick = () => {
      if (gen !== generation || !recording) return;
      const samples = Math.floor(MIC_SAMPLE_RATE / 10);
      push({ pcm: sineChunk(samples, MOCK_HZ, MOCK_AMP), source, role: "self" });
      cancelMock = schedule(tick, 100);
    };
    cancelMock = schedule(tick, 0);
  }

  function armSilence(gen: number): void {
    cancelSilence = schedule(() => {
      if (gen !== generation || frames > 0) return;
      if (options.simulatorFallback && !options.forceMock) {
        detail = "No host audio. Simulator tone.";
        beginMock(gen);
        publishNow("recording", detail);
        return;
      }
      void fail(gen, "No audio frames in 3s.");
    }, silenceMs);
  }

  async function fail(gen: number, message: string): Promise<void> {
    if (gen !== generation) return;
    generation += 1;
    recording = false;
    clearTimers();
    await closeHost();
    frames = 0;
    detail = message;
    publishNow("error", message);
  }

  async function start(): Promise<void> {
    if (recording || saving) return;
    const current = options.read();
    source = current.source;
    const gen = ++generation;
    recording = true;
    frames = 0;
    chunks = [];
    stats = emptyLevel();
    counts = emptyCounts();
    level = 0;
    detail = "";
    startedAt = options.now();
    publishNow("recording");

    if (options.forceMock) {
      detail = "Simulator tone.";
      beginMock(gen);
      cancelClip = schedule(() => {
        if (gen === generation) void finish(gen, true);
      }, clipMs);
      return;
    }

    let opened = false;
    try {
      opened = await Promise.race([
        options.audioControl(true, source),
        new Promise<boolean>((resolve) => {
          schedule(() => resolve(false), 2_000);
        }),
      ]);
    } catch (error) {
      if (gen !== generation) return;
      if (options.simulatorFallback) {
        detail = "audioControl unavailable. Simulator tone.";
        beginMock(gen);
        cancelClip = schedule(() => {
          if (gen === generation) void finish(gen, true);
        }, clipMs);
        publishNow("recording", detail);
        return;
      }
      await fail(gen, error instanceof Error ? error.message : "audioControl failed.");
      return;
    }
    if (gen !== generation) {
      await closeHost();
      return;
    }
    if (!opened) {
      if (options.simulatorFallback) {
        detail = "audioControl unavailable. Simulator tone.";
        beginMock(gen);
        cancelClip = schedule(() => {
          if (gen === generation) void finish(gen, true);
        }, clipMs);
        publishNow("recording", detail);
        return;
      }
      await fail(gen, "Mic unavailable or denied.");
      return;
    }
    armSilence(gen);
    cancelClip = schedule(() => {
      if (gen === generation) void finish(gen, true);
    }, clipMs);
  }

  async function finish(gen: number, save: boolean): Promise<void> {
    if (gen !== generation) return;
    generation += 1;
    const hadFrames = frames > 0;
    const pcm = concat(chunks);
    const clipSource = source;
    recording = false;
    clearTimers();
    await closeHost();
    if (!save || !hadFrames) {
      publishNow("idle");
      return;
    }
    saving = true;
    publishNow("saving");
    try {
      const saved = await options.upload(encodeWav(pcm), clipSource);
      detail = `Saved ${saved.id}`;
      publishNow("saved", detail);
    } catch (error) {
      detail = error instanceof Error ? error.message : "Could not save the clip.";
      publishNow("error", detail);
    } finally {
      saving = false;
    }
  }

  return {
    async toggle() {
      if (saving) return;
      if (recording) {
        await finish(generation, true);
        return;
      }
      await start();
    },
    switchSource() {
      if (recording || saving) {
        detail = "Stop before switching source.";
        publishNow(recording ? "recording" : "saving", detail);
        return;
      }
      const current = options.read();
      source = current.source === "glasses" ? "phone" : "glasses";
      frames = current.frames;
      stats = { ...emptyLevel(), peak: current.peak, rms: current.rms, samples: 0, sumSquares: 0 };
      counts = { ...current.counts };
      level = current.level;
      startedAt = current.startedAt ?? 0;
      detail = "";
      publishNow(current.phase === "error" || current.phase === "saved" ? current.phase : "idle");
    },
    async stop() {
      if (recording) await finish(generation, true);
      else await closeHost();
    },
    ingest(frame) {
      push(frame);
    },
  };
}

function emptyCounts(): MicCounts {
  return { glasses: 0, phone: 0, self: 0, other: 0, unknown: 0 };
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}
