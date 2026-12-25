import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { isAlwaysOption, type AnswerRequest, type AnswerResponse, type InboxSnapshot, type RunsSnapshot } from "@orrery-vision/shared";
import { WebSocket, WebSocketServer } from "ws";
import { isLoopbackAddress, type BridgeAuth } from "./auth.js";
import type { GithubClient } from "./github.js";
import { createMootService, type MootClient } from "./moot.js";
import { createMicStore, defaultMicDir, type MicStore } from "./mic-store.js";
import { answerableInput, redact, type AnswerCommand, type OrreryClient } from "./orrery.js";
import { toInbox, toRuns } from "./project.js";

export interface BridgeOptions {
  host: string;
  port: number;
  auth: BridgeAuth;
  orrery: OrreryClient;
  github: GithubClient;
  pollMs?: number;
  secrets?: string[];
  orreryMode?: "mock" | "live";
  githubMode?: "mock" | "live";
  /** WAV clips from the glasses mic test. Defaults to services/bridge/data/mic-tests. */
  micDir?: string;
  micStore?: MicStore;
  /** Leave out to run without Moot. */
  moot?: MootClient;
  mootMode?: "mock" | "live" | "off";
}

export interface BridgeHandle {
  url: string;
  inbox(): InboxSnapshot | undefined;
  runs(): RunsSnapshot | undefined;
  refresh(): Promise<void>;
  close(): Promise<void>;
}

export async function startBridge(options: BridgeOptions): Promise<BridgeHandle> {
  const secrets = options.secrets ?? [];
  const clips = options.micStore ?? createMicStore(options.micDir ?? defaultMicDir());
  const clients = new Set<WebSocket>();
  let inbox: InboxSnapshot | undefined;
  let runs: RunsSnapshot | undefined;
  let refreshing: Promise<void> | undefined;
  const moot = createMootService({
    client: options.moot,
    secrets,
    watch: Boolean(options.pollMs && options.pollMs > 0),
    onChange: (snapshot) => broadcast({ type: "moot", snapshot }),
  });
  const safe = (error: unknown) => redact(error instanceof Error ? error.message : "request failed", secrets);

  const refresh = (): Promise<void> => {
    if (refreshing) return refreshing;
    refreshing = load().finally(() => {
      refreshing = undefined;
    });
    return refreshing;
  };

  async function load(): Promise<void> {
    const now = Date.now();
    const [orreryInputs, orreryRuns, pulls] = await Promise.allSettled([
      options.orrery.listInputs(),
      options.orrery.listRuns(now),
      options.github.listOpenPullRequests(),
    ]);
    const asOf = new Date(now).toISOString();
    const inputResult = orreryInputs.status === "fulfilled" ? orreryInputs.value : undefined;
    const runResult = orreryRuns.status === "fulfilled" ? orreryRuns.value : undefined;
    inbox = toInbox(
      inputResult?.inputs ?? [],
      inputResult?.waiting ?? 0,
      pulls.status === "fulfilled" ? pulls.value : [],
      orreryInputs.status === "rejected" ? safe(orreryInputs.reason) : undefined,
      pulls.status === "rejected" ? safe(pulls.reason) : undefined,
      inputResult?.asOf ?? asOf,
    );
    runs = toRuns(runResult?.runs ?? [], orreryRuns.status === "rejected" ? safe(orreryRuns.reason) : undefined, runResult?.asOf ?? asOf);
    broadcast({ type: "inbox", snapshot: inbox });
    broadcast({ type: "runs", snapshot: runs });
  }

  function broadcast(message: unknown): void {
    const text = JSON.stringify(message);
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) client.send(text);
    }
  }

  const server = createServer((req, res) => {
    void handle(req, res).catch((error) => {
      send(req, res, 500, { ok: false, error: safe(error) });
    });
  });

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  server.on("upgrade", (req, socket, head) => {
    const path = (req.url ?? "").split("?")[0];
    if (path !== "/v1/stream") {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws) => sockets.emit("connection", ws, req));
  });
  sockets.on("connection", (socket: WebSocket) => {
    let authed = false;
    const timer = setTimeout(() => {
      if (!authed) socket.close(4001, "auth timeout");
    }, 5000);
    socket.on("message", (data) => {
      let message: { type?: string; token?: string };
      try {
        message = JSON.parse(data.toString()) as { type?: string; token?: string };
      } catch {
        socket.close(4002, "bad message");
        return;
      }
      if (!authed) {
        if (message.type === "auth" && options.auth.accept(message.token)) {
          authed = true;
          clearTimeout(timer);
          clients.add(socket);
          socket.send(JSON.stringify({ type: "hello", protocol: 1 }));
          if (inbox) socket.send(JSON.stringify({ type: "inbox", snapshot: inbox }));
          if (runs) socket.send(JSON.stringify({ type: "runs", snapshot: runs }));
          socket.send(JSON.stringify({ type: "moot", snapshot: moot.snapshot() }));
        } else {
          socket.close(4001, "unauthorized");
        }
        return;
      }
      if (message.type === "refresh") {
        void refresh();
        void moot.refresh();
      }
    });
    socket.on("close", () => {
      clearTimeout(timer);
      clients.delete(socket);
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === "OPTIONS") {
      cors(req, res);
      res.writeHead(204);
      res.end();
      return;
    }
    const url = new URL(req.url ?? "/", "http://bridge.local");
    const path = url.pathname;

    if (req.method === "GET" && (path === "/health" || path === "/v1/health")) {
      send(req, res, 200, {
        ok: true,
        orrery: options.orreryMode ?? "live",
        github: options.githubMode ?? "live",
        moot: options.mootMode ?? (options.moot ? "live" : "off"),
        protocol: 1,
      });
      return;
    }

    if (req.method === "POST" && path === "/v1/pair/start") {
      const body = await jsonBody(req);
      const nonce = stringField(body, "clientNonce");
      if (!nonce) return send(req, res, 400, { ok: false, error: "clientNonce is required" });
      const started = options.auth.startPair(nonce);
      if (!started) return send(req, res, 429, { ok: false, error: "pairing is limited" });
      return send(req, res, 200, started);
    }

    if (req.method === "GET" && path === "/v1/pair/poll") {
      const pairId = url.searchParams.get("pairId") ?? "";
      const nonce = url.searchParams.get("clientNonce") ?? "";
      const polled = options.auth.poll(pairId, nonce);
      if (polled.status === "unknown") return send(req, res, 404, { ok: false, error: "unknown pairing" });
      return send(req, res, 200, polled);
    }

    if (req.method === "POST" && path === "/v1/pair/confirm") {
      if (!isLoopbackAddress(req.socket.remoteAddress)) {
        return send(req, res, 403, { ok: false, error: "confirm pairing from the bridge machine" });
      }
      const body = await jsonBody(req);
      const code = stringField(body, "code");
      if (!code || !options.auth.confirm(code)) return send(req, res, 404, { ok: false, error: "unknown code" });
      return send(req, res, 200, { ok: true });
    }

    if (!options.auth.accept(bearer(req))) return send(req, res, 401, { ok: false, error: "unauthorized" });

    if (req.method === "GET" && path === "/v1/inbox") {
      if (!inbox) await refresh();
      return send(req, res, 200, inbox);
    }
    if (req.method === "GET" && path === "/v1/runs") {
      if (!runs) await refresh();
      return send(req, res, 200, runs);
    }
    if (req.method === "POST" && path === "/v1/answer") {
      const body = await jsonBody(req);
      if (body && typeof body === "object" && "always" in body) {
        return send(req, res, 400, { ok: false, error: "always is not offered" });
      }
      const request = parseAnswer(body);
      if (!request) return send(req, res, 400, { ok: false, error: "requestId, runId, and optionId are required" });
      if (isAlwaysOption({ id: request.optionId, label: request.optionId })) {
        return send(req, res, 400, { ok: false, error: "always is not offered" });
      }
      const listed = await options.orrery.listInputs();
      const input = listed.inputs.find((item) => item.id === request.requestId && item.runId === request.runId);
      if (!input) return send(req, res, 404, { ok: false, error: "that ask is not open" });
      const decision = answerableInput(input);
      if (!decision.ok) return send(req, res, 409, { ok: false, error: decision.reason });
      if (!input.options.some((option) => option.id === request.optionId && !isAlwaysOption(option))) {
        return send(req, res, 400, { ok: false, error: "that option is not offered" });
      }
      const command: AnswerCommand = {
        requestId: request.requestId,
        runId: request.runId,
        optionId: request.optionId,
        resume: false,
        ...(input.liveTarget ? { live: input.liveTarget } : {}),
      };
      let answered: { answer: string };
      try {
        answered = await options.orrery.answer(command);
      } catch (error) {
        return send(req, res, 502, { ok: false, error: safe(error) });
      }
      const resumePromise = options.orrery.resume(request.runId).then(
        () => ({ ok: true as const }),
        (error: unknown) => ({ ok: false as const, error: safe(error) }),
      );
      const quick = await Promise.race([
        resumePromise,
        new Promise<{ ok: true; pending: true }>((resolve) => setTimeout(() => resolve({ ok: true, pending: true }), 400)),
      ]);
      await refresh();
      const response: AnswerResponse = { ok: true, answer: answered.answer };
      if (!quick.ok) {
        response.resume = "started";
        response.resumeError = quick.error;
      } else {
        response.resume = "pending" in quick ? "started" : "finished";
      }
      return send(req, res, 200, response);
    }

    if (req.method === "GET" && path === "/v1/moot") {
      await moot.refresh();
      return send(req, res, 200, moot.snapshot());
    }
    if (req.method === "GET" && path.startsWith("/v1/moot/threads/")) {
      const id = decodeURIComponent(path.slice("/v1/moot/threads/".length));
      try {
        const page = await moot.thread(id);
        if (!page) return send(req, res, 404, { ok: false, error: "unknown thread" });
        return send(req, res, 200, page);
      } catch (error) {
        return send(req, res, 502, { ok: false, error: safe(error) });
      }
    }
    if (req.method === "POST" && path === "/v1/moot/reply") {
      const body = await jsonBody(req);
      const messageId = stringField(body, "messageId");
      const text = stringField(body, "text");
      const replyKey = stringField(body, "replyKey");
      if (!messageId || text === undefined || !replyKey || !/^[A-Za-z0-9-]{8,64}$/.test(replyKey)) {
        return send(req, res, 400, { ok: false, error: "messageId, text, and replyKey are required" });
      }
      const outcome = await moot.reply(messageId, text, replyKey);
      if (!outcome.ok) return send(req, res, outcome.status, { ok: false, error: outcome.error });
      return send(req, res, 200, { ok: true });
    }
    if (req.method === "POST" && path === "/v1/moot/read") {
      const body = await jsonBody(req);
      const ids = (body as { messageIds?: unknown } | null)?.messageIds;
      if (!Array.isArray(ids) || ids.length > 100 || !ids.every((id) => typeof id === "string")) {
        return send(req, res, 400, { ok: false, error: "messageIds is required" });
      }
      const outcome = await moot.markRead(ids);
      if (!outcome.ok) return send(req, res, outcome.status, { ok: false, error: outcome.error });
      return send(req, res, 200, { ok: true });
    }

    if (req.method === "GET" && path === "/mic-test/clips") {
      return send(req, res, 200, { clips: await clips.list() });
    }

    if (req.method === "POST" && path === "/mic-test/clips") {
      const source = url.searchParams.get("source");
      if (source !== "glasses" && source !== "phone") {
        return send(req, res, 400, { ok: false, error: "source must be glasses or phone" });
      }
      const wav = await readRaw(req, 1_000_000);
      if (wav === "too-large") return send(req, res, 413, { ok: false, error: "clip too large" });
      if (wav.byteLength < 44) return send(req, res, 400, { ok: false, error: "clip is empty" });
      const saved = await clips.save(source, wav, new Date());
      return send(req, res, 200, { ok: true, ...saved });
    }

    if (req.method === "GET" && path.startsWith("/mic-test/clips/")) {
      const id = decodeURIComponent(path.slice("/mic-test/clips/".length));
      const wav = await clips.read(id);
      if (!wav) return send(req, res, 404, { ok: false, error: "unknown clip" });
      return sendWav(req, res, wav, id);
    }

    send(req, res, 404, { ok: false, error: "not found" });
  }

  const stopWatch = options.orrery.watch(() => {
    void refresh();
  });
  const poll =
    options.pollMs && options.pollMs > 0
      ? setInterval(() => {
          void refresh();
        }, options.pollMs)
      : undefined;
  poll?.unref?.();

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => resolve());
  });
  await refresh();
  void moot.refresh();
  const address = server.address() as AddressInfo;
  const url = `http://${options.host}:${address.port}`;

  return {
    url,
    inbox: () => inbox,
    runs: () => runs,
    refresh,
    async close() {
      if (poll) clearInterval(poll);
      stopWatch();
      moot.close();
      for (const client of clients) client.close();
      sockets.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function cors(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.length > 0) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "Origin");
  } else {
    res.setHeader("access-control-allow-origin", "*");
  }
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  res.setHeader("access-control-allow-headers", "Content-Type, Authorization");
  res.setHeader("access-control-max-age", "86400");
}

function sendWav(req: IncomingMessage, res: ServerResponse, wav: Buffer, id: string): void {
  cors(req, res);
  res.writeHead(200, {
    "content-type": "audio/wav",
    "content-length": wav.byteLength,
    "content-disposition": `inline; filename="${id}"`,
    "cache-control": "no-store",
  });
  res.end(wav);
}

function send(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): void {
  cors(req, res);
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
}

function bearer(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (!header) return undefined;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match?.[1];
}

async function jsonBody(req: IncomingMessage): Promise<unknown> {
  const text = await readBody(req);
  if (!text) return {};
  return JSON.parse(text) as unknown;
}

function readBody(req: IncomingMessage): Promise<string> {
  return readRaw(req, 32_768).then((body) => {
    if (body === "too-large") throw new Error("body too large");
    return body.toString("utf8");
  });
}

function readRaw(req: IncomingMessage, limit: number): Promise<Buffer | "too-large"> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let oversized = false;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        oversized = true;
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(oversized ? "too-large" : Buffer.concat(chunks)));
    req.on("error", (error) => {
      if (oversized) resolve("too-large");
      else reject(error);
    });
  });
}

function stringField(body: unknown, key: string): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

function parseAnswer(body: unknown): AnswerRequest | undefined {
  const requestId = stringField(body, "requestId");
  const runId = stringField(body, "runId");
  const optionId = stringField(body, "optionId");
  if (!requestId || !runId || !optionId) return undefined;
  return { requestId, runId, optionId };
}
