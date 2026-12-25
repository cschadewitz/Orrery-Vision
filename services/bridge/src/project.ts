import { isAlwaysOption, type InboxSnapshot, type OrreryInboxItem, type PullRequestItem, type RunsSnapshot } from "@orrery-vision/shared";
import { answerableInput, type NormalizedInput, type NormalizedRun } from "./orrery.js";

export function toInbox(
  inputs: NormalizedInput[],
  waiting: number,
  pulls: PullRequestItem[],
  orreryError: string | undefined,
  githubError: string | undefined,
  asOf: string,
): InboxSnapshot {
  const gates: OrreryInboxItem[] = orreryError
    ? []
    : inputs.map((input) => {
        const decision = answerableInput(input);
        const options = input.options.filter((option) => !isAlwaysOption(option));
        return {
          kind: "orrery",
          id: input.id,
          runId: input.runId,
          runName: input.runName,
          inputKind: input.inputKind,
          question: input.question,
          options,
          freeText: input.options.length === 0,
          answerable: decision.ok,
          blockedReason: decision.ok ? undefined : decision.reason,
          waitingMs: input.waitingMs,
          agentLabel: input.agentLabel,
          liveState: input.liveState,
        };
      });
  return {
    asOf,
    waiting: orreryError ? 0 : waiting,
    items: [...gates, ...(githubError ? [] : pulls)],
    orrery: orreryError ? { ok: false, error: orreryError } : { ok: true },
    github: githubError ? { ok: false, error: githubError } : { ok: true },
  };
}

export function toRuns(runs: NormalizedRun[], error: string | undefined, asOf: string): RunsSnapshot {
  if (error) return { asOf, runs: [], ok: false, error };
  return {
    asOf,
    ok: true,
    runs: runs.slice(0, 20).map((run) => ({
      id: run.id,
      name: run.name,
      phase: run.phase,
      elapsedMs: run.elapsedMs,
      waitingOn: run.waitingOn,
      agentId: run.agentId,
      ...(run.steps ? { steps: run.steps } : {}),
    })),
  };
}
