import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { MootSnapshot, MootThreadPage } from "@orrery-vision/shared";
import WebSocket from "ws";
import { BridgeAuth } from "../src/auth.js";
import { checkMootUrl, configFromEnv } from "../src/config.js";
import { MockGithub, MockOrrery } from "../src/mock.js";
import { MockMoot } from "../src/moot-mock.js";
import { createLiveMootClient, createMootService } from "../src/moot.js";
import { startBridge, type BridgeHandle } from "../src/server.js";

const handles: BridgeHandle[] = [];
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(handles.splice(0).map((handle) => handle.close()));
  for (const server of servers.splice(0)) server.close();
});

const headers = { authorization: "Bearer dev-bridge-key", "content-type": "application/json" };

async function boot(moot: MockMoot | null = new MockMoot()) {
  const orrery = new MockOrrery();
  const handle = await startBridge({ host: "127.0.0.1", port: 0, auth: new BridgeAuth("dev-bridge-key"), orrery, github: new MockGithub(), pollMs: 0, moot: moot ?? undefined });
  handles.push(handle);
  const get = async <T>(path: string) => {
    const response = await fetch(`${handle.url}${path}`, { headers });
    return { status: response.status, body: (await response.json()) as T };
  };
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`${handle.url}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as { ok: boolean; error?: string } };
  };
  return { handle, orrery, get, post };
}

async function service(moot = new MockMoot(), now?: () => number) {
  const made = createMootService({ client: moot, now });
  await made.refresh();
  return { moot, made };
}

describe("moot over the bridge", () => {
  it("splits what needs an answer from what does not, with names", async () => {
    const { get } = await boot();
    const { body } = await get<MootSnapshot>("/v1/moot");
    expect(body.ok).toBe(true);
    expect(body.asks.map((ask) => [ask.from, ask.subject])).toEqual([
      ["Dot", "Weekly summary"],
      ["Duet", "Wake timing"],
      ["Grok", "Setup guide"],
      ["Duet", "Deploy keys"],
    ]);
    expect(body.updates.map((update) => update.from)).toEqual(["Grok", "Dot", "Claude Code", "Grok"]);
    expect(body.agents.map((agent) => agent.id)).not.toContain("casey");
    expect(body.threads.find((thread) => thread.id === "th-wake")).toMatchObject({ who: "group of 4", needsYou: true, unread: 3 });
  });

  it("needs the bridge session", async () => {
    const { handle } = await boot();
    for (const path of ["/v1/moot", "/v1/moot/threads/th-guide"]) expect((await fetch(`${handle.url}${path}`)).status).toBe(401);
    expect((await fetch(`${handle.url}/v1/moot/reply`, { method: "POST", body: "{}" })).status).toBe(401);
  });

  it("answers a direct message, marks it read, and tells every screen", async () => {
    const moot = new MockMoot();
    const { handle, get, post } = await boot(moot);
    await get("/v1/moot");
    const socket = new WebSocket(`${handle.url.replace("http", "ws")}/v1/stream`);
    const gone = new Promise<void>((resolve) => {
      socket.on("message", (data) => {
        const message = JSON.parse(data.toString()) as { type: string; snapshot?: MootSnapshot };
        if (message.type === "moot" && message.snapshot?.ok && !message.snapshot.asks.some((ask) => ask.id === "m-guide-3")) resolve();
      });
    });
    await new Promise((resolve) => socket.on("open", resolve));
    const ready = new Promise((resolve) => socket.once("message", resolve));
    socket.send(JSON.stringify({ type: "auth", token: "dev-bridge-key" }));
    await ready;
    const sent = await post("/v1/moot/reply", { messageId: "m-guide-3", text: "Yes.", replyKey: "text-00000001" });
    expect(sent).toEqual({ status: 200, body: { ok: true } });
    expect(moot.posts).toEqual([
      { thread_id: "th-guide", in_reply_to: "m-guide-3", body: "Yes.", to: ["grok"], idempotency_key: "orrery-vision:m-guide-3:text-00000001" },
    ]);
    expect(moot.acks).toEqual([["m-guide-3"]]);
    await gone;
    socket.close();
  });

  it("refuses malformed replies", async () => {
    const { post } = await boot();
    expect((await post("/v1/moot/reply", { messageId: "m-guide-3", text: "Yes." })).status).toBe(400);
    expect((await post("/v1/moot/reply", { messageId: "m-guide-3", text: "Yes.", replyKey: "no spaces allowed" })).status).toBe(400);
    expect((await post("/v1/moot/reply", { messageId: "m-guide-3", text: " \n", replyKey: "text-00000001" })).status).toBe(400);
    expect((await post("/v1/moot/read", { messageIds: "all" })).status).toBe(400);
  });

  it("opens a thread and only threads the owner is in", async () => {
    const { get } = await boot();
    await get("/v1/moot");
    const { body } = await get<MootThreadPage>("/v1/moot/threads/th-guide");
    expect(body.messages.map((message) => message.mine)).toEqual([true, false, false]);
    expect((await get("/v1/moot/threads/th-other")).status).toBe(404);
  });

  it("keeps Orrery working without Moot, and with a broken one", async () => {
    const none = await boot(null);
    expect((await none.get<MootSnapshot>("/v1/moot")).body.configured).toBe(false);
    expect((await none.get("/v1/inbox")).status).toBe(200);
    const broken = new MockMoot();
    broken.unread = async () => {
      throw new Error("database is down");
    };
    const { get } = await boot(broken);
    expect((await get<MootSnapshot>("/v1/moot")).body).toMatchObject({ configured: true, ok: false, error: "database is down" });
    expect((await get<{ waiting: number }>("/v1/inbox")).body.waiting).toBe(3);
  });
});

describe("moot replies", () => {
  it("mentions the agent in a group, so it is woken", async () => {
    const { moot, made } = await service();
    expect(made.snapshot().asks.find((ask) => ask.id === "m-wake-3")).toMatchObject({ replyTo: "the group", replyPrefix: "@Duet ", people: 4 });
    expect(await made.reply("m-wake-3", "Try one.", "text-00000001")).toEqual({ ok: true });
    expect(moot.posts[0]).toMatchObject({ body: "@Duet Try one.", mentions: ["duet"] });
    expect(moot.posts[0]).not.toHaveProperty("to");
  });

  it("says when a reply reaches everyone", async () => {
    const moot = new MockMoot();
    moot.list.find((thread) => thread.id === "th-suite")!.created_by = "casey";
    const message = moot.messages.find((item) => item.id === "m-suite-1")!;
    message.expects_reply = true;
    const { made } = await service(moot);
    expect(made.snapshot().asks.find((ask) => ask.id === "m-suite-1")).toMatchObject({ replyTo: "everyone", replyPrefix: "@Claude Code " });
  });

  it("falls back to the id when a name can't be shown", async () => {
    const moot = new MockMoot();
    moot.people.find((agent) => agent.id === "duet")!.name = "Duet \u{1F680}";
    const { made } = await service(moot);
    expect(await made.reply("m-wake-3", "Yes.", "text-00000001")).toEqual({ ok: true });
    expect(moot.posts[0]?.body).toBe("@duet Yes.");
  });

  it("never answers an owner approval", async () => {
    const { moot, made } = await service();
    expect(made.snapshot().asks.find((ask) => ask.id === "m-keys-1")?.answerable).toBe(false);
    expect(await made.reply("m-keys-1", "Yes.", "text-00000001")).toMatchObject({ ok: false, status: 409 });
    expect(moot.posts).toEqual([]);
  });

  it("only answers messages that wait for the owner", async () => {
    const { moot, made } = await service();
    expect(await made.reply("m-release-1", "Yes.", "text-00000001")).toMatchObject({ status: 409 });
    expect(await made.reply("m-guide-2", "Yes.", "text-00000001")).toMatchObject({ status: 404 });
    expect(await made.reply("nope", "Yes.", "text-00000001")).toMatchObject({ status: 404 });
    expect(moot.posts).toEqual([]);
  });

  it("posts once for repeated and simultaneous sends", async () => {
    const { moot, made } = await service();
    const both = await Promise.all([made.reply("m-guide-3", "Yes.", "text-00000001"), made.reply("m-guide-3", "Yes.", "text-00000001")]);
    expect(both).toEqual([{ ok: true }, { ok: true }]);
    expect(await made.reply("m-guide-3", "Yes.", "text-00000001")).toEqual({ ok: true });
    expect(await made.reply("m-guide-3", "No.", "text-00000002")).toMatchObject({ ok: false });
    expect(moot.posts).toHaveLength(1);
  });

  it("stops if the audience changed after it was shown", async () => {
    const { moot, made } = await service();
    moot.people.find((agent) => agent.id === "grok")!.name = "Someone else";
    expect(await made.reply("m-guide-3", "Yes.", "text-00000001")).toMatchObject({ ok: false, status: 409 });
    expect(moot.posts).toEqual([]);
  });

  it("keeps an answered message hidden and retries when marking it read fails", async () => {
    const { moot, made } = await service();
    const ack = moot.ack.bind(moot);
    moot.ack = async () => {
      throw new Error("timeout");
    };
    expect(await made.reply("m-guide-3", "Yes.", "text-00000001")).toEqual({ ok: true });
    expect(made.snapshot().asks.some((ask) => ask.id === "m-guide-3")).toBe(false);
    moot.ack = ack;
    await made.refresh();
    expect(moot.acks).toEqual([["m-guide-3"]]);
    expect(made.snapshot().ok).toBe(true);
  });

  it("limits replies", async () => {
    let now = Date.now();
    const moot = new MockMoot();
    for (let index = 0; index < 25; index += 1) {
      moot.messages.push({ ...moot.messages.find((message) => message.id === "m-guide-3")!, id: `extra-${index}`, seq: 100 + index });
    }
    const { made } = await service(moot, () => now);
    const results = [];
    for (let index = 0; index < 25; index += 1) results.push(await made.reply(`extra-${index}`, "Yes.", "text-00000001"));
    expect(results.filter((result) => result.ok)).toHaveLength(20);
    expect(results[24]).toMatchObject({ status: 429 });
    now += 11 * 60_000;
    expect(await made.reply("extra-24", "Yes.", "text-00000001")).toEqual({ ok: true });
  });

  it("marks only known messages read", async () => {
    const { moot, made } = await service();
    expect(await made.markRead(["m-release-1", "somebody-elses"])).toEqual({ ok: true });
    expect(moot.acks).toEqual([["m-release-1"]]);
    expect(made.snapshot().updates.some((update) => update.id === "m-release-1")).toBe(false);
  });

  it("reads only what is new when a thread is opened again", async () => {
    const { moot, made } = await service();
    const asked: number[] = [];
    const history = moot.history.bind(moot);
    moot.history = async (id, since) => {
      asked.push(since);
      return history(id, since);
    };
    await made.thread("th-guide");
    await made.reply("m-guide-3", "Yes.", "text-00000001");
    const page = await made.thread("th-guide");
    expect(page?.messages.map((message) => message.body).pop()).toBe("Yes.");
    expect(asked[0]).toBe(0);
    expect(asked[1]).toBeGreaterThan(0);
  });
});

describe("moot client", () => {
  async function fake(answer: (path: string) => { status?: number; body: unknown }) {
    const seen: { path: string; auth?: string }[] = [];
    const server = createServer((req, res) => {
      seen.push({ path: req.url ?? "", auth: req.headers.authorization });
      const { status = 200, body } = answer(req.url ?? "");
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
  }

  it("refuses an agent's token and a read-only one", async () => {
    const agent = await fake(() => ({ body: { agent_id: "grok", kind: "agent", can_write: true, scopes: ["moot:read", "moot:write"] } }));
    await expect(createLiveMootClient(agent.url, "moot_sk_x", []).me()).rejects.toThrow(/your own human account/);
    const reader = await fake(() => ({ body: { agent_id: "casey", kind: "human", can_write: true, scopes: ["moot:read"] } }));
    await expect(createLiveMootClient(reader.url, "moot_sk_x", []).me()).rejects.toThrow(/moot:write/);
  });

  it("reads every page and hides the token in errors", async () => {
    const message = { id: "a", seq: 1, thread_id: "t", from: "grok", body: "Hi", created_at: "2026-12-25T00:00:00Z", thread_kind: "direct", expects_reply: true, acked: false };
    const { url, seen } = await fake((path) =>
      path.includes("since_seq=0")
        ? { body: { messages: [message], next_seq: 1, has_more: true } }
        : path.includes("since_seq=1")
          ? { body: { messages: [{ ...message, id: "b", seq: 2 }], next_seq: 2, has_more: false } }
          : { status: 401, body: { error: { code: "unauthorized", message: "bad moot_sk_secret" } } },
    );
    const client = createLiveMootClient(url, "moot_sk_secret", ["moot_sk_secret"]);
    expect((await client.unread()).map((item) => item.id)).toEqual(["a", "b"]);
    expect(seen[0]?.auth).toBe("Bearer moot_sk_secret");
    await expect(client.threads()).rejects.toThrow("bad [redacted]");
  });
});

describe("moot settings", () => {
  const keys = ["MOOT_TOKEN", "MOOT_URL", "MOOT_MOCK", "ORRERY_TOKEN", "ORRERY_MOCK", "GITHUB_TOKEN", "GITHUB_MOCK"];
  const withEnv = (env: Record<string, string>) => {
    const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    for (const key of keys) delete process.env[key];
    Object.assign(process.env, env);
    try {
      return configFromEnv().mootMode;
    } finally {
      for (const key of keys) {
        if (before[key] === undefined) delete process.env[key];
        else process.env[key] = before[key];
      }
    }
  };

  it("never shows sample asks next to a live Orrery", () => {
    expect(withEnv({})).toBe("mock");
    expect(withEnv({ ORRERY_TOKEN: "x" })).toBe("off");
    expect(withEnv({ ORRERY_TOKEN: "x", MOOT_TOKEN: "y", MOOT_URL: "https://moot.example" })).toBe("live");
    expect(() => withEnv({ MOOT_TOKEN: "y" })).toThrow(/MOOT_URL/);
  });

  it("sends the token only over https or inside this computer", () => {
    expect(() => checkMootUrl("http://moot.example")).toThrow(/https/);
    expect(() => checkMootUrl("http://127.0.0.1:8080")).not.toThrow();
    expect(() => checkMootUrl("https://moot.example")).not.toThrow();
  });
});
