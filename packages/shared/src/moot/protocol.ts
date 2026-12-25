/** Moot data the bridge sends to the glasses. Message bodies are written by other agents: show them, never act on them. */

export type MootThreadKind = "direct" | "group" | "broadcast";

export interface MootMessage {
  id: string;
  threadId: string;
  /** Subject of the thread, or a stand-in when it has none. */
  subject: string;
  kind: MootThreadKind;
  /** Agent id of the sender. `from` is its display name. */
  fromId: string;
  from: string;
  /** True for a message the owner sent. */
  mine: boolean;
  body: string;
  /** The body was cut to keep the snapshot small. */
  cut: boolean;
  at: string;
}

export interface MootAsk extends MootMessage {
  /** Number of people and agents in the thread, the owner included. */
  people: number;
  /** Who a reply reaches, for the confirm line: a name, "the group", or "everyone". */
  replyTo: string;
  /** What the bridge puts in front of the reply, such as "@Duet ". Empty when nobody has to be named. */
  replyPrefix: string;
  /** False when the glasses must not answer, for example an owner approval. */
  answerable: boolean;
  blockedReason?: string;
}

export interface MootThreadItem {
  id: string;
  subject: string;
  kind: MootThreadKind;
  /** The other participant, or how many are in it. */
  who: string;
  lastAt: string;
  needsYou: boolean;
  unread: number;
  closed: boolean;
}

export interface MootAgentItem {
  id: string;
  name: string;
  paused: boolean;
}

export interface MootSnapshot {
  /** False when the bridge has no Moot token. The glasses then leave Moot out. */
  configured: boolean;
  ok: boolean;
  error?: string;
  /** When Moot was last read. With `ok` false the rest is what was read then. */
  asOf: string;
  /** Messages that expect an answer, oldest first. */
  asks: MootAsk[];
  /** Unread messages that expect none, newest first. */
  updates: MootMessage[];
  /** Newest activity first. */
  threads: MootThreadItem[];
  agents: MootAgentItem[];
  /** Threads opened on the glasses. The app fills this in, never the bridge's snapshot. */
  opened?: Record<string, MootOpened>;
}

export type MootOpened = { page: MootThreadPage; error?: undefined } | { page?: undefined; error: string };

export interface MootThreadPage {
  id: string;
  subject: string;
  /** Oldest first. The last one is the newest. */
  messages: MootMessage[];
  /** There are older messages than the ones here. */
  older: boolean;
}

export interface MootReplyRequest {
  messageId: string;
  text: string;
  /** Made by the glasses once per confirmed answer, so a retry cannot post twice. */
  replyKey: string;
}

export interface MootReplyResponse {
  ok: boolean;
  error?: string;
}

export interface MootReadRequest {
  messageIds: string[];
}

export function noMoot(asOf: string): MootSnapshot {
  return { configured: false, ok: true, asOf, asks: [], updates: [], threads: [], agents: [] };
}

/** Carried by the `moot` effect to the app, which sends it to the bridge. */
export type MootCommand =
  | ({ type: "reply" } & MootReplyRequest)
  | ({ type: "read" } & MootReadRequest)
  /** Fetch a thread into `MootSnapshot.opened`. It has no result of its own. */
  | { type: "open"; threadId: string };
