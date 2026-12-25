import { measureTextWrap } from "@evenrealities/pretext";
import { describe, expect, it } from "vitest";
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  LINE_HEIGHT,
  MOOT_DIRECTIONS,
  TIMING,
  type Action,
  type MootAsk,
  type MootCommand,
  type MootDirection,
  type MootSnapshot,
  type MootStyle,
  type Source,
  type Step,
  type World,
} from "../src/index.js";
import { INNER } from "../src/ui/draw.js";
import { pagesOf, replyKey, threadText } from "../src/moot/parts.js";
import { question } from "../src/moot/one-inbox.js";

const T0 = Date.parse("2026-12-25T04:00:00.000Z");
const ago = (minutes: number) => new Date(T0 - minutes * 60_000).toISOString();

const LONG = `${"The long version lists every thread that closed and who took part. ".repeat(12)}Shall I send it?`;

function ask(id: string, from: string, minutes: number, body: string, extra: Partial<MootAsk> = {}): MootAsk {
  return {
    id,
    threadId: `th-${id}`,
    subject: `About ${id}`,
    kind: "direct",
    fromId: from.toLowerCase(),
    from,
    mine: false,
    body,
    cut: false,
    at: ago(minutes),
    people: 2,
    replyTo: from,
    replyPrefix: "",
    answerable: true,
    ...extra,
  };
}

function snapshot(): MootSnapshot {
  const asks = [
    ask("weekly", "Dot", 180, LONG),
    ask("wake", "Duet", 40, "Do we keep five, or try one?", { kind: "group", people: 4, replyTo: "the group", replyPrefix: "@Duet " }),
    ask("guide", "Grok", 12, "Should I start on it now?"),
    ask("keys", "Duet", 5, "Please approve.", { answerable: false, blockedReason: "Approve this on Moot's approvals page." }),
  ];
  const { people: _people, replyTo: _to, replyPrefix: _prefix, answerable: _answerable, ...update } = ask("release", "Grok", 25, "The draft is in the repo.");
  return {
    configured: true,
    ok: true,
    asOf: ago(0),
    asks,
    updates: [update],
    threads: [...asks, update].map((message) => ({
      id: message.threadId,
      subject: message.subject,
      kind: message.kind,
      who: message.from,
      lastAt: message.at,
      needsYou: asks.some((item) => item.id === message.id),
      unread: 1,
      closed: false,
    })),
    agents: ["Grok", "Duet", "Dot", "Orrery"].map((name) => ({ id: name.toLowerCase(), name, paused: name === "Orrery" })),
  };
}

/** A small stand-in for the shell: runs timers, applies commands, and draws after every step. */
class Screen {
  world: World;
  state: unknown;
  left = false;
  receipt?: string;
  commands: MootCommand[] = [];
  timers: { token: string; at: number }[] = [];
  constructor(
    readonly direction: MootDirection,
    focus?: string,
    moot: MootSnapshot | null = snapshot(),
  ) {
    this.world = { now: T0, inbox: null, runs: null, moot, online: true, lastSeen: T0, styles: { orrery: "next-up", moot: direction.id }, shownAt: T0 - 5000 };
    this.state = direction.surface.start(this.world, focus);
  }
  get text() {
    return this.direction.surface.page(this.state, this.world).boxes.map((box) => box.text ?? "").join("\n");
  }
  take(step: Step<unknown>) {
    const before = this.text;
    this.state = step.state;
    if (step.leave) {
      this.left = true;
      this.receipt = step.receipt;
    }
    for (const effect of step.effects ?? []) {
      if (effect.type === "timer") this.timers.push({ token: effect.token, at: this.world.now + effect.ms });
      if (effect.type === "moot") this.commands.push(effect.command);
    }
    if (this.text !== before) this.world.shownAt = this.world.now;
    return this;
  }
  act(action: Action, source: Source = "ring") {
    return this.take(this.direction.surface.input(this.state, { action, source, at: this.world.now }, this.world));
  }
  pass(ms: number) {
    const until = this.world.now + ms;
    for (;;) {
      const due = this.timers.filter((timer) => timer.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      this.timers.splice(this.timers.indexOf(due), 1);
      this.world = { ...this.world, now: due.at };
      this.act({ do: "timer", token: due.token }, "touch");
    }
    this.world = { ...this.world, now: until };
    return this.tick();
  }
  tick() {
    const update = this.direction.surface.update;
    return update ? this.take(update(this.state, this.world)) : this;
  }
  down(times = 1) {
    for (let index = 0; index < times; index += 1) this.act({ do: "move", dir: "down" }).pass(100);
    return this;
  }
  up() {
    return this.act({ do: "move", dir: "up" }).pass(100);
  }
  tap(source: Source = "ring") {
    return this.act({ do: "select" }, source);
  }
  back() {
    return this.act({ do: "back" });
  }
  /** Two taps, slow enough to count, then the hold. */
  confirm() {
    return this.pass(TIMING.afterMoveMs).tap().pass(TIMING.readMs + 100).tap().pass(TIMING.holdMs + 1);
  }
  done(ok = true, detail?: string) {
    return this.take(this.direction.surface.result!(this.state, { of: "moot", ok, detail }, this.world));
  }
  get sent() {
    return this.commands.filter((command) => command.type === "reply");
  }
}

const by = (id: MootStyle) => MOOT_DIRECTIONS.find((direction) => direction.id === id)!;

/** Opens the answer screen for Grok's ask with the first reply, "Yes", in focus. */
const REACH: Record<MootStyle, (focus?: string) => Screen> = {
  "ask-cards": () => new Screen(by("ask-cards"), "guide").down(),
  "one-inbox": () => new Screen(by("one-inbox"), "guide"),
  mailbox: () => new Screen(by("mailbox"), "guide").tap(),
  "by-agent": () => new Screen(by("by-agent"), "guide"),
};

describe.each(MOOT_DIRECTIONS.map((direction) => [direction.id, direction] as const))("%s", (id, direction) => {
  it("answers with two taps and shows the words first", () => {
    const screen = REACH[id]().pass(TIMING.afterMoveMs).tap();
    expect(screen.text).toContain('Tap again: "Yes." to Grok');
    expect(screen.commands.filter((command) => command.type !== "open")).toEqual([]);
    screen.pass(TIMING.readMs + 100).tap();
    expect(screen.sent).toEqual([]);
    screen.pass(TIMING.holdMs + 1);
    expect(screen.sent).toEqual([{ type: "reply", messageId: "guide", text: "Yes.", replyKey: replyKey("Yes.") }]);
    screen.done();
    expect(`${screen.text}\n${screen.receipt ?? ""}`).toContain("Sent to Grok.");
    expect(screen.sent).toHaveLength(1);
  });

  it("lets a double tap stop an answer that is on its way", () => {
    const screen = REACH[id]().pass(TIMING.afterMoveMs).tap().pass(TIMING.readMs + 100).tap().pass(300).back().pass(5000);
    expect(screen.sent).toEqual([]);
    expect(screen.left).toBe(false);
  });

  it("does not let the timer of a stopped answer send the next one early", () => {
    const screen = REACH[id]().pass(TIMING.afterMoveMs).tap().pass(TIMING.readMs + 10).tap().pass(100).back();
    screen.pass(100).tap().pass(TIMING.readMs + 10).tap();
    screen.pass(TIMING.holdMs - 500);
    expect(screen.sent).toEqual([]);
    screen.pass(501);
    expect(screen.sent).toHaveLength(1);
  });

  it("drops an answer whose timer was frozen, such as by a locked phone", () => {
    const screen = REACH[id]().pass(TIMING.afterMoveMs).tap().pass(TIMING.readMs + 100).tap();
    const { token } = screen.timers.pop()!;
    screen.world = { ...screen.world, now: screen.world.now + 60_000 };
    screen.act({ do: "timer", token }, "touch");
    expect(screen.sent).toEqual([]);
    expect(screen.text).toContain("Too late. Not sent.");
  });

  it("forgets an armed choice, and ignores a tap right after a swipe", () => {
    const screen = REACH[id]().pass(TIMING.afterMoveMs).tap().pass(TIMING.disarmMs + 10).tap().pass(TIMING.holdMs * 2);
    expect(screen.sent).toEqual([]);
    const quick = REACH[id]().down().tap().tap().pass(TIMING.holdMs * 2);
    expect(quick.sent).toEqual([]);
  });

  it("never sends on voice, a menu entry, or without a connection", () => {
    for (const source of ["voice", "menu"] as const) {
      const screen = REACH[id]().pass(TIMING.afterMoveMs).tap(source).pass(500).tap(source).pass(TIMING.holdMs * 2);
      expect(screen.sent).toEqual([]);
    }
    const offline = REACH[id]().pass(TIMING.afterMoveMs).tap().pass(TIMING.readMs + 100).tap();
    offline.world = { ...offline.world, online: false };
    offline.pass(TIMING.holdMs * 2);
    expect(offline.sent).toEqual([]);
    const down = REACH[id]();
    down.world = { ...down.world, moot: { ...down.world.moot!, ok: false, error: "down" } };
    expect(down.confirm().sent).toEqual([]);
  });

  it("stops when the reply would reach someone else than shown", () => {
    const screen = REACH[id]().pass(TIMING.afterMoveMs).tap().pass(TIMING.readMs + 100).tap();
    const moot = screen.world.moot!;
    screen.world = { ...screen.world, moot: { ...moot, asks: moot.asks.map((item) => (item.id === "guide" ? { ...item, replyTo: "everyone" } : item)) } };
    screen.pass(TIMING.holdMs * 2);
    expect(screen.sent).toEqual([]);
  });

  it("keeps the ask and the same key when sending fails", () => {
    const screen = REACH[id]().confirm().done(false, "Moot unreachable");
    expect(screen.text).toContain("Not sent. Moot unreachable");
    screen.confirm();
    expect(screen.sent).toHaveLength(2);
    expect(screen.sent[0]).toEqual(screen.sent[1]);
  });

  it("waits for the outcome when the message disappears first", () => {
    const screen = REACH[id]().confirm();
    const moot = screen.world.moot!;
    screen.world = { ...screen.world, moot: { ...moot, asks: moot.asks.filter((item) => item.id !== "guide") } };
    screen.pass(1000);
    expect(screen.text).toContain("Sending to Grok");
    screen.done();
    expect(`${screen.text}\n${screen.receipt ?? ""}`).toContain("Sent to Grok.");
  });

  it("moves on when the message was handled somewhere else", () => {
    const screen = REACH[id]();
    const moot = screen.world.moot!;
    screen.world = { ...screen.world, moot: { ...moot, asks: moot.asks.filter((item) => item.id !== "guide") } };
    screen.pass(1000);
    expect(`${screen.text}\n${screen.receipt ?? ""}`).toContain("already handled");
  });

  it("offers no answer to an owner approval", () => {
    const screen = new Screen(direction, "keys");
    for (let index = 0; index < 6; index += 1) screen.confirm().down();
    expect(screen.sent.filter((command) => command.type === "reply" && command.messageId === "keys")).toEqual([]);
  });

  it("explains itself without data", () => {
    const empty = { ...snapshot(), asks: [], updates: [], threads: [], agents: [] };
    expect(new Screen(direction, undefined, null).text).toContain("Waiting for the bridge");
    expect(new Screen(direction, undefined, { ...empty, configured: false }).text).toContain("not set up");
    expect(new Screen(direction, undefined, { ...empty, ok: false, error: "401" }).text).toContain("401");
    const clear = new Screen(direction, undefined, empty);
    clear.down().tap().back();
    expect(clear.text.length).toBeGreaterThan(5);
    expect(direction.waiting(clear.world)).toEqual([]);
  });

  it("draws every reachable page inside the glasses' limits, and always lets you out", () => {
    let seed = 7;
    const random = (count: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % count;
    for (let walk = 0; walk < 12; walk += 1) {
      const screen = new Screen(direction, walk % 2 ? undefined : ["weekly", "wake", "guide", "keys"][walk / 2 % 4]);
      for (let index = 0; index < 60 && !screen.left; index += 1) {
        const roll = random(10);
        if (roll < 4) screen.down();
        else if (roll < 5) screen.up();
        else if (roll < 8) screen.pass(random(2) * 1600).tap();
        else if (roll < 9) screen.pass(3000);
        else screen.back();
        check(screen);
        const last = screen.commands[screen.commands.length - 1];
        if (last && last.type !== "open" && random(2)) {
          screen.done(random(4) > 0, "No luck");
          check(screen);
        }
      }
      for (let index = 0; index < 8 && !screen.left; index += 1) {
        if (screen.text.includes("Sending to") || screen.text.includes("Marking it read...")) screen.done();
        screen.back();
      }
      expect(screen.left).toBe(true);
    }
  });
});

function check(screen: Screen) {
  const { boxes } = screen.direction.surface.page(screen.state, screen.world);
  expect(boxes.length).toBeLessThanOrEqual(8);
  expect(new Set(boxes.map((box) => box.name)).size).toBe(boxes.length);
  expect(boxes.filter((box) => box.capture)).toHaveLength(1);
  for (const box of boxes) {
    expect(box.name.length).toBeLessThanOrEqual(16);
    expect(box.x + box.w).toBeLessThanOrEqual(CANVAS_WIDTH);
    expect(box.y + box.h).toBeLessThanOrEqual(CANVAS_HEIGHT);
    expect(Buffer.byteLength(box.text ?? "")).toBeLessThanOrEqual(999);
    const edge = 2 * ((box.pad ?? 0) + (box.border ?? 0));
    const lines = measureTextWrap(box.text ?? "", box.w - edge - (box.w > 300 ? 8 : 0)).lineCount;
    expect(lines * LINE_HEIGHT, `${box.name}: ${box.text}`).toBeLessThanOrEqual(box.h - edge);
  }
}

describe("shared home", () => {
  it("lists every ask for one inbox, and one row for the others", () => {
    const { world } = new Screen(by("one-inbox"));
    expect(by("one-inbox").waiting(world).map((item) => item.key)).toEqual(["moot:weekly", "moot:wake", "moot:guide", "moot:keys"]);
    for (const id of ["ask-cards", "mailbox", "by-agent"] as const) {
      const [row, ...rest] = by(id).waiting(world);
      expect(rest).toEqual([]);
      expect(row).toMatchObject({ key: "moot:keys", title: "Dot, Duet, Grok", open: { to: "moot" } });
    }
  });
});

describe("ask cards", () => {
  it("skips with Later, then offers updates and threads", () => {
    const screen = new Screen(by("ask-cards"));
    expect(screen.text).toContain("1/4  Dot asks");
    screen.tap();
    expect(screen.text).toContain("2/4  Duet asks");
    screen.tap().tap().tap();
    expect(screen.text).toContain("Go through 4 asks");
    screen.down().tap();
    expect(screen.text).toContain("The draft is in the repo.");
    screen.tap();
    expect(screen.commands).toEqual([{ type: "read", messageIds: ["release"] }]);
  });

  it("goes to the next card after an answer, and a stray tap there does nothing", () => {
    const screen = new Screen(by("ask-cards"), "wake").down().confirm().done();
    expect(screen.sent[0]).toMatchObject({ messageId: "wake" });
    expect(screen.text).toContain("Grok asks");
    screen.tap();
    expect(screen.text).toContain("Grok asks");
  });

  it("goes on after a skipped card, also when Moot drops the answered one first", () => {
    const screen = new Screen(by("ask-cards"), "weekly").tap().down().confirm();
    const moot = screen.world.moot!;
    screen.world = { ...screen.world, moot: { ...moot, asks: moot.asks.filter((item) => item.id !== "wake") } };
    screen.tick().done();
    expect(screen.text).toContain("Grok asks");
  });

  it("reads a long message to the end before an answer can be picked", () => {
    const screen = new Screen(by("ask-cards"), "weekly").down();
    screen.confirm();
    expect(screen.sent).toEqual([]);
  });
});

describe("mailbox", () => {
  it("asks for the thread again when something new arrives", () => {
    const screen = new Screen(by("mailbox"), "guide").tick();
    expect(screen.commands).toEqual([{ type: "open", threadId: "th-guide" }]);
    screen.pass(3000);
    expect(screen.commands).toHaveLength(1);
    const moot = screen.world.moot!;
    screen.world = { ...screen.world, moot: { ...moot, threads: moot.threads.map((thread) => (thread.id === "th-guide" ? { ...thread, lastAt: ago(0) } : thread)) } };
    screen.tick();
    expect(screen.commands).toHaveLength(2);
  });
});

describe("text", () => {
  it("keeps the newest messages of a long thread", () => {
    const messages = Array.from({ length: 60 }, (_, index) => ({ ...ask(`m${index}`, "Grok", 60 - index, `Message ${index} ${"x ".repeat(200)}`) }));
    const value = threadText(messages, false, T0);
    expect(value).toContain("Message 59");
    expect(value).not.toContain("Message 3 ");
    expect(value.startsWith("Older messages are in Moot.")).toBe(true);
  });

  it("fills the newest page of a thread and loses nothing", () => {
    const value = Array.from({ length: 200 }, (_, index) => `word${index}`).join(" ");
    const pages = pagesOf(value, 8, "last");
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.join(" ")).toBe(value);
    expect(measureTextWrap(pages[pages.length - 1]!, INNER).lineCount).toBe(8);
    const talk = pagesOf(`${"old words ".repeat(90)}\n\nGrok 12m: ${"new words ".repeat(40)}`, 8, "last");
    expect(talk[talk.length - 1]!.startsWith("Grok 12m:")).toBe(true);
    expect(pagesOf("", 8, "last")).toEqual([""]);
    expect(pagesOf("x".repeat(2000), 8, "last").join("")).toBe("x".repeat(2000));
  });

  it("puts the question on an inbox row", () => {
    expect(question("The guide is old. Should I start now? I have time.")).toBe("Should I start now?");
    expect(question("No question here")).toBe("No question here");
  });
});
