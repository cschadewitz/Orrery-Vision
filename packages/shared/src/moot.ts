import { askCards } from "./moot/ask-cards.js";
import { byAgent } from "./moot/by-agent.js";
import { mailbox } from "./moot/mailbox.js";
import { oneInbox } from "./moot/one-inbox.js";
import type { MootDirection } from "./ui/screen.js";

export * from "./moot/protocol.js";

/** Every way to show Moot. The first one is the default. */
export const MOOT_DIRECTIONS: readonly MootDirection[] = [askCards, oneInbox, mailbox, byAgent];
