import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { encodeWav } from "@orrery-vision/shared";
import WebSocket from "ws";
import { BridgeAuth } from "../src/auth.js";
import { FailingGithub, MockGithub, MockOrrery } from "../src/mock.js";
import { startBridge, type BridgeHandle } from "../src/server.js";

const handles: BridgeHandle[] = [];
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(handles.splice(0).map((handle) => handle.close()));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function boot(options?: { github?: MockGithub | FailingGithub; key?: string | null }) {
  const orrery = new MockOrrery();
  const github = options?.github ?? new MockGithub();
  const key = options?.key === null ? undefined : (options?.key ?? "dev-bridge-key");
  const micDir = mkdtempSync(join(tmpdir(), "orrery-mic-"));
  dirs.push(micDir);
  const handle = await startBridge({
    host: "127.0.0.1",
    port: 0,
    auth: new BridgeAuth(key),
    orrery,
    github,
    pollMs: 0,
    secrets: ["dev-bridge-key"],
    orreryMode: "mock",
    githubMode: "mock",
    micDir,
  });
  handles.push(handle);
  return { handle, orrery };
}

function authHeaders(key = "dev-bridge-key"): Record<string, string> {
  return { authorization: `Bearer ${key}`, "content-type": "application/json" };
}

async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

interface InboxBody {
  waiting: number;
  items: { kind: string; id: string; options: { id: string }[] }[];
  github: { ok: boolean };
}

describe("bridge http", () => {
  it("serves the inbox without standing grants and without upstream tokens", async () => {
    const { handle } = await boot();
    const health = await fetch(`${handle.url}/health`);
    expect(health.status).toBe(200);
    expect(health.headers.get("access-control-allow-origin")).toBe("*");

    const denied = await fetch(`${handle.url}/v1/inbox`);
    expect(denied.status).toBe(401);

    const response = await fetch(`${handle.url}/v1/inbox`, { headers: authHeaders() });
    const inbox = await readJson<InboxBody>(response);
    expect(inbox.waiting).toBe(3);
    expect(inbox.items.some((item: { kind: string }) => item.kind === "github")).toBe(true);
    const gate = inbox.items.find((item) => item.id === "req-allow");
    expect(gate?.options.map((option) => option.id)).toEqual(["allow", "deny"]);
    expect(JSON.stringify(inbox)).not.toMatch(/token|allow_always|Allow always/i);
  });

  it("answers once, copies the live target, and never sends always", async () => {
    const { handle, orrery } = await boot();
    const refused = await fetch(`${handle.url}/v1/answer`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ requestId: "req-allow", runId: "run-1", optionId: "allow", always: { decision: "allow" } }),
    });
    expect(refused.status).toBe(400);
    expect(orrery.answers).toEqual([]);

    const hidden = await fetch(`${handle.url}/v1/answer`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ requestId: "req-allow", runId: "run-1", optionId: "allow_always" }),
    });
    expect(hidden.status).toBe(400);
    expect(orrery.answers).toEqual([]);

    const text = await fetch(`${handle.url}/v1/answer`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ requestId: "req-note", runId: "run-3", optionId: "hello" }),
    });
    expect(text.status).toBe(409);

    const ok = await fetch(`${handle.url}/v1/answer`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ requestId: "req-allow", runId: "run-1", optionId: "allow" }),
    });
    const body = await readJson<{ ok: boolean }>(ok);
    expect(ok.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(orrery.answers).toEqual([
      {
        requestId: "req-allow",
        runId: "run-1",
        optionId: "allow",
        resume: false,
        live: {
          instanceId: "inst",
          sessionId: "sess",
          turnId: "turn",
          invocationId: "inv",
          runId: "run-1",
          stepRunId: "step-1",
          requestId: "req-allow",
        },
      },
    ]);
    expect(orrery.resumes).toEqual(["run-1"]);
    const inbox = await readJson<InboxBody>(await fetch(`${handle.url}/v1/inbox`, { headers: authHeaders() }));
    expect(inbox.items.some((item) => item.id === "req-allow")).toBe(false);
  });

  it("still lists Orrery when GitHub fails", async () => {
    const { handle } = await boot({ github: new FailingGithub() });
    const inbox = await readJson<InboxBody>(await fetch(`${handle.url}/v1/inbox`, { headers: authHeaders() }));
    expect(inbox.waiting).toBe(3);
    expect(inbox.github.ok).toBe(false);
    expect(inbox.items.every((item: { kind: string }) => item.kind === "orrery")).toBe(true);
  });

  it("pairs from loopback and then accepts the session", async () => {
    const { handle } = await boot({ key: null });
    const nonce = "client-nonce-0123456789";
    const started = await readJson<{ code: string; pairId: string }>(
      await fetch(`${handle.url}/v1/pair/start`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientNonce: nonce }),
      }),
    );
    expect(started.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    const denied = await fetch(`${handle.url}/v1/inbox`);
    expect(denied.status).toBe(401);

    const confirm = await fetch(`${handle.url}/v1/pair/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: started.code.replace("-", "") }),
    });
    expect(confirm.status).toBe(200);

    const polled = await readJson<{ status: string; sessionToken: string }>(
      await fetch(`${handle.url}/v1/pair/poll?pairId=${started.pairId}&clientNonce=${nonce}`),
    );
    expect(polled.status).toBe("approved");
    const inbox = await fetch(`${handle.url}/v1/inbox`, { headers: authHeaders(polled.sessionToken) });
    expect(inbox.status).toBe(200);

    const socket = new WebSocket(handle.url.replace("http", "ws") + "/v1/stream");
    const message = await new Promise<string>((resolve, reject) => {
      socket.on("open", () => socket.send(JSON.stringify({ type: "auth", token: polled.sessionToken })));
      socket.on("message", (data) => resolve(data.toString()));
      socket.on("error", reject);
    });
    expect(JSON.parse(message)).toEqual({ type: "hello", protocol: 1 });
    socket.close();
  });

  it("answers a preflight for the glasses WebView", async () => {
    const { handle } = await boot();
    const response = await fetch(`${handle.url}/v1/inbox`, {
      method: "OPTIONS",
      headers: { origin: "http://127.0.0.1:5173", "access-control-request-headers": "authorization,content-type" },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:5173");
    expect(response.headers.get("access-control-allow-headers")).toContain("Authorization");
  });

  it("stores a mic clip and serves it back with the bridge key", async () => {
    const { handle } = await boot();
    const wav = Buffer.from(encodeWav(new Uint8Array([0, 0, 8, 0])));
    const denied = await fetch(`${handle.url}/mic-test/clips?source=phone`, {
      method: "POST",
      headers: { "content-type": "audio/wav" },
      body: wav,
    });
    expect(denied.status).toBe(401);

    const saved = await readJson<{ ok: boolean; id: string; source: string; bytes: number }>(
      await fetch(`${handle.url}/mic-test/clips?source=phone`, {
        method: "POST",
        headers: { ...authHeaders(), "content-type": "audio/wav" },
        body: wav,
      }),
    );
    expect(saved.ok).toBe(true);
    expect(saved.source).toBe("phone");
    expect(saved.bytes).toBe(wav.byteLength);
    expect(saved.id).toMatch(/-phone-[a-f0-9]{6}\.wav$/);

    const listed = await readJson<{ clips: { id: string }[] }>(
      await fetch(`${handle.url}/mic-test/clips`, { headers: authHeaders() }),
    );
    expect(listed.clips.map((clip) => clip.id)).toContain(saved.id);

    const downloaded = await fetch(`${handle.url}/mic-test/clips/${saved.id}`, { headers: authHeaders() });
    expect(downloaded.headers.get("content-type")).toContain("audio/wav");
    expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(wav);

    const missing = await fetch(`${handle.url}/mic-test/clips/not-a-clip`, { headers: authHeaders() });
    expect(missing.status).toBe(404);
  });
});
