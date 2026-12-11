import { isAlwaysOption } from "@orrery-vision/shared";
import { z } from "zod";
import WebSocket from "ws";

/** What the bridge keeps from an Orrery open input. Extra daemon fields are ignored. */
export interface NormalizedInput {
  id: string;
  runId: string;
  runName: string;
  inputKind: "decision" | "permission" | "question";
  question: string;
  options: { id: string; label: string; consequence?: string; destructive?: boolean }[];
  waitingMs: number;
  agentLabel?: string;
  liveState?: string;
  liveTarget?: LiveTarget;
}

export interface LiveTarget {
  instanceId: string;
  sessionId: string;
  turnId: string;
  invocationId: string;
  runId: string;
  stepRunId: string;
  requestId: string;
}

export interface NormalizedRun {
  id: string;
  name: string;
  phase: string;
  elapsedMs: number;
  startedAt?: string;
  createdAt?: string;
  waitingOn?: string;
  agentId?: string;
}

export interface AnswerCommand {
  requestId: string;
  runId: string;
  optionId: string;
  resume: false;
  live?: LiveTarget;
}

export interface OrreryClient {
  listInputs(): Promise<{ inputs: NormalizedInput[]; waiting: number; asOf: string }>;
  listRuns(now: number): Promise<{ runs: NormalizedRun[]; asOf: string }>;
  answer(command: AnswerCommand): Promise<{ answer: string }>;
  resume(runId: string): Promise<void>;
  watch(onEvent: () => void): () => void;
}

const OptionSchema = z.union([
  z.string().transform((id) => ({ id, label: id })),
  z.object({
    id: z.string(),
    label: z.string(),
    consequence: z.string().optional(),
    destructive: z.boolean().optional(),
  }),
]);

const LiveTargetSchema = z.object({
  instanceId: z.string(),
  sessionId: z.string(),
  turnId: z.string(),
  invocationId: z.string(),
  runId: z.string(),
  stepRunId: z.string(),
  requestId: z.string(),
});

const InputSchema = z.object({
  id: z.string(),
  kind: z.enum(["decision", "permission", "question"]),
  question: z.string(),
  options: z.array(OptionSchema).default([]),
  runId: z.string(),
  runName: z.string().default(""),
  waitingMs: z.number().default(0),
  agent: z.object({ id: z.string(), hostId: z.string().optional() }).optional(),
  live: z
    .object({
      state: z.string(),
      target: LiveTargetSchema,
    })
    .optional(),
});

const InputsResultSchema = z.object({
  inputs: z.array(InputSchema),
  waiting: z.number().optional(),
  asOf: z.string().optional(),
});

const RunSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.string(),
  durationMs: z.number().optional(),
  startedAt: z.string().optional(),
  createdAt: z.string().optional(),
  waitingOn: z.string().optional(),
  agentId: z.string().optional(),
});

const RunsResultSchema = z.object({
  runs: z.array(RunSchema),
  asOf: z.string().optional(),
});

const ACTIVE = new Set(["running", "waiting", "blocked", "held", "stale"]);

export function normalizeInputs(result: unknown, asOfFallback: string): { inputs: NormalizedInput[]; waiting: number; asOf: string } {
  const parsed = InputsResultSchema.parse(result);
  const inputs = parsed.inputs.map((input) => ({
    id: input.id,
    runId: input.runId,
    runName: input.runName,
    inputKind: input.kind,
    question: input.question,
    options: input.options,
    waitingMs: input.waitingMs,
    agentLabel: input.agent ? `${input.agent.id}${input.agent.hostId ? ` on ${input.agent.hostId}` : ""}` : undefined,
    liveState: input.live?.state,
    liveTarget: input.live?.target,
  }));
  return {
    inputs,
    waiting: parsed.waiting ?? inputs.length,
    asOf: parsed.asOf ?? asOfFallback,
  };
}

export function normalizeRuns(result: unknown, now: number, asOfFallback: string): { runs: NormalizedRun[]; asOf: string } {
  const parsed = RunsResultSchema.parse(result);
  const asOf = parsed.asOf ?? asOfFallback;
  const runs = parsed.runs
    .filter((run) => ACTIVE.has(run.status))
    .map((run) => ({
      id: run.id,
      name: run.name,
      phase: run.status,
      elapsedMs: typeof run.durationMs === "number" ? run.durationMs : elapsedFrom(run.startedAt ?? run.createdAt, now),
      startedAt: run.startedAt,
      createdAt: run.createdAt,
      waitingOn: run.waitingOn,
      agentId: run.agentId,
    }));
  return { runs, asOf };
}

export function answerableInput(input: NormalizedInput): { ok: true } | { ok: false; reason: string } {
  if (input.liveState && input.liveState !== "pending") {
    return { ok: false, reason: `This ask is ${input.liveState}.` };
  }
  const choices = input.options.filter((option) => !isAlwaysOption(option));
  if (choices.length === 0) {
    if (input.options.length === 0) return { ok: false, reason: "This needs typed text. Answer it on the computer." };
    return { ok: false, reason: "The only choices are standing grants. Always is not offered here." };
  }
  return { ok: true };
}

export function createLiveOrreryClient(url: string, token: string, secrets: string[]): OrreryClient {
  const rpcUrl = `${url}/rpc`;
  let nextId = 1;

  async function rpc(method: string, params: unknown): Promise<unknown> {
    const id = nextId;
    nextId += 1;
    let response: Response;
    try {
      response = await fetch(rpcUrl, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ kind: "request", id, method, params }),
      });
    } catch (error) {
      throw new Error(redact(`Orrery unreachable: ${errorMessage(error)}`, secrets));
    }
    const text = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error(redact(`Orrery returned ${response.status}`, secrets));
    }
    if (!response.ok) throw new Error(redact(errorText(body) ?? `Orrery returned ${response.status}`, secrets));
    const message = body as { ok?: boolean; result?: unknown; error?: { message?: string } };
    if (!message.ok) throw new Error(redact(message.error?.message ?? "Orrery refused the call", secrets));
    return message.result;
  }

  return {
    async listInputs() {
      const result = await rpc("inputs.list", {});
      return normalizeInputs(result, new Date().toISOString());
    },
    async listRuns(now) {
      const result = await rpc("runs.list", {
        status: ["running", "waiting", "blocked", "held", "stale"],
        limit: 20,
        dryRuns: "exclude",
      });
      return normalizeRuns(result, now, new Date().toISOString());
    },
    async answer(command) {
      if ("always" in command) throw new Error("standing grants are not sent");
      const params: Record<string, unknown> = {
        requestId: command.requestId,
        runId: command.runId,
        optionId: command.optionId,
        resume: false,
      };
      if (command.live) params.live = command.live;
      const result = await rpc("inputs.answer", params);
      const parsed = z.object({ answer: z.string() }).parse(result);
      return parsed;
    },
    async resume(runId) {
      await rpc("runs.resume", { runId });
    },
    watch(onEvent) {
      return watchOrrery(url, token, onEvent);
    },
  };
}

function watchOrrery(url: string, token: string, onEvent: () => void): () => void {
  let stopped = false;
  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delay = 1000;

  const connect = () => {
    if (stopped) return;
    const ws = new WebSocket(socketUrl(url), ["orrery.v1", `orrery.bearer.${token}`]);
    socket = ws;
    ws.on("open", () => {
      delay = 1000;
      ws.send(
        JSON.stringify({
          kind: "request",
          id: "hello",
          method: "hello",
          params: { client: "orrery-vision-bridge/0.1.0", protocol: { major: 2, minor: 0 } },
        }),
      );
      ws.send(
        JSON.stringify({
          kind: "request",
          id: "sub",
          method: "subscribe",
          params: {
            methods: ["input.opened", "input.answered", "input.invalidated", "run.changed", "step.changed"],
          },
        }),
      );
    });
    ws.on("message", (data) => {
      let message: { kind?: string; method?: string };
      try {
        message = JSON.parse(data.toString()) as { kind?: string; method?: string };
      } catch {
        return;
      }
      if (message.kind === "notification") onEvent();
    });
    ws.on("close", () => {
      if (stopped) return;
      timer = setTimeout(connect, delay);
      delay = Math.min(delay * 2, 15_000);
    });
    ws.on("error", () => {
      ws.close();
    });
  };

  connect();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    socket?.close();
  };
}

export function socketUrl(httpUrl: string): string {
  const url = new URL(httpUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/socket";
  url.search = "";
  url.hash = "";
  return url.toString();
}

function elapsedFrom(iso: string | undefined, now: number): number {
  if (!iso) return 0;
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return 0;
  return Math.max(0, now - then);
}

export function redact(text: string, secrets: string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("[redacted]");
  }
  return out.slice(0, 300);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "request failed";
}

function errorText(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const error = (body as { error?: { message?: string } }).error;
  return error?.message;
}
