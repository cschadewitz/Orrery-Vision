import type { Action, Input } from "./input.js";

/**
 * Whole phrases only, so ordinary dictation never triggers one. Nothing here answers or sends:
 * `confirmSelect` also refuses a select that came from voice.
 */
const PHRASES: Readonly<Record<string, Action>> = {
  up: { do: "move", dir: "up" },
  "move up": { do: "move", dir: "up" },
  down: { do: "move", dir: "down" },
  "move down": { do: "move", dir: "down" },
  open: { do: "select" },
  select: { do: "select" },
  back: { do: "back" },
  "go back": { do: "back" },
  "next waiting": { do: "shortcut", id: "next-waiting" },
  orrery: { do: "shortcut", id: "orrery" },
  "open orrery": { do: "shortcut", id: "orrery" },
  moot: { do: "shortcut", id: "moot" },
  "open moot": { do: "shortcut", id: "moot" },
  "change screens": { do: "shortcut", id: "screens" },
  refresh: { do: "shortcut", id: "refresh" },
};

/** Turn a finished transcript into an action, or null when it is not a command. */
export function voiceInput(transcript: string, at: number): Input | null {
  const phrase = transcript
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  return Object.hasOwn(PHRASES, phrase) ? { action: PHRASES[phrase]!, source: "voice", at } : null;
}
