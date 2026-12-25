import { AudioInputSource, waitForEvenAppBridge } from "@evenrealities/even_hub_sdk";
import {
  initialModel,
  motionFromSearch,
  pageFor,
  pageTransition,
  reduce,
  sweepFrames,
  textLineBudget,
  type Effect,
  type ModelEvent,
  type PageModel,
  type Screen,
} from "@orrery-vision/shared";
import { CANVAS_HEIGHT, layoutFor, PANEL_BORDER, PANEL_PAD, panelInnerWidth, rightPanelLayout, type LayoutBox } from "./layout.js";
import { attachInputs } from "./inputs.js";
import { createPainter } from "./render.js";
import { playTransition } from "./transition.js";
import { mountClipPanel } from "./clips.js";
import { createMicController } from "./mic.js";
import { bridgeUrlFromEnv, devBridgeKey, openSession, Unauthorized, type BridgeSession } from "./session.js";
import { createStorage } from "./storage.js";

const URL_KEY = "ov.bridgeUrl";
const TOKEN_KEY = "ov.bridgeKey";

const MOTION_KEY = "ov.motion";

const hub = await waitForEvenAppBridge();
const storage = createStorage(hub);
const painter = createPainter(hub);
const motion = motionFromSearch(location.search, storedMotion());
let model = initialModel(Date.now());
let session: BridgeSession | undefined;
let bridgeBase = "";
let bridgeToken = "";
let presenting = false;
let skipMotion = false;
let presentAgain = false;
/** Inputs that arrived while drawing, in order. */
let waiting: ModelEvent[] = [];
/** The drawing that answers the last input has not finished yet. */
let awaitingShown = true;
let shownScreen: Screen = model.screen;
let shownPage: PageModel = pageFor(model);
/** List left in place under a right-hand detail panel. */
let covered: PageModel | null = null;

const clipList = document.querySelector("#mic-clips");
const clipNote = document.querySelector("#mic-note");
const clips =
  clipList instanceof HTMLElement && clipNote instanceof HTMLElement
    ? mountClipPanel(clipList, clipNote, () => (bridgeBase && bridgeToken ? { url: bridgeBase, token: bridgeToken } : null))
    : undefined;

const micQuery = new URLSearchParams(location.search).get("mic");
const mic = createMicController({
  now: () => Date.now(),
  read: () => model.mic,
  publish: (state) => dispatch({ type: "micUpdate", mic: state }),
  simulatorFallback: import.meta.env.DEV && (location.hostname === "localhost" || location.hostname === "127.0.0.1") && micQuery !== "live",
  forceMock: micQuery === "mock",
  audioControl: (open, source) =>
    hub.audioControl(open, open ? (source === "phone" ? AudioInputSource.Phone : AudioInputSource.Glasses) : undefined),
  upload: async (wav, source) => {
    if (!bridgeBase || !bridgeToken) throw new Error("Not connected to the bridge.");
    const body = new ArrayBuffer(wav.byteLength);
    new Uint8Array(body).set(wav);
    const response = await fetch(`${bridgeBase}/mic-test/clips?source=${source}`, {
      method: "POST",
      headers: { authorization: `Bearer ${bridgeToken}`, "content-type": "audio/wav" },
      body,
    });
    const payload = (await response.json()) as { id?: string; error?: string };
    if (!response.ok || !payload.id) throw new Error(payload.error ?? `Save failed (${response.status})`);
    void clips?.reload();
    return { id: payload.id };
  },
});

hub.onEvenHubEvent((event) => {
  if (event.audioEvent) {
    mic.ingest({ pcm: event.audioEvent.audioPcm, source: event.audioEvent.source, role: event.audioEvent.speakerRole });
  }
});

attachInputs({ hub, page: window }, (input) => dispatch({ type: "input", input }));

setInterval(() => dispatch({ type: "clock", now: Date.now() }), 1000);
setInterval(() => void clips?.reload(), 5000);
void boot();

async function boot(): Promise<void> {
  await present();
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
  // The send timer waits its turn too, so a "back" made before it still cancels the answer.
  if (presenting && (event.type === "input" || event.type === "sendTimer")) {
    skipMotion = true;
    waiting.push(event);
    return;
  }
  if (presenting) {
    apply(event);
    presentAgain = true;
    return;
  }
  commit([event]);
}

function commit(events: ModelEvent[]): void {
  const effects = events.flatMap(reduceInto);
  void present();
  for (const effect of effects) void runEffect(effect);
}

function apply(event: ModelEvent): void {
  for (const effect of reduceInto(event)) void runEffect(effect);
}

function reduceInto(event: ModelEvent): Effect[] {
  const next = reduce(model, event);
  model = next.model;
  if (event.type === "input") awaitingShown = true;
  return next.effects;
}

async function present(): Promise<void> {
  if (presenting) {
    presentAgain = true;
    return;
  }
  presenting = true;
  const fromScreen = shownScreen;
  const fromPage = shownPage;
  try {
    const toScreen = model.screen;
    const toPage = pageFor(model);
    const change = pageTransition(fromScreen.name, toScreen.name);
    if (change?.phase === "open" && change.slide === "right" && fromPage.listItems) covered = fromPage;
    if (change && motion.enabled) {
      skipMotion = false;
      await playTransition({
        phase: change.phase,
        slide: change.slide,
        from: fromPage,
        to: toPage,
        covered,
        settings: motion,
        skipped: () => skipMotion,
        paint: (boxes, key) => paint(boxes, key, frameText(boxes)),
      });
    }
    const drawing = model.screen;
    if (detailIsRight(model.screen.name) && covered?.listItems) {
      const view = rightView(pageFor(model), covered);
      await paint(view.boxes, view.key, pageFor(model).text);
    } else {
      covered = null;
      const page = pageFor(model);
      await paint(layoutFor(page), page.rebuildKey, page.text);
    }
    if (awaitingShown || model.shownAt === undefined) {
      model = reduce(model, { type: "shown", screen: drawing, at: Date.now() }).model;
      awaitingShown = model.shownAt === undefined;
    }
    shownScreen = model.screen;
    shownPage = pageFor(model);
  } finally {
    presenting = false;
    const events = waiting;
    waiting = [];
    skipMotion = false;
    if (events.length > 0) {
      presentAgain = false;
      commit(events);
    } else if (presentAgain) {
      presentAgain = false;
      void present();
    }
  }
}

function rightView(page: PageModel, list: PageModel): { boxes: LayoutBox[]; key: string } {
  const budget = textLineBudget(CANVAS_HEIGHT, PANEL_PAD, PANEL_BORDER);
  const text = sweepFrames(page.text, panelInnerWidth(), 1, budget)[0] ?? page.text;
  return {
    boxes: rightPanelLayout(list, text),
    key: `right:${page.rebuildKey}:${list.rebuildKey}`,
  };
}

function detailIsRight(name: string): boolean {
  return name === "pr" || name === "run" || name === "message";
}

function frameText(boxes: LayoutBox[]): string {
  return boxes.find((box) => box.capture && box.kind === "text")?.content ?? "";
}

async function paint(boxes: LayoutBox[], key: string, statusText: string): Promise<void> {
  await painter.paint(boxes, key);
  const status = document.querySelector("#status");
  if (status) status.textContent = statusText;
}

function storedMotion(): string | null {
  try {
    return localStorage.getItem(MOTION_KEY);
  } catch {
    return null;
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
  if (effect.type === "holdAnswer") {
    setTimeout(() => dispatch({ type: "sendTimer", at: Date.now() }), effect.ms);
    return;
  }
  if (effect.type === "startPair") {
    await startPair();
    return;
  }
  if (effect.type === "micToggle") {
    void mic.toggle();
    return;
  }
  if (effect.type === "micSwitch") {
    mic.switchSource();
    return;
  }
  if (effect.type === "micStop") {
    void mic.stop();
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
    bridgeBase = url.replace(/\/$/, "");
    bridgeToken = key;
    const inbox = await session.inbox();
    dispatch({ type: "paired" });
    if (new URLSearchParams(location.search).get("page") === "mictest") dispatch({ type: "openMicTest" });
    dispatch({ type: "inbox", snapshot: inbox });
    void clips?.reload();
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
