import { getTextWidth } from "@evenrealities/pretext";
import { MOOT_DIRECTIONS } from "../moot.js";
import type { CheckStatus, OrreryInboxItem, PullRequestItem, RunProgressItem, StepMark, StepState } from "../protocol.js";
import { formatElapsed, oneLine } from "../text.js";
import { fit, MARK } from "./draw.js";
import type { MootDirection, Waiting, World } from "./screen.js";

/** What the screens say about the data. Everything here is read from the snapshots, never guessed. */

export function mootDirection(world: World): MootDirection | undefined {
  return MOOT_DIRECTIONS.find((direction) => direction.id === world.styles.moot) ?? MOOT_DIRECTIONS[0];
}

/** Orrery asks and Moot messages in one line: stopped agents first, then the longest wait. */
export function waitingItems(world: World): Waiting[] {
  const asks = gates(world).map(
    (item): Waiting => ({
      key: `orrery:${item.id}`,
      source: "orrery",
      tag: tagOf(item),
      title: oneLine(item.runName),
      question: item.question,
      detail: sourceLine(item, world),
      waitingMs: item.waitingMs,
      urgent: item.inputKind === "permission",
      open: { to: "gate", id: item.id },
    }),
  );
  const moot = mootDirection(world)?.waiting(world) ?? [];
  return [...asks, ...moot].sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.waitingMs - a.waitingMs || a.key.localeCompare(b.key));
}

export function gates(world: World): OrreryInboxItem[] {
  return (world.inbox?.items ?? []).filter((item): item is OrreryInboxItem => item.kind === "orrery");
}

export function pulls(world: World): PullRequestItem[] {
  return (world.inbox?.items ?? []).filter((item): item is PullRequestItem => item.kind === "github");
}

export function runs(world: World): RunProgressItem[] {
  return world.runs?.runs ?? [];
}

/** The open ask that belongs to a run. */
export function askOf(world: World, runId: string): OrreryInboxItem | undefined {
  return gates(world).find((item) => item.runId === runId);
}

export function tagOf(item: OrreryInboxItem): string {
  if (item.inputKind === "permission") return "Ask";
  return item.inputKind === "decision" ? "Gate" : "Question";
}

/** "claude on Zippy, Test step" */
export function sourceLine(item: OrreryInboxItem, world: World): string {
  const step = runs(world).find((run) => run.id === item.runId)?.steps?.find(isCurrent);
  return [item.agentLabel ? oneLine(item.agentLabel) : "", step ? `${step.label} step` : ""].filter(Boolean).join(", ");
}

/** How long, counting the time since the snapshot was taken. */
export function waited(ms: number, asOf: string | undefined, now: number): string {
  const since = asOf ? now - Date.parse(asOf) : 0;
  return formatElapsed(ms + (Number.isFinite(since) ? Math.max(0, since) : 0), "coarse");
}

export const askAge = (item: { waitingMs: number }, world: World) => waited(item.waitingMs, world.inbox?.asOf, world.now);
export const runAge = (run: RunProgressItem, world: World) => waited(run.elapsedMs, world.runs?.asOf, world.now);

export function needs(count: number): string {
  if (count === 0) return "Nothing needs you";
  return count === 1 ? "1 needs you" : `${count} need you`;
}

/** Waits on a person. */
export function isAsking(run: RunProgressItem, world: World): boolean {
  return run.waitingOn === "human-input" || Boolean(run.steps?.some((step) => step.state === "asking")) || Boolean(askOf(world, run.id));
}

export function moving(world: World): RunProgressItem[] {
  return runs(world).filter((run) => !isAsking(run, world) && (run.phase === "running" || run.phase === "waiting"));
}

const isCurrent = (step: StepMark) => step.state === "running" || step.state === "asking" || step.state === "held";

/** The step a run is on. When nothing is in progress, the last step that ran. */
export function currentStep(run: RunProgressItem): { step: StepMark; index: number } | undefined {
  const steps = run.steps ?? [];
  let index = steps.findIndex(isCurrent);
  if (index < 0) index = steps.reduce((last, step, at) => (step.state === "todo" ? last : at), -1);
  const step = steps[index];
  return step ? { step, index } : undefined;
}

/** Orrery calls a step running while its agent waits for a permission. For the person it is asking. */
export function stepsOf(run: RunProgressItem, world: World): StepMark[] {
  const steps = run.steps ?? [];
  const at = currentStep(run)?.index;
  if (at === undefined || !isAsking(run, world)) return steps;
  return steps.map((step, index) => (index === at && isCurrent(step) ? { ...step, state: "asking" } : step));
}

export function stepMark(state: StepState): string {
  switch (state) {
    case "done":
      return MARK.done;
    case "running":
      return MARK.running;
    case "asking":
      return MARK.asking;
    case "failed":
      return MARK.failed;
    case "held":
    case "ended":
      return MARK.ended;
    default:
      return MARK.todo;
  }
}

/** One mark per step. Long workflows show the part around the current step. */
export function track(run: RunProgressItem, world: World, size = 8): string {
  const steps = stepsOf(run, world);
  if (steps.length === 0) return "";
  const at = currentStep(run)?.index ?? 0;
  const from = Math.max(0, Math.min(at - Math.floor(size / 2), steps.length - size));
  return steps
    .slice(from, from + size)
    .map((step) => stepMark(step.state))
    .join("");
}

/** "Test", "Spec gate, asking you", "Build, try 2". Without steps, Orrery's own word for the run. */
export function phaseText(run: RunProgressItem, world: World): string {
  const step = currentStep(run)?.step;
  const name = step?.label ?? capital(run.phase);
  if (isAsking(run, world)) return `${name}, asking you`;
  if (!step) return name;
  if (step.state === "failed") return `${name}, failed`;
  if (step.state === "held") return `${name}, ${run.phase}`;
  if (step.state === "ended") return `${name}, ended`;
  return step.tries ? `${name}, try ${step.tries}` : name;
}

/** The track and where it is, in one line. The mark already says "asking" when the words do not fit. */
export function progress(run: RunProgressItem, world: World, px: number): string {
  const marks = track(run, world);
  const line = (words: string) => [marks, words].filter(Boolean).join("  ");
  const full = line(phaseText(run, world));
  const label = currentStep(run)?.step.label;
  return fit(label && getTextWidth(full) > px ? line(label) : full, px);
}

export function stepNote(step: StepMark, world: World): string {
  const took = step.durationMs === undefined ? "" : step.state === "done" ? formatElapsed(step.durationMs, "coarse") : waited(step.durationMs, world.runs?.asOf, world.now);
  const tries = step.tries ? `try ${step.tries}` : "";
  switch (step.state) {
    case "done":
      return [step.choice ? `chose ${oneLine(step.choice)}` : "", took, tries].filter(Boolean).join(", ");
    case "asking":
      return "asking you";
    case "running":
      return [tries, step.agentId ? oneLine(step.agentId) : "", took].filter(Boolean).join(", ") || "running";
    case "failed":
      return ["failed", tries].filter(Boolean).join(", ");
    case "held":
      return "held";
    case "ended":
      return "ended";
    default:
      return "";
  }
}

export function checkMark(status: CheckStatus): string {
  if (status === "passing") return MARK.done;
  if (status === "failing") return MARK.failed;
  return status === "pending" ? MARK.running : MARK.todo;
}

/** "typecheck failed", "2 checks failed", "all passed", "2 of 3 left". */
export function checkText(pull: PullRequestItem): string {
  const checks = pull.checks ?? [];
  if (pull.ci === "failing") {
    const failed = checks.filter((check) => check.status === "failing");
    if (failed.length === 1) return `${oneLine(failed[0]?.name ?? "")} failed`;
    return failed.length > 1 ? `${failed.length} checks failed` : "checks failed";
  }
  if (pull.ci === "passing") return "all passed";
  if (pull.ci === "pending") {
    const left = checks.filter((check) => check.status === "pending").length;
    return left ? `${left} of ${checks.length} left` : "checks running";
  }
  return "no checks";
}

export function pullsLine(world: World): string {
  if (world.inbox && !world.inbox.github.ok) return "GitHub is not answering";
  const all = pulls(world);
  if (all.length === 0) return "No open pull requests";
  const count = (status: CheckStatus) => all.filter((pull) => pull.ci === status).length;
  const failing = all.filter((pull) => pull.ci === "failing");
  const parts = [
    failing.length === 1 && failing[0] ? `${MARK.failed} #${failing[0].number} ${checkText(failing[0])}` : failing.length ? `${MARK.failed} ${failing.length} failing` : "",
    count("pending") ? `${MARK.running} ${count("pending")} running` : "",
    count("passing") ? `${MARK.done} ${count("passing")} passed` : "",
    count("unknown") ? `${MARK.todo} ${count("unknown")} no checks` : "",
  ];
  return parts.filter(Boolean).join("      ");
}

/** Set when what is on screen may be out of date, with what to say about it. */
export function trouble(world: World): { title: string; detail: string } | undefined {
  if (!world.online) return { title: `last seen ${formatElapsed(world.now - world.lastSeen, "coarse")} ago`, detail: "The bridge is not answering.\nAnswers are off until it is back." };
  if (world.inbox && !world.inbox.orrery.ok) return { title: "Orrery is down", detail: "The bridge cannot reach Orrery.\nAsks will show when it is back." };
  return undefined;
}

export function capital(value: string): string {
  const clean = oneLine(value);
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export function wrapIndex(index: number, count: number): number {
  return count === 0 ? 0 : ((index % count) + count) % count;
}
