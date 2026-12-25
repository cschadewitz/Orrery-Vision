import { afterEach, describe, expect, it, vi } from "vitest";
import { namedChecks } from "../src/github.js";
import { createLiveOrreryClient } from "../src/orrery.js";
import { stepMarks, type RunSteps, type Workflow } from "../src/steps.js";

const workflow: Workflow = {
  start: "start",
  nodes: [
    { id: "start", type: "start" },
    { id: "plan", type: "agent", name: "Plan: capture intent" },
    { id: "spec-gate", type: "gate", name: "Approve spec" },
    { id: "bump", type: "set" },
    { id: "build", type: "agent" },
    { id: "test", type: "agent" },
    { id: "ok", type: "decision" },
    { id: "done", type: "end" },
  ],
  edges: [
    { from: "start", to: "plan" },
    { from: "plan", to: "spec-gate" },
    { from: "spec-gate", to: "bump" },
    { from: "bump", to: "build" },
    { from: "build", to: "test" },
    { from: "test", to: "ok" },
    { from: "ok", to: "bump" },
    { from: "ok", to: "done" },
  ],
};
const step = (nodeId: string, status: string, extra: object = {}) => ({ nodeId, nodeType: nodeId === "spec-gate" ? "gate" : "agent", status, ...extra });
const states = (steps: RunSteps["steps"], graph: Workflow | undefined = workflow) => stepMarks({ steps }, graph).map((mark) => `${mark.label}:${mark.state}`);

describe("step marks", () => {
  it("lists the workflow in order and leaves out bookkeeping nodes", () => {
    expect(states([step("plan", "succeeded"), step("spec-gate", "waiting", { waitingOn: "human-input" })])).toEqual([
      "Plan:done",
      "Approve spec:asking",
      "Build:todo",
      "Test:todo",
    ]);
  });

  it("sends later steps back to do when the run loops to an earlier one", () => {
    const steps = [step("plan", "succeeded"), step("spec-gate", "succeeded"), step("build", "succeeded"), step("test", "succeeded"), step("build", "running")];
    expect(states(steps)).toEqual(["Plan:done", "Approve spec:done", "Build:running", "Test:todo"]);
    expect(stepMarks({ steps }, workflow)[2]?.tries).toBe(2);
  });

  it("shows only reached steps when the workflow is unknown", () => {
    expect(stepMarks({ steps: [step("plan", "succeeded"), step("build", "failed")] }, undefined).map((mark) => mark.id)).toEqual(["plan", "build"]);
  });
});

describe("live runs", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("adds steps, reads a workflow once, and still lists a run whose steps fail", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      const { method, params } = JSON.parse(init.body) as { method: string; params: { runId?: string } };
      calls.push(method);
      const run = { workflowId: "ai-sdlc", workflowVersion: "1" };
      const result =
        method === "runs.list"
          ? { runs: ["a", "b", "c"].map((id) => ({ id, name: id, status: "running", durationMs: 1 })) }
          : method === "workflows.get"
            ? { workflow }
            : params.runId === "c"
              ? { nonsense: true }
              : { run, steps: [step("plan", "running", { durationMs: 1000 })] };
      return new Response(JSON.stringify({ ok: true, result }));
    });
    const client = createLiveOrreryClient("http://orrery.test", "secret", ["secret"]);
    const first = await client.listRuns(1000);
    expect(first.runs.map((run) => run.steps?.length)).toEqual([4, 4, undefined]);
    const second = await client.listRuns(6000);
    expect(second.runs[0]?.steps?.[0]?.durationMs).toBe(6000);
    expect(calls.filter((method) => method === "workflows.get")).toHaveLength(1);
    expect(calls.filter((method) => method === "runs.get")).toHaveLength(4);
  });
});

describe("named checks", () => {
  it("puts failures first and reads check runs and commit statuses", () => {
    expect(
      namedChecks({
        contexts: {
          nodes: [
            { name: "test", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-12-11T00:00:00Z", completedAt: "2026-12-11T00:01:03Z" },
            { name: "build", status: "IN_PROGRESS", conclusion: null },
            { context: "deploy/preview", state: "PENDING" },
            null,
            { name: "typecheck", status: "COMPLETED", conclusion: "FAILURE" },
            { name: "docs", status: "COMPLETED", conclusion: "SKIPPED" },
          ],
        },
      }),
    ).toEqual([
      { name: "typecheck", status: "failing" },
      { name: "build", status: "pending" },
      { name: "deploy/preview", status: "pending" },
      { name: "test", status: "passing", tookMs: 63_000 },
      { name: "docs", status: "passing" },
    ]);
  });
});
