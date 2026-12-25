import type { MootCommand, MootOpened, MootSnapshot, Result } from "@orrery-vision/shared";
import type { BridgeSession } from "./session";

/** Threads kept open in memory. Going back to one shows it at once while it loads again. */
const KEEP_OPEN = 12;

export interface MootStore {
  /** What the screens read, with the threads fetched so far. */
  snapshot(): MootSnapshot | null;
  /** From the stream, or from a refresh. */
  accept(snapshot: MootSnapshot): void;
  /** Runs what a screen asked for. Resolves with what to hand to `result`, or null when there is nothing to hand over. */
  run(command: MootCommand): Promise<Result | null>;
}

type MootSession = Pick<BridgeSession, "moot" | "mootThread" | "mootReply" | "mootRead">;

/** `onError` sees every failed call, so the app can go back to pairing when the bridge rejects the key. */
export function createMootStore(session: MootSession, changed: () => void, onError: (error: unknown) => void = () => {}): MootStore {
  let latest: MootSnapshot | null = null;
  const opened = new Map<string, MootOpened>();
  const asked = new Map<string, number>();
  let counter = 0;

  async function open(threadId: string): Promise<void> {
    const mine = ++counter;
    asked.set(threadId, mine);
    let value: MootOpened;
    try {
      value = { page: await session.mootThread(threadId) };
    } catch (error) {
      onError(error);
      value = { error: message(error) };
    }
    // A newer request for the same thread wins, whichever answer arrives first.
    if (asked.get(threadId) !== mine) return;
    asked.delete(threadId);
    // Keep text that is already on screen when only the refresh failed.
    if (value.page || !opened.get(threadId)?.page) {
      opened.delete(threadId);
      opened.set(threadId, value);
      if (opened.size > KEEP_OPEN) opened.delete(opened.keys().next().value as string);
    }
    changed();
  }

  return {
    snapshot: () => latest && { ...latest, opened: Object.fromEntries(opened) },
    accept(snapshot) {
      latest = snapshot;
      changed();
    },
    async run(command) {
      if (command.type === "open") {
        await open(command.threadId);
        return null;
      }
      try {
        const { type: _type, ...request } = command;
        const answer = "messageIds" in request ? await session.mootRead(request) : await session.mootReply(request);
        return { of: "moot", ok: answer.ok, detail: answer.ok ? undefined : (answer.error ?? "Moot refused it.") };
      } catch (error) {
        onError(error);
        return { of: "moot", ok: false, detail: message(error) };
      }
    },
  };
}

function message(error: unknown): string {
  // A failed fetch only says "Failed to fetch", which helps nobody on the glasses.
  if (error instanceof TypeError) return "The bridge can't be reached.";
  return error instanceof Error ? error.message : "Something went wrong.";
}
