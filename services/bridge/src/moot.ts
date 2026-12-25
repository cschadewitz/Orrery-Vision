import {
  glassesText,
  noMoot,
  oneLine,
  type MootAsk,
  type MootMessage,
  type MootSnapshot,
  type MootThreadItem,
  type MootThreadKind,
  type MootThreadPage,
} from "@orrery-vision/shared";
import { z } from "zod";
import { redact } from "./orrery.js";

/** One message as Moot's REST mirror returns it. Extra fields are ignored. */
export interface RawMootMessage {
  id: string;
  seq: number;
  thread_id: string;
  from: string;
  subject?: string;
  body: string;
  created_at: string;
  thread_kind: MootThreadKind;
  expects_reply: boolean;
  acked: boolean;
}

export interface RawMootThread {
  id: string;
  kind: MootThreadKind;
  subject?: string;
  participants: string[];
  status: "open" | "closed";
  created_by: string;
  last_message_at: string;
  unread_count: number;
}

export interface RawMootAgent {
  id: string;
  name: string;
  kind: "agent" | "human" | "service";
  paused: boolean;
}

export interface MootPost {
  thread_id: string;
  in_reply_to: string;
  body: string;
  to?: string[];
  mentions?: string[];
  idempotency_key: string;
}

export interface MootClient {
  /** The agent id behind the token. Throws unless it is a person who can write. */
  me(): Promise<string>;
  agents(): Promise<RawMootAgent[]>;
  threads(): Promise<RawMootThread[]>;
  unread(): Promise<RawMootMessage[]>;
  /** Messages of one thread after `sinceSeq`, oldest first. */
  history(threadId: string, sinceSeq: number): Promise<RawMootMessage[]>;
  post(post: MootPost): Promise<void>;
  ack(messageIds: string[]): Promise<void>;
  /** Resolves when something newer than `sinceSeq` is unread, or after the wait ran out. */
  wait(sinceSeq: number, signal: AbortSignal): Promise<void>;
}

const KindSchema = z.enum(["direct", "group", "broadcast"]);

const MessageSchema = z.object({
  id: z.string(),
  seq: z.number(),
  thread_id: z.string(),
  from: z.string(),
  subject: z.string().nullish().transform((value) => value ?? undefined),
  body: z.string(),
  created_at: z.string(),
  thread_kind: KindSchema,
  expects_reply: z.boolean().default(false),
  acked: z.boolean().default(false),
});

const MessagesSchema = z.object({ messages: z.array(MessageSchema), next_seq: z.number(), has_more: z.boolean() });

const ThreadsSchema = z.object({
  threads: z.array(
    z.object({
      id: z.string(),
      kind: KindSchema,
      subject: z.string().nullish().transform((value) => value ?? undefined),
      participants: z.array(z.string()),
      status: z.enum(["open", "closed"]),
      created_by: z.string(),
      last_message_at: z.string(),
      unread_count: z.number(),
    }),
  ),
});

const AgentsSchema = z.object({
  agents: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      kind: z.enum(["agent", "human", "service"]),
      paused: z.boolean().default(false),
    }),
  ),
});

const MeSchema = z.object({ agent_id: z.string(), kind: z.string(), can_write: z.boolean(), scopes: z.array(z.string()) });

const PAGE = 50;
const MAX_PAGES = 40;
const REQUEST_MS = 15_000;
const WAIT_S = 20;

export function createLiveMootClient(url: string, token: string, secrets: string[]): MootClient {
  async function call(method: "GET" | "POST", path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(signal ? (WAIT_S + 10) * 1000 : REQUEST_MS);
    let response: Response;
    let text: string;
    try {
      response = await fetch(`${url}${path}`, {
        method,
        // A redirect could carry the token to another host.
        redirect: "error",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      text = await response.text();
    } catch (error) {
      throw new Error(redact(`Moot unreachable: ${error instanceof Error ? error.message : "request failed"}`, secrets));
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`Moot returned ${response.status}`);
    }
    if (!response.ok) {
      const message = (parsed as { error?: { message?: string } } | null)?.error?.message;
      throw new Error(redact(message ?? `Moot returned ${response.status}`, secrets));
    }
    return parsed;
  }

  async function pages(query: string, sinceSeq: number): Promise<RawMootMessage[]> {
    const all: RawMootMessage[] = [];
    let since = sinceSeq;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result = MessagesSchema.parse(await call("GET", `/v1/messages?${query}&since_seq=${since}&limit=${PAGE}`));
      all.push(...result.messages);
      if (!result.has_more || result.next_seq <= since) break;
      since = result.next_seq;
    }
    return all;
  }

  return {
    async me() {
      const me = MeSchema.parse(await call("GET", "/v1/me"));
      if (me.kind !== "human") throw new Error("MOOT_TOKEN belongs to an agent. Use a token for your own human account.");
      if (!me.can_write || !me.scopes.includes("moot:write") || !me.scopes.includes("moot:read")) {
        throw new Error("MOOT_TOKEN needs moot:read and moot:write.");
      }
      return me.agent_id;
    },
    agents: async () => AgentsSchema.parse(await call("GET", "/v1/agents")).agents,
    threads: async () => ThreadsSchema.parse(await call("GET", `/v1/threads?limit=${PAGE}`)).threads,
    unread: () => pages("unread_only=true", 0),
    history: (threadId, sinceSeq) => pages(`thread_id=${encodeURIComponent(threadId)}&history=true`, sinceSeq),
    async post(post) {
      await call("POST", "/v1/messages", post);
    },
    async ack(messageIds) {
      await call("POST", "/v1/acks", { message_ids: messageIds });
    },
    async wait(sinceSeq, signal) {
      await call("GET", `/v1/messages/wait?since_seq=${sinceSeq}&timeout_s=${WAIT_S}`, undefined, signal);
    },
  };
}

/** Characters of one body in the snapshot. Moot allows 16 KB, which is dozens of glasses pages. */
const BODY_MAX = 4000;
const LIST_MAX = 20;
const HISTORY_MAX = 60;
const HISTORY_THREADS = 20;
const AGENTS_MS = 5 * 60_000;
const REPLY_MAX = 2000;
const REPLIES_PER_WINDOW = 20;
const REPLY_WINDOW_MS = 10 * 60_000;
const MIN_GAP_MS = 2000;
const SYSTEM_AGENT = "moot";

export type MootOutcome = { ok: true } | { ok: false; status: number; error: string };

export interface MootServiceOptions {
  client?: MootClient;
  secrets?: string[];
  now?: () => number;
  onChange?: (snapshot: MootSnapshot) => void;
  /** Keep reading in the background. Moot holds each wait for up to 20 seconds. */
  watch?: boolean;
}

export interface MootService {
  snapshot(): MootSnapshot;
  refresh(): Promise<void>;
  thread(id: string): Promise<MootThreadPage | undefined>;
  reply(messageId: string, text: string, replyKey: string): Promise<MootOutcome>;
  markRead(messageIds: string[]): Promise<MootOutcome>;
  close(): void;
}

/**
 * Owns the Moot token's side of the conversation. The glasses name a message and an
 * answer. Who receives it, who is mentioned, and whether it may be answered at all are
 * decided here from a fresh read, the same way a gate answer is.
 */
export function createMootService(options: MootServiceOptions): MootService {
  const { client } = options;
  const now = options.now ?? Date.now;
  const secrets = options.secrets ?? [];
  const stop = new AbortController();
  const histories = new Map<string, RawMootMessage[]>();
  /** Answered or dismissed here. Hidden at once, even when Moot has not recorded the read yet. */
  const cleared = new Set<string>();
  const unacked = new Set<string>();
  const replies = new Map<string, Promise<MootOutcome>>();
  const answering = new Set<string>();
  let sent: number[] = [];
  let me: string | undefined;
  let agents: RawMootAgent[] = [];
  let agentsAt = Number.NEGATIVE_INFINITY;
  let threads: RawMootThread[] = [];
  let lastSeq = 0;
  let current: MootSnapshot = noMoot(new Date(now()).toISOString());
  if (client) current = { ...current, configured: true, ok: false, error: "Not read yet" };
  let refreshing: Promise<void> | undefined;
  let again = false;

  const safe = (error: unknown) => {
    if (error instanceof z.ZodError) return "Moot sent something this version does not understand.";
    return redact(error instanceof Error ? error.message : "request failed", secrets);
  };
  const nameOf = (id: string) => displayName(id, agents);

  function publish(next: MootSnapshot): void {
    current = next;
    options.onChange?.(next);
  }

  async function readAgents(ids: string[]): Promise<void> {
    if (!client) return;
    const unknown = ids.some((id) => !agents.some((agent) => agent.id === id));
    const age = now() - agentsAt;
    if (age > AGENTS_MS || (unknown && age > 30_000)) {
      agents = await client.agents();
      agentsAt = now();
    }
  }

  function toMessage(raw: RawMootMessage): MootMessage {
    const clean = glassesText(raw.body).trim();
    const chars = Array.from(clean);
    const cut = chars.length > BODY_MAX;
    return {
      id: raw.id,
      threadId: raw.thread_id,
      subject: oneLine(raw.subject ?? "") || "No subject",
      kind: raw.thread_kind,
      fromId: raw.from,
      from: nameOf(raw.from),
      mine: raw.from === me,
      body: raw.body === "" ? "This text was removed." : clean ? (cut ? chars.slice(0, BODY_MAX).join("") : clean) : "Nothing the glasses can show.",
      cut,
      at: raw.created_at,
    };
  }

  function toAsk(raw: RawMootMessage): MootAsk {
    const thread = threads.find((item) => item.id === raw.thread_id);
    const route = replyRoute(raw, thread, me ?? "", agents);
    const blocked = blockedReason(raw);
    return {
      ...toMessage(raw),
      people: thread?.participants.length ?? 2,
      replyTo: route.audience,
      replyPrefix: route.prefix,
      answerable: !blocked,
      ...(blocked ? { blockedReason: blocked } : {}),
    };
  }

  function toThread(raw: RawMootThread, asks: MootAsk[], open: RawMootMessage[]): MootThreadItem {
    const others = raw.participants.filter((id) => id !== me && id !== SYSTEM_AGENT);
    const who = raw.kind === "broadcast" ? "broadcast" : raw.kind === "group" ? `group of ${others.length + 1}` : others.map(nameOf).join(", ");
    return {
      id: raw.id,
      subject: oneLine(raw.subject ?? "") || "No subject",
      kind: raw.kind,
      who: who || "nobody else",
      lastAt: raw.last_message_at,
      needsYou: asks.some((ask) => ask.threadId === raw.id),
      unread: open.filter((message) => message.thread_id === raw.id).length,
      closed: raw.status === "closed",
    };
  }

  async function load(): Promise<void> {
    if (!client) return;
    try {
      me ??= await client.me();
      if (unacked.size > 0) {
        const ids = [...unacked].slice(0, 100);
        await client.ack(ids);
        for (const id of ids) unacked.delete(id);
      }
      const [unread, listed] = await Promise.all([client.unread(), client.threads()]);
      threads = listed;
      await readAgents([...unread.map((message) => message.from), ...listed.flatMap((thread) => thread.participants)]);
      lastSeq = unread.reduce((max, message) => Math.max(max, message.seq), lastSeq);
      const listedIds = new Set(unread.map((message) => message.id));
      for (const id of cleared) if (!listedIds.has(id) && !unacked.has(id)) cleared.delete(id);
      const open = unread.filter((message) => !message.acked && !cleared.has(message.id));
      const asks = open.filter((message) => message.expects_reply).sort((a, b) => a.seq - b.seq).map(toAsk);
      const updates = open.filter((message) => !message.expects_reply).sort((a, b) => b.seq - a.seq).map(toMessage);
      publish({
        configured: true,
        ok: true,
        asOf: new Date(now()).toISOString(),
        asks,
        updates: updates.slice(0, LIST_MAX),
        threads: listed.map((thread) => toThread(thread, asks, open)),
        agents: agents
          .filter((agent) => agent.id !== me && agent.id !== SYSTEM_AGENT)
          .map((agent) => ({ id: agent.id, name: nameOf(agent.id), paused: agent.paused })),
      });
    } catch (error) {
      if (stop.signal.aborted) return;
      publish({ ...current, ok: false, error: safe(error) });
    }
  }

  /** A read that is already running may have started before the change, so a second one follows it. */
  function refresh(): Promise<void> {
    if (refreshing) {
      again = true;
      return refreshing;
    }
    refreshing = (async () => {
      do {
        again = false;
        await load();
      } while (again && !stop.signal.aborted);
    })().finally(() => {
      refreshing = undefined;
    });
    return refreshing;
  }

  function hide(ids: string[]): void {
    for (const id of ids) cleared.add(id);
    const gone = new Set(ids);
    const asks = current.asks.filter((ask) => !gone.has(ask.id));
    const updates = current.updates.filter((update) => !gone.has(update.id));
    const before = [...current.asks, ...current.updates].filter((message) => gone.has(message.id));
    publish({
      ...current,
      asks,
      updates,
      threads: current.threads.map((thread) => ({
        ...thread,
        needsYou: asks.some((ask) => ask.threadId === thread.id),
        unread: Math.max(0, thread.unread - before.filter((message) => message.threadId === thread.id).length),
      })),
    });
  }

  async function acknowledge(ids: string[]): Promise<void> {
    if (!client) return;
    for (const id of ids) unacked.add(id);
    try {
      await client.ack(ids);
      for (const id of ids) unacked.delete(id);
    } catch {
      /* the next read tries again */
    }
  }

  async function send(messageId: string, text: string, replyKey: string): Promise<MootOutcome> {
    if (!client) return { ok: false, status: 404, error: "Moot is not set up on the bridge" };
    if (cleared.has(messageId)) return { ok: false, status: 409, error: "That message was already handled" };
    if (answering.has(messageId)) return { ok: false, status: 409, error: "An answer is already on its way" };
    const cutoff = now() - REPLY_WINDOW_MS;
    sent = sent.filter((at) => at > cutoff);
    if (sent.length >= REPLIES_PER_WINDOW) return { ok: false, status: 429, error: "Too many replies. Wait a few minutes." };
    answering.add(messageId);
    try {
      me ??= await client.me();
      const [unread, listed] = await Promise.all([client.unread(), client.threads()]);
      const message = unread.find((item) => item.id === messageId && !item.acked);
      if (!message) return { ok: false, status: 404, error: "That message is not waiting any more" };
      if (!message.expects_reply) return { ok: false, status: 409, error: "That message does not ask for an answer" };
      const blocked = blockedReason(message);
      if (blocked) return { ok: false, status: 409, error: blocked };
      agents = await client.agents();
      agentsAt = now();
      const thread = listed.find((item) => item.id === message.thread_id);
      if (message.thread_kind === "broadcast" && !thread) {
        return { ok: false, status: 409, error: "This thread is too old to answer here. Use Moot." };
      }
      const route = replyRoute(message, thread, me, agents);
      const shown = current.asks.find((ask) => ask.id === messageId);
      if (shown && (shown.replyTo !== route.audience || shown.replyPrefix !== route.prefix)) {
        void refresh();
        return { ok: false, status: 409, error: "Who this reaches has changed. Check it and send again." };
      }
      sent.push(now());
      await client.post({
        thread_id: message.thread_id,
        in_reply_to: message.id,
        body: `${route.prefix}${text}`,
        ...(route.to ? { to: route.to } : {}),
        ...(route.mentions ? { mentions: route.mentions } : {}),
        idempotency_key: `orrery-vision:${messageId}:${replyKey}`,
      });
    } catch (error) {
      return { ok: false, status: 502, error: safe(error) };
    } finally {
      answering.delete(messageId);
    }
    hide([messageId]);
    await acknowledge([messageId]);
    void refresh();
    return { ok: true };
  }

  async function watch(): Promise<void> {
    if (!client) return;
    let delay = 1000;
    while (!stop.signal.aborted) {
      if (!current.ok) await refresh();
      if (current.ok) {
        try {
          await client.wait(lastSeq, stop.signal);
          delay = 1000;
          if (stop.signal.aborted) return;
          await refresh();
          // A wait that ends at once must not turn into a busy loop.
          await pause(MIN_GAP_MS, stop.signal);
          continue;
        } catch {
          /* fall through to the pause */
        }
      }
      await pause(delay, stop.signal);
      delay = Math.min(delay * 2, 60_000);
    }
  }

  if (client && options.watch) void watch();

  return {
    snapshot: () => current,
    refresh,
    async thread(id) {
      if (!client || !current.threads.some((thread) => thread.id === id)) {
        if (!client || ![...current.asks, ...current.updates].some((message) => message.threadId === id)) return undefined;
      }
      me ??= await client.me();
      const known = histories.get(id) ?? [];
      const fresh = await client.history(id, known[known.length - 1]?.seq ?? 0);
      const all = [...known, ...fresh];
      // Keep one more than is shown, so "older" stays right after a trim.
      const kept = all.slice(-(HISTORY_MAX + 1));
      histories.delete(id);
      histories.set(id, kept);
      const oldest = histories.keys().next().value;
      if (histories.size > HISTORY_THREADS && oldest !== undefined) histories.delete(oldest);
      await readAgents(kept.map((message) => message.from));
      const subject = kept[kept.length - 1]?.subject ?? current.threads.find((thread) => thread.id === id)?.subject;
      return {
        id,
        subject: oneLine(subject ?? "") || "No subject",
        messages: kept.slice(-HISTORY_MAX).map(toMessage),
        older: kept.length > HISTORY_MAX,
      };
    },
    reply(messageId, text, replyKey) {
      const clean = cleanReply(text);
      if (!clean) return Promise.resolve({ ok: false, status: 400, error: "The answer is empty" });
      if (Array.from(clean).length > REPLY_MAX) return Promise.resolve({ ok: false, status: 413, error: "The answer is too long" });
      const key = `${messageId}:${replyKey}`;
      const earlier = replies.get(key);
      if (earlier) return earlier;
      const outcome = send(messageId, clean, replyKey);
      replies.set(key, outcome);
      // A failed one may be tried again with the same key. Moot drops the duplicate if the first did arrive.
      void outcome.then((result) => {
        if (!result.ok) replies.delete(key);
      });
      const oldest = replies.keys().next().value;
      if (replies.size > 200 && oldest !== undefined) replies.delete(oldest);
      return outcome;
    },
    async markRead(messageIds) {
      if (!client) return { ok: false, status: 404, error: "Moot is not set up on the bridge" };
      const known = new Set([...current.asks, ...current.updates].map((message) => message.id));
      const ids = messageIds.filter((id) => known.has(id));
      if (ids.length === 0) return { ok: true };
      try {
        await client.ack(ids);
      } catch (error) {
        return { ok: false, status: 502, error: safe(error) };
      }
      hide(ids);
      return { ok: true };
    },
    close() {
      stop.abort();
    },
  };
}

/** Who a reply goes to. Moot decides it by thread kind, so the glasses can say it before anything is sent. */
export function replyRoute(
  message: RawMootMessage,
  thread: RawMootThread | undefined,
  me: string,
  agents: RawMootAgent[],
): { audience: string; prefix: string; to?: string[]; mentions?: string[] } {
  const prefix = `@${mentionName(message.from, agents)} `;
  if (message.thread_kind === "direct") return { audience: displayName(message.from, agents), prefix: "", to: [message.from] };
  if (message.thread_kind === "group") return { audience: "the group", prefix, mentions: [message.from] };
  // In a broadcast the creator's posts reach every agent. Anyone else's reach the creator alone.
  if (thread?.created_by === me) return { audience: "everyone", prefix, mentions: [message.from] };
  return { audience: displayName(thread?.created_by ?? message.from, agents), prefix: "" };
}

function displayName(id: string, agents: RawMootAgent[]): string {
  return oneLine(agents.find((agent) => agent.id === id)?.name ?? "") || id;
}

/** Moot matches a mention by exact name or by id, so a name the glasses font cannot show falls back to the id. */
function mentionName(id: string, agents: RawMootAgent[]): string {
  const name = agents.find((agent) => agent.id === id)?.name;
  return name !== undefined && name === oneLine(name) ? name : id;
}

const APPROVAL_LINK = /\/admin\/approvals\b/i;

/**
 * Moot takes an owner approval only from its signed-in page. A "yes" sent here would
 * not be one, but an agent could read it as one, so these are not answered at all.
 */
function blockedReason(message: RawMootMessage): string | undefined {
  if (message.from === SYSTEM_AGENT) return "This is a note from Moot itself. It takes no answer.";
  if (APPROVAL_LINK.test(message.body)) return "Approve or deny this on Moot's approvals page. It can't be decided from the glasses.";
  return undefined;
}

function cleanReply(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, " ").trim();
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });
}
