import { waitForEvenAppBridge } from "@evenrealities/even_hub_sdk";
import {
  gestureEvent,
  initialModel,
  pageFor,
  reduce,
  type Effect,
  type ModelEvent,
} from "@orrery-vision/shared";
import { layoutFor } from "./layout.js";
import { createPainter } from "./render.js";
import { bridgeUrlFromEnv, devBridgeKey, openSession, Unauthorized, type BridgeSession } from "./session.js";
import { createStorage } from "./storage.js";

const URL_KEY = "ov.bridgeUrl";
const TOKEN_KEY = "ov.bridgeKey";

const hub = await waitForEvenAppBridge();
const storage = createStorage(hub);
const painter = createPainter(hub);
let model = initialModel(Date.now());
let session: BridgeSession | undefined;
let painting = false;
let paintAgain = false;

hub.onEvenHubEvent((event) => {
  const gesture = gestureEvent(event);
  if (gesture) dispatch(gesture);
});

setInterval(() => dispatch({ type: "clock", now: Date.now() }), 1000);
void boot();

async function boot(): Promise<void> {
  await draw();
  const params = new URLSearchParams(location.search);
  const queryUrl = params.get("bridge")?.trim() ?? "";
  const queryKey = params.get("key")?.trim() ?? "";
  if (queryUrl) await storage.set(URL_KEY, queryUrl);
  if (queryKey) await storage.set(TOKEN_KEY, queryKey);
  const url = queryUrl || (await storage.get(URL_KEY)) || bridgeUrlFromEnv();
  const storedKey = queryKey || (await storage.get(TOKEN_KEY));
  const key = storedKey || devBridgeKey();
  if (!url) {
    dispatch({
      type: "connectionError",
      message: "No bridge address. Open with ?bridge=http://your-tailnet-host:8787",
    });
    return;
  }
  if (!key) {
    dispatch({ type: "unpaired" });
    return;
  }
  await connect(url, key);
}

function dispatch(event: ModelEvent): void {
  const next = reduce(model, event);
  model = next.model;
  void draw();
  for (const effect of next.effects) void runEffect(effect);
}

async function draw(): Promise<void> {
  if (painting) {
    paintAgain = true;
    return;
  }
  painting = true;
  try {
    const page = pageFor(model);
    await painter.paint(layoutFor(page), page.rebuildKey);
    const status = document.querySelector("#status");
    if (status) status.textContent = page.text;
  } finally {
    painting = false;
    if (paintAgain) {
      paintAgain = false;
      void draw();
    }
  }
}

async function runEffect(effect: Effect): Promise<void> {
  if (effect.type === "exit") {
    await hub.shutDownPageContainer(1);
    return;
  }
  if (effect.type === "refresh" || effect.type === "retry") {
    await refresh();
    return;
  }
  if (effect.type === "startPair") {
    await startPair();
    return;
  }
  if (effect.type === "answer") {
    if (!session) {
      dispatch({ type: "answerResult", ok: false, detail: "Not connected" });
      return;
    }
    try {
      const result = await session.answer({
        requestId: effect.requestId,
        runId: effect.runId,
        optionId: effect.optionId,
      });
      if (!result.ok) {
        dispatch({ type: "answerResult", ok: false, detail: result.error ?? "Answer failed" });
        return;
      }
      dispatch({
        type: "answerResult",
        ok: true,
        detail: result.resumeError ? `Resume failed. ${result.resumeError}` : undefined,
      });
    } catch (error) {
      if (error instanceof Unauthorized) {
        await storage.delete(TOKEN_KEY);
        session.close();
        session = undefined;
        dispatch({ type: "unpaired" });
        return;
      }
      dispatch({ type: "answerResult", ok: false, detail: error instanceof Error ? error.message : "Answer failed" });
    }
  }
}

async function connect(url: string, key: string): Promise<void> {
  session?.close();
  session = openSession(
    url,
    key,
    (message) => {
      if (message.type === "inbox") dispatch({ type: "inbox", snapshot: message.snapshot });
      if (message.type === "runs") dispatch({ type: "runs", snapshot: message.snapshot });
    },
    (message) => {
      if (model.paired) dispatch({ type: "connectionError", message });
    },
  );
  try {
    const inbox = await session.inbox();
    dispatch({ type: "paired" });
    dispatch({ type: "inbox", snapshot: inbox });
    const runs = await session.runs();
    dispatch({ type: "runs", snapshot: runs });
    await storage.set(URL_KEY, url);
    await storage.set(TOKEN_KEY, key);
  } catch (error) {
    session.close();
    session = undefined;
    if (error instanceof Unauthorized) {
      await storage.delete(TOKEN_KEY);
      dispatch({ type: "unpaired" });
      return;
    }
    dispatch({
      type: "connectionError",
      message: error instanceof Error ? error.message : "Could not reach the bridge",
    });
  }
}

async function refresh(): Promise<void> {
  if (!session) {
    await boot();
    return;
  }
  session.wake();
  try {
    dispatch({ type: "inbox", snapshot: await session.inbox() });
    dispatch({ type: "runs", snapshot: await session.runs() });
  } catch (error) {
    if (error instanceof Unauthorized) {
      await storage.delete(TOKEN_KEY);
      session.close();
      session = undefined;
      dispatch({ type: "unpaired" });
      return;
    }
    dispatch({ type: "connectionError", message: error instanceof Error ? error.message : "Refresh failed" });
  }
}

async function startPair(): Promise<void> {
  const url = (await storage.get(URL_KEY)) || bridgeUrlFromEnv();
  if (!url) {
    dispatch({ type: "connectionError", message: "No bridge address. Open with ?bridge=http://your-tailnet-host:8787" });
    return;
  }
  const nonce = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  try {
    const response = await fetch(`${url.replace(/\/$/, "")}/v1/pair/start`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientNonce: nonce }),
    });
    if (!response.ok) throw new Error(`Pairing failed (${response.status})`);
    const started = (await response.json()) as { pairId: string; code: string };
    dispatch({ type: "pairCode", code: started.code });
    void pollPair(url, started.pairId, nonce);
  } catch (error) {
    dispatch({
      type: "connectionError",
      message: error instanceof Error ? error.message : "Could not start pairing",
    });
  }
}

async function pollPair(url: string, pairId: string, nonce: string): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (model.paired || model.screen.name !== "pair") return;
    await sleep(2000);
    try {
      const response = await fetch(
        `${url.replace(/\/$/, "")}/v1/pair/poll?pairId=${encodeURIComponent(pairId)}&clientNonce=${encodeURIComponent(nonce)}`,
      );
      if (response.status === 404) return;
      const body = (await response.json()) as { status?: string; sessionToken?: string };
      if (body.status === "approved" && body.sessionToken) {
        await connect(url, body.sessionToken);
        return;
      }
      if (body.status === "expired") {
        dispatch({ type: "connectionError", message: "Pairing code expired. Tap to retry." });
        return;
      }
    } catch {
      /* keep polling until the bridge is back */
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
