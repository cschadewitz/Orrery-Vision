import type { PullRequestItem } from "@orrery-vision/shared";
import type { AnswerCommand, NormalizedInput, NormalizedRun, OrreryClient } from "./orrery.js";

export const mockInputs = (): NormalizedInput[] => [
  {
    id: "req-allow",
    runId: "run-1",
    runName: "Fix the parser",
    inputKind: "permission",
    question:
      "Allow the test command to rewrite the parser fixtures? It would update the golden files under tests, install the local toolchain if it is missing, and rerun the suite that covers the glasses layout. The command stays on this machine. It does not publish a package, open a pull request, or grant a standing permission. Say no if the diff should be reviewed first. A second tap is required before anything runs. The glasses only send the option you confirm.",
    options: [
      { id: "allow", label: "Allow once" },
      { id: "deny", label: "Deny" },
      { id: "allow_always", label: "Allow always" },
    ],
    waitingMs: 120_000,
    agentLabel: "claude on local",
    liveState: "pending",
    liveTarget: {
      instanceId: "inst",
      sessionId: "sess",
      turnId: "turn",
      invocationId: "inv",
      runId: "run-1",
      stepRunId: "step-1",
      requestId: "req-allow",
    },
  },
  {
    id: "req-ship",
    runId: "run-2",
    runName: "Ship the migration",
    inputKind: "decision",
    question: "Ship the migration?",
    options: [
      { id: "yes", label: "Ship it" },
      { id: "no", label: "Hold" },
    ],
    waitingMs: 50_000,
  },
  {
    id: "req-note",
    runId: "run-3",
    runName: "Write the log",
    inputKind: "question",
    question: "What should the commit say?",
    options: [],
    waitingMs: 10_000,
  },
];

export const mockRuns = (): NormalizedRun[] => [
  { id: "run-1", name: "Fix the parser", phase: "running", elapsedMs: 840_000, agentId: "claude" },
  { id: "run-2", name: "Review the diff", phase: "waiting", elapsedMs: 180_000, waitingOn: "human-input" },
];

export const mockPulls = (): PullRequestItem[] => [
  {
    kind: "github",
    id: "cschadewitz/orrery-vision#7",
    repo: "cschadewitz/orrery-vision",
    number: 7,
    title: "Show gates on the glasses",
    url: "https://github.com/cschadewitz/orrery-vision/pull/7",
    ci: "failing",
    updatedAt: "2026-12-11T03:00:00.000Z",
  },
  {
    kind: "github",
    id: "cschadewitz/Orrery#400",
    repo: "cschadewitz/Orrery",
    number: 400,
    title: "Tailnet ingress",
    url: "https://github.com/cschadewitz/Orrery/pull/400",
    ci: "passing",
    updatedAt: "2026-12-11T02:00:00.000Z",
  },
];

export class MockOrrery implements OrreryClient {
  inputs = mockInputs();
  runs = mockRuns();
  answers: AnswerCommand[] = [];
  resumes: string[] = [];

  async listInputs() {
    return { inputs: this.inputs.map((input) => ({ ...input })), waiting: this.inputs.length, asOf: new Date().toISOString() };
  }

  async listRuns() {
    return { runs: this.runs.map((run) => ({ ...run })), asOf: new Date().toISOString() };
  }

  async answer(command: AnswerCommand) {
    if ("always" in command && (command as { always?: unknown }).always) {
      throw new Error("always is refused");
    }
    const index = this.inputs.findIndex((input) => input.id === command.requestId);
    const input = index >= 0 ? this.inputs[index] : undefined;
    if (!input || !input.options.some((option) => option.id === command.optionId)) {
      throw new Error("unknown option");
    }
    this.answers.push(command);
    this.inputs.splice(index, 1);
    return { answer: command.optionId };
  }

  async resume(runId: string) {
    this.resumes.push(runId);
  }

  watch() {
    return () => undefined;
  }
}

export class MockGithub {
  pulls = mockPulls();
  async listOpenPullRequests() {
    return this.pulls.map((pull) => ({ ...pull }));
  }
}

export class FailingGithub {
  async listOpenPullRequests(): Promise<PullRequestItem[]> {
    throw new Error("GitHub token was rejected");
  }
}
