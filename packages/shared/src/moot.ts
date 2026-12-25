import type { MootDirection } from "./ui/screen.js";

/**
 * Placeholder. The Moot work replaces this file with the real snapshot, commands and directions.
 * The shell only needs the names exported here.
 */
export interface MootSnapshot {
  asOf: string;
  ok: boolean;
  error?: string;
}

/** Carried by the `moot` effect to the app, which sends it to the bridge. */
export interface MootCommand {
  type: string;
}

export const MOOT_DIRECTIONS: readonly MootDirection[] = [];
