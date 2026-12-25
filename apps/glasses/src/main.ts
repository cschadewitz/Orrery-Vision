import { AudioInputSource, waitForEvenAppBridge } from "@evenrealities/even_hub_sdk";
import {
  initialModel,
  MENU,
  MOOT_DIRECTIONS,
  motionFromSearch,
  newShell,
  pageFor,
  pageTransition,
  readStyles,
  reduce,
  shellInput,
  shellPage,
  shellResult,
  shellShown,
  shellShows,
  shellUpdate,
  sweepFrames,
  textLineBudget,
  type AnswerRequest,
  type Effect,
  type Facts,
  type Input,
  type ModelEvent,
  type PageModel,
  type Result,
  type Screen,
  type ShellEffect,
  type ShellStep,
  type Styles,
} from "@orrery-vision/shared";
import { CANVAS_HEIGHT, layoutFor, pageLayout, PANEL_BORDER, PANEL_PAD, panelInnerWidth, rightPanelLayout, type LayoutBox } from "./layout.js";
import { attachInputs } from "./inputs.js";
import { toPng } from "./picture.js";
import { createPainter } from "./render.js";
import { loadStyles, mountStylePicker, saveStyles } from "./styles.js";
import { playTransition } from "./transition.js";
import { mountClipPanel } from "./clips.js";
import { createMicController } from "./mic.js";
import { createMootStore, type MootStore } from "./moot.js";
import { bridgeUrlFromEnv, devBridgeKey, openSession, Unauthorized, type BridgeSession } from "./session.js";
import { createStorage } from "./storage.js";

const URL_KEY = "ov.bridgeUrl";
const TOKEN_KEY = "ov.bridgeKey";

const MOTION_KEY = "ov.motion";

type AppEvent =
  | ModelEvent
  /** A timer that one of the switchable screens asked for. */
  | { type: "shellTimer"; frame: number; input: Input }
  | { type: "shellResult"; frame: number; result: Result }
  | { type: "styles"; styles: Styles }
  /** New Moot messages, or a thread that finished loading. The store has them. */
  | { type: "moot" };
type AppEffect = Effect | ({ type: "shell" } & ShellEffect);

const hub = await waitForEvenAppBridge();
const storage = createStorage(hub);
const painter = createPainter(hub, {
  menu: MENU.filter((item) => item.shortcut !== "moot" || MOOT_DIRECTIONS.length > 0),
  encode: toPng,
});
const motion = motionFromSearch(location.search, storedMotion());
let model = initialModel(Date.now());
/** The switchable screens. The model above keeps the data, pairing, the mic test and the Classic screens. */
let shell = newShell();
let styles: Styles = readStyles(null, null);
let online = false;
let lastSeen = Date.now();
let session: BridgeSession | undefined;
let moot: MootStore | undefined;
let bridgeBase = "";
let bridgeToken = "";
let presenting = false;
let skipMotion = false;
let presentAgain = false;
/** Inputs that arrived while drawing, in order. */
let waiting: AppEvent[] = [];
/** The drawing that answers the last input has not finished yet. */
let awaitingShown = true;
let shownScreen: Screen = model.screen;
let shownPage: PageModel = pageFor(model);
/** List left in place under a right-hand detail panel. */
let covered: PageModel | null = null;

const screensRoot = document.querySelector("#screens");
const showStyles =
  screensRoot instanceof HTMLElement
    ? mountStylePicker(screensRoot, (picked) => void useStyles({ ...styles, ...picked }))
    : undefined;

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
  dispatch({ type: "styles", styles: await loadStyles(storage, location.search) });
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

function dispatch(event: AppEvent): void {
  // Timers wait their turn too, so a "back" made before one still cancels the answer.
  if (presenting && (event.type === "input" || event.type === "sendTimer" || event.type === "shellTimer")) {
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

function commit(events: AppEvent[]): void {
  const effects = events.flatMap(reduceInto);
  void present();
  for (const effect of effects) void runEffect(effect);
}

function apply(event: AppEvent): void {
  for (const effect of reduceInto(event)) void runEffect(effect);
}

function reduceInto(event: AppEvent): AppEffect[] {
  switch (event.type) {
    case "shellTimer":
      return takeShell(shellInput(shell, event.input, facts(), event.frame));
    case "shellResult":
      return takeShell(shellResult(shell, event.frame, event.result, facts()));
    case "styles":
      if (event.styles.orrery !== styles.orrery || event.styles.moot !== styles.moot) resetShell();
      styles = event.styles;
      showStyles?.(styles);
      return takeShell(shellUpdate(shell, facts()));
    case "moot":
      return model.paired ? takeShell(shellUpdate(shell, facts())) : [];
    case "input":
      if (shellActive() || opensShell(event.input)) return takeShell(shellInput(shell, event.input, facts()));
      break;
    case "inbox":
    case "runs":
      online = true;
      lastSeen = Date.now();
      break;
    case "unpaired":
      resetShell();
      break;
    case "connectionError":
      online = false;
      break;
  }
  const next = reduce(model, event);
  model = next.model;
  if (event.type === "input") awaitingShown = true;
  return model.paired ? [...next.effects, ...takeShell(shellUpdate(shell, facts()))] : next.effects;
}

/** Back to the home. Screen ids go on counting, so a late timer finds nothing. */
function resetShell(): void {
  shell = { ...newShell(), nextId: shell.nextId, known: shell.known };
}

function facts(): Facts {
  return { now: Date.now(), inbox: model.inbox, runs: model.runs, moot: moot?.snapshot() ?? null, online, lastSeen, styles };
}

function takeShell(step: ShellStep): AppEffect[] {
  shell = step.shell;
  for (const { effect } of step.effects) {
    // Before the next drawing, which already shows the new choice.
    if (effect.type === "styles") styles = effect.styles;
  }
  return step.effects.map((effect) => ({ type: "shell", ...effect }));
}

/** Connecting, pairing, errors before pairing and the mic test always use the model's own screens. */
function shellActive(): boolean {
  return model.paired && !["booting", "pair", "message", "mictest"].includes(model.screen.name) && shellShows(shell, styles);
}

/** Two menu rows lead from the Classic screens to ones that only the shell has. */
function opensShell(input: Input): boolean {
  if (!model.paired || model.screen.name === "mictest" || input.action.do !== "shortcut") return false;
  return input.action.id === "screens" || (input.action.id === "moot" && MOOT_DIRECTIONS.length > 0);
}

async function useStyles(next: Styles): Promise<void> {
  dispatch({ type: "styles", styles: next });
  await saveStyles(storage, next);
}

async function present(): Promise<void> {
  if (presenting) {
    presentAgain = true;
    return;
  }
  presenting = true;
  if (shellActive()) {
    try {
      await presentShell();
    } finally {
      presented();
    }
    return;
  }
  // The shell is not what the person is looking at, so taps must wait until it is drawn again.
  shell = { ...shell, shownAt: undefined };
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
        paint: (boxes) => paint(boxes, frameText(boxes)),
      });
    }
    const drawing = model.screen;
    if (detailIsRight(model.screen.name) && covered?.listItems) {
      await paint(rightView(pageFor(model), covered), pageFor(model).text);
    } else {
      covered = null;
      const page = pageFor(model);
      await paint(layoutFor(page), page.text);
    }
    if (awaitingShown || model.shownAt === undefined) {
      model = reduce(model, { type: "shown", screen: drawing, at: Date.now() }).model;
      awaitingShown = model.shownAt === undefined;
    }
    shownScreen = model.screen;
    shownPage = pageFor(model);
  } finally {
    presented();
  }
}

async function presentShell(): Promise<void> {
  const top = shell.frames.at(-1)?.id;
  const page = shellPage(shell, facts());
  const text = page.boxes.filter((box) => box.kind === "text").map((box) => box.text?.trim());
  await paint(pageLayout(page), text.filter(Boolean).join("\n"));
  // Data that arrived meanwhile may have closed the screen that was just drawn.
  if (shell.frames.at(-1)?.id === top) shell = shellShown(shell, Date.now());
  covered = null;
  model = { ...model, shownAt: undefined };
  shownScreen = model.screen;
  shownPage = pageFor(model);
}

function presented(): void {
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

function rightView(page: PageModel, list: PageModel): LayoutBox[] {
  const budget = textLineBudget(CANVAS_HEIGHT, PANEL_PAD, PANEL_BORDER);
  return rightPanelLayout(list, sweepFrames(page.text, panelInnerWidth(), 1, budget)[0] ?? page.text);
}

function detailIsRight(name: string): boolean {
  return name === "pr" || name === "run" || name === "message";
}

function frameText(boxes: LayoutBox[]): string {
  return boxes.find((box) => box.capture && box.kind === "text")?.content ?? "";
}

async function paint(boxes: LayoutBox[], statusText: string): Promise<void> {
  await painter.paint(boxes);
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

async function runShellEffect({ frame, effect }: ShellEffect): Promise<void> {
  switch (effect.type) {
    case "answer": {
      const result = await sendAnswer(effect);
      if (!result) return;
      dispatch({ type: "shellResult", frame, result: { of: "answer", ...result } });
      if (result.ok) await refresh();
      return;
    }
    case "moot": {
      const result: Result | null = moot ? await moot.run(effect.command) : { of: "moot", ok: false, detail: "Not connected" };
      if (result) dispatch({ type: "shellResult", frame, result });
      return;
    }
    case "timer":
      setTimeout(() => {
        const at = Date.now();
        dispatch({ type: "shellTimer", frame, input: { action: { do: "timer", token: effect.token }, source: "touch", at } });
      }, effect.ms);
      return;
    case "styles":
      showStyles?.(styles);
      await saveStyles(storage, styles);
      return;
    case "micTest":
      dispatch({ type: "openMicTest" });
      return;
    case "refresh":
      await refresh();
      return;
    case "exit":
      await hub.shutDownPageContainer(1);
  }
}

/** Undefined when the bridge no longer knows this phone, because then the pairing screen takes over. */
async function sendAnswer(request: AnswerRequest): Promise<{ ok: boolean; detail?: string } | undefined> {
  if (!session) return { ok: false, detail: "Not connected" };
  try {
    const { requestId, runId, optionId } = request;
    const result = await session.answer({ requestId, runId, optionId });
    if (!result.ok) return { ok: false, detail: result.error ?? "Answer failed" };
    return { ok: true, detail: result.resumeError ? `Resume failed. ${result.resumeError}` : undefined };
  } catch (error) {
    if (error instanceof Unauthorized) {
      await unpair();
      return undefined;
    }
    // The bridge may still have passed it on, so do not say that nothing happened.
    if (error instanceof DOMException && error.name === "TimeoutError") return { ok: false, detail: "No reply. Check on the computer." };
    return { ok: false, detail: error instanceof Error ? error.message : "Answer failed" };
  }
}

async function unpair(): Promise<void> {
  await storage.delete(TOKEN_KEY);
  session?.close();
  session = undefined;
  moot = undefined;
  dispatch({ type: "unpaired" });
}

async function runEffect(effect: AppEffect): Promise<void> {
  if (effect.type === "shell") {
    await runShellEffect(effect);
    return;
  }
  if (effect.type === "openScreens") {
    dispatch({ type: "input", input: { action: { do: "shortcut", id: "screens" }, source: "menu", at: Date.now() } });
    return;
  }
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
    const result = await sendAnswer(effect);
    if (result) dispatch({ type: "answerResult", ...result });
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
      if (message.type === "moot") moot?.accept(message.snapshot);
    },
    (message) => {
      if (model.paired) dispatch({ type: "connectionError", message });
    },
  );
  moot = createMootStore(
    session,
    () => dispatch({ type: "moot" }),
    (error) => {
      if (error instanceof Unauthorized) void unpair();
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
    await loadMoot();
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
    await loadMoot();
  } catch (error) {
    if (error instanceof Unauthorized) {
      await unpair();
      return;
    }
    dispatch({ type: "connectionError", message: error instanceof Error ? error.message : "Refresh failed" });
  }
}

/** Moot is extra. When it cannot be read, Orrery still works. */
async function loadMoot(): Promise<void> {
  try {
    if (session) moot?.accept(await session.moot());
  } catch (error) {
    if (error instanceof Unauthorized) throw error;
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
