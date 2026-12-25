import type {
  AnswerRequest,
  AnswerResponse,
  BridgeServerMessage,
  InboxSnapshot,
  MootReadRequest,
  MootReplyRequest,
  MootReplyResponse,
  MootSnapshot,
  MootThreadPage,
  RunsSnapshot,
} from "@orrery-vision/shared";

export interface BridgeSession {
  inbox(): Promise<InboxSnapshot>;
  runs(): Promise<RunsSnapshot>;
  answer(request: AnswerRequest): Promise<AnswerResponse>;
  moot(): Promise<MootSnapshot>;
  mootThread(threadId: string): Promise<MootThreadPage>;
  mootReply(request: MootReplyRequest): Promise<MootReplyResponse>;
  mootRead(request: MootReadRequest): Promise<MootReplyResponse>;
  /** Reconnect when the phone WebView returns to the foreground. */
  wake(): void;
  close(): void;
}

export function openSession(
  bridgeUrl: string,
  token: string,
  onMessage: (message: BridgeServerMessage) => void,
  onDown: (message: string) => void,
): BridgeSession {
  const base = bridgeUrl.replace(/\/$/, "");
  let socket: WebSocket | undefined;
  let stopped = false;
  let delay = 1000;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let replacing = false;

  const connect = () => {
    if (stopped) return;
    const mine = ++generation;
    const url = base.replace(/^http/i, "ws") + "/v1/stream";
    const ws = new WebSocket(url);
    socket = ws;
    ws.addEventListener("open", () => {
      delay = 1000;
      ws.send(JSON.stringify({ type: "auth", token }));
    });
    ws.addEventListener("message", (event) => {
      try {
        onMessage(JSON.parse(String(event.data)) as BridgeServerMessage);
      } catch {
        /* ignore a frame that is not ours */
      }
    });
    ws.addEventListener("close", () => {
      if (stopped || mine !== generation) return;
      if (replacing) {
        replacing = false;
        connect();
        return;
      }
      onDown("Bridge connection dropped. Reconnecting.");
      retry = setTimeout(connect, delay);
      delay = Math.min(delay * 2, 15_000);
    });
    ws.addEventListener("error", () => {
      ws.close();
    });
  };

  connect();

  return {
    inbox: () => getJson<InboxSnapshot>(base, token, "/v1/inbox"),
    runs: () => getJson<RunsSnapshot>(base, token, "/v1/runs"),
    answer: (request) => sendJson<AnswerResponse>(base, token, "/v1/answer", request),
    moot: () => getJson<MootSnapshot>(base, token, "/v1/moot"),
    mootThread: (threadId) => getJson<MootThreadPage>(base, token, `/v1/moot/threads/${encodeURIComponent(threadId)}`),
    mootReply: (request) => sendJson<MootReplyResponse>(base, token, "/v1/moot/reply", request),
    mootRead: (request) => sendJson<MootReplyResponse>(base, token, "/v1/moot/read", request),
    wake() {
      if (retry) clearTimeout(retry);
      const current = socket;
      if (current && current.readyState !== WebSocket.CLOSED) {
        replacing = true;
        current.close();
        return;
      }
      connect();
    },
    close() {
      stopped = true;
      if (retry) clearTimeout(retry);
      socket?.close();
    },
  };
}

async function getJson<T>(base: string, token: string, path: string): Promise<T> {
  const response = await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${token}` } });
  if (response.status === 401) throw new Unauthorized();
  if (!response.ok) throw new Error(`Bridge returned ${response.status}`);
  return (await response.json()) as T;
}

async function sendJson<T>(base: string, token: string, path: string, body: unknown): Promise<T> {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 401) throw new Unauthorized();
  const payload = (await response.json()) as T;
  return payload;
}

export class Unauthorized extends Error {
  constructor() {
    super("The bridge rejected this key.");
  }
}

export function devBridgeKey(): string {
  return import.meta.env.DEV ? "dev-bridge-key" : "";
}

export function bridgeUrlFromEnv(): string {
  const configured = import.meta.env.VITE_BRIDGE_URL?.trim();
  if (configured) return configured;
  return import.meta.env.DEV ? "http://127.0.0.1:8787" : "";
}
