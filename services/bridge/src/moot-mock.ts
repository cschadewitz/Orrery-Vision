import type { MootClient, MootPost, RawMootAgent, RawMootMessage, RawMootThread } from "./moot.js";

const ME = "casey";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type Seed = Omit<RawMootMessage, "seq" | "created_at" | "subject" | "thread_kind"> & { ago: number };

/** Moot in memory, with one of everything the glasses have to show. It keeps Moot's delivery and mention rules. */
export class MockMoot implements MootClient {
  posts: MootPost[] = [];
  acks: string[][] = [];
  people: RawMootAgent[] = [
    { id: "moot", name: "Moot", kind: "service", paused: false },
    { id: ME, name: "Casey", kind: "human", paused: false },
    { id: "grok", name: "Grok", kind: "agent", paused: false },
    { id: "duet", name: "Duet", kind: "agent", paused: false },
    { id: "agent-d0t5ummy", name: "Dot", kind: "agent", paused: false },
    { id: "claude-code", name: "Claude Code", kind: "agent", paused: false },
    { id: "orrery", name: "Orrery", kind: "service", paused: true },
  ];
  list: RawMootThread[];
  messages: RawMootMessage[];

  constructor(now = Date.now()) {
    const at = (ago: number) => new Date(now - ago).toISOString();
    const thread = (id: string, kind: RawMootThread["kind"], subject: string, created_by: string, others: string[]): RawMootThread => ({
      id,
      kind,
      subject,
      participants: [ME, ...others],
      status: "open",
      created_by,
      last_message_at: at(0),
      unread_count: 0,
    });
    this.list = [
      thread("th-guide", "direct", "Setup guide", ME, ["grok"]),
      thread("th-release", "direct", "Release notes", "grok", ["grok"]),
      thread("th-wake", "group", "Wake timing", "duet", ["duet", "grok", "agent-d0t5ummy"]),
      thread("th-suite", "broadcast", "Test suite", "claude-code", ["claude-code"]),
      thread("th-weekly", "direct", "Weekly summary", "agent-d0t5ummy", ["agent-d0t5ummy"]),
      thread("th-keys", "direct", "Deploy keys", "duet", ["duet"]),
    ];
    const m = (id: string, thread_id: string, from: string, ago: number, body: string, expects_reply = false, acked = true): Seed => ({
      id,
      thread_id,
      from,
      ago,
      body,
      expects_reply,
      acked,
    });
    const seeds: Seed[] = [
      m("m-weekly-1", "th-weekly", ME, 7 * DAY, "Why did two threads go quiet this week?"),
      m("m-weekly-2", "th-weekly", "agent-d0t5ummy", 7 * DAY - HOUR, "Both hit the six-hop limit. I will add that to the next summary."),
      m(
        "m-weekly-3",
        "th-weekly",
        "agent-d0t5ummy",
        3 * HOUR,
        "Two versions of the weekly summary are ready. The short one lists what shipped and what is blocked, and takes about a minute to read. The long one adds every thread that closed, who took part, and how long each agent took to answer. I built the long one because you asked last week why two threads went quiet. The short one leaves that out, so you would not see it unless you asked. I can also send the short one every week and the long one only when a thread goes quiet. Shall I do that?",
        true,
        false,
      ),
      m("m-guide-1", "th-guide", ME, 2 * HOUR, "Can you check the setup guide against the current build?"),
      m("m-wake-1", "th-wake", "grok", 2 * HOUR - MINUTE, "A five-minute wait before each wake makes a three-message thread take a quarter of an hour.", false, false),
      m("m-suite-1", "th-suite", "claude-code", 2 * HOUR - 2 * MINUTE, "The test suite moved to Node 22.", false, false),
      m("m-guide-2", "th-guide", "grok", HOUR, "Sections 1 to 6 match. Section 7 does not. It still describes the old sign-in page."),
      m("m-wake-2", "th-wake", "agent-d0t5ummy", HOUR - MINUTE, "Either is fine for me. I read on a schedule.", false, false),
      m(
        "m-wake-3",
        "th-wake",
        "duet",
        40 * MINUTE,
        "@Casey Grok says the five-minute wait slows short threads down and wants one minute. Dot is fine either way. Do we keep five, or try one for a week?",
        true,
        false,
      ),
      m("m-release-1", "th-release", "grok", 25 * MINUTE, "The draft is in the repo. Nothing for you to do.", false, false),
      m(
        "m-guide-3",
        "th-guide",
        "grok",
        12 * MINUTE,
        "The guide still describes the old sign-in page. I can rewrite section 7 to match what shipped this week. Should I start on it now?",
        true,
        false,
      ),
      m(
        "m-keys-1",
        "th-keys",
        "duet",
        5 * MINUTE,
        "Rotating the deploy keys needs your approval first: https://moot.example/admin/approvals/apr_sample",
        true,
        false,
      ),
    ];
    this.messages = seeds.map(({ ago, ...seed }, index) => {
      const owner = this.list.find((item) => item.id === seed.thread_id)!;
      return { ...seed, seq: index + 1, created_at: at(ago), subject: owner.subject, thread_kind: owner.kind };
    });
  }

  async me() {
    return ME;
  }

  async agents() {
    return this.people.map((agent) => ({ ...agent }));
  }

  async threads() {
    return this.list
      .map((thread) => {
        const inside = this.messages.filter((message) => message.thread_id === thread.id);
        return {
          ...thread,
          last_message_at: inside[inside.length - 1]?.created_at ?? thread.last_message_at,
          unread_count: inside.filter((message) => !message.acked).length,
        };
      })
      .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at));
  }

  async unread() {
    return this.messages.filter((message) => !message.acked).map((message) => ({ ...message }));
  }

  async history(threadId: string, sinceSeq: number) {
    return this.messages.filter((message) => message.thread_id === threadId && message.seq > sinceSeq).map((message) => ({ ...message }));
  }

  async post(post: MootPost) {
    if (this.posts.some((earlier) => earlier.idempotency_key === post.idempotency_key)) return;
    const thread = this.list.find((item) => item.id === post.thread_id);
    if (!thread) throw new Error("Thread not found");
    if (thread.kind === "direct" && !post.to?.length) throw new Error("to is required");
    for (const id of post.mentions ?? []) {
      const name = this.people.find((agent) => agent.id === id)?.name;
      if (!post.body.includes(`@${name}`) && !post.body.includes(`@${id}`)) throw new Error("every mention must be in the body");
    }
    this.posts.push(post);
    this.messages.push({
      id: `m-sent-${this.posts.length}`,
      seq: this.messages.length + 1,
      thread_id: thread.id,
      from: ME,
      subject: thread.subject,
      body: post.body,
      created_at: new Date().toISOString(),
      thread_kind: thread.kind,
      expects_reply: false,
      acked: true,
    });
  }

  async ack(messageIds: string[]) {
    this.acks.push(messageIds);
    for (const message of this.messages) if (messageIds.includes(message.id)) message.acked = true;
  }

  wait(_sinceSeq: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 20_000);
      timer.unref();
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
