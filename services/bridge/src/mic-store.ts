import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { MicSourceName } from "@orrery-vision/shared";

export interface MicClip {
  id: string;
  source: MicSourceName;
  bytes: number;
  createdAt: string;
}

export interface MicStore {
  save(source: MicSourceName, wav: Buffer, now: Date): Promise<MicClip>;
  list(): Promise<MicClip[]>;
  read(id: string): Promise<Buffer | undefined>;
}

const CLIP_ID = /^[0-9]{8}T[0-9]{6}Z-(glasses|phone)-[a-f0-9]{6}\.wav$/;
const KEEP = 40;

export function defaultMicDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "../data/mic-tests");
}

export function createMicStore(dir: string): MicStore {
  const root = resolve(dir);

  return {
    async save(source, wav, now) {
      await mkdir(root, { recursive: true });
      const id = `${stamp(now)}-${source}-${randomBytes(3).toString("hex")}.wav`;
      const path = safePath(root, id);
      if (!path) throw new Error("could not name the clip");
      await writeFile(path, wav);
      await prune(root);
      return { id, source, bytes: wav.byteLength, createdAt: now.toISOString() };
    },
    async list() {
      let names: string[];
      try {
        names = await readdir(root);
      } catch {
        return [];
      }
      const clips: MicClip[] = [];
      for (const name of names) {
        const clip = await describe(root, name);
        if (clip) clips.push(clip);
      }
      clips.sort((a, b) => (a.id < b.id ? 1 : -1));
      return clips;
    },
    async read(id) {
      const path = safePath(root, id);
      if (!path) return undefined;
      try {
        return await readFile(path);
      } catch {
        return undefined;
      }
    },
  };
}

export function clipSource(id: string): MicSourceName | undefined {
  const match = CLIP_ID.exec(id);
  if (match?.[1] === "glasses" || match?.[1] === "phone") return match[1];
  return undefined;
}

function stamp(now: Date): string {
  return now.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/[-:]/g, "");
}

function safePath(root: string, id: string): string | undefined {
  if (!CLIP_ID.test(id)) return undefined;
  const path = resolve(root, id);
  if (path !== root + sep + id) return undefined;
  return path;
}

async function describe(root: string, name: string): Promise<MicClip | undefined> {
  const source = clipSource(name);
  const path = safePath(root, name);
  if (!source || !path) return undefined;
  try {
    const info = await stat(path);
    return { id: name, source, bytes: info.size, createdAt: info.mtime.toISOString() };
  } catch {
    return undefined;
  }
}

async function prune(root: string): Promise<void> {
  const names = (await readdir(root)).filter((name) => CLIP_ID.test(name)).sort();
  const extra = names.length - KEEP;
  for (let i = 0; i < extra; i += 1) {
    const path = safePath(root, names[i] ?? "");
    if (path) await unlink(path).catch(() => undefined);
  }
}
