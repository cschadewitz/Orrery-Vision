import type { StepMark, StepState } from "@orrery-vision/shared";
import { z } from "zod";

/** What the bridge reads from `runs.get`. Extra daemon fields are ignored. */
export const RunStepsSchema = z.object({
  run: z.object({ workflowId: z.string().optional(), workflowVersion: z.string().optional() }).optional(),
  steps: z.array(
    z.object({
      nodeId: z.string(),
      nodeType: z.string(),
      status: z.string(),
      waitingOn: z.string().optional(),
      scheduledAt: z.string().optional(),
      startedAt: z.string().optional(),
      durationMs: z.number().optional(),
      agentId: z.string().optional(),
      choice: z.string().optional(),
    }),
  ),
});
export type RunSteps = z.infer<typeof RunStepsSchema>;

/** What the bridge reads from `workflows.get`. */
export const WorkflowSchema = z.object({
  workflow: z.object({
    start: z.string(),
    nodes: z.array(z.object({ id: z.string(), type: z.string(), name: z.string().optional() })),
    edges: z.array(z.object({ from: z.string(), to: z.string() })),
  }),
});
export type Workflow = z.infer<typeof WorkflowSchema>["workflow"];

/** Bookkeeping nodes are not steps a person would name. */
const SHOWN = new Set(["agent", "gate", "loop", "parallel", "subworkflow"]);

const STATES: Record<string, StepState> = {
  succeeded: "done",
  running: "running",
  waiting: "running",
  failed: "failed",
  cancelled: "ended",
  blocked: "held",
  held: "held",
  stale: "held",
};

/**
 * One mark per step of the workflow, in the order the graph reaches them. Without the workflow only
 * the steps the run has reached are known, so only those are returned. Nothing is invented.
 */
export function stepMarks(run: RunSteps, workflow: Workflow | undefined): StepMark[] {
  const visits = run.steps.filter((step) => SHOWN.has(step.nodeType));
  const planned = workflow ? walk(workflow) : [];
  const order = planned.map((node) => node.id);
  for (const step of visits) if (!order.includes(step.nodeId)) order.push(step.nodeId);
  const names = new Map(planned.map((node) => [node.id, node.name]));

  const latest = new Map<string, { step: RunSteps["steps"][number]; at: number; count: number }>();
  visits.forEach((step, at) => {
    latest.set(step.nodeId, { step, at, count: (latest.get(step.nodeId)?.count ?? 0) + 1 });
  });
  // The step the run is on now. When a run loops back, later steps have to be done again.
  const active = [...latest.values()].filter(({ step }) => STATES[step.status] === "running" || STATES[step.status] === "held");
  const current = active.sort((a, b) => b.at - a.at)[0];
  const currentPlace = current ? order.indexOf(current.step.nodeId) : -1;

  return order.map((id, place) => {
    const label = stepLabel(names.get(id), id);
    const seen = latest.get(id);
    if (!seen || (current && place > currentPlace && seen.at < current.at)) return { id, label, state: "todo" };
    const { step } = seen;
    const asking = step.status === "waiting" && step.waitingOn === "human-input";
    return {
      id,
      label,
      state: asking ? "asking" : (STATES[step.status] ?? "running"),
      ...(step.durationMs !== undefined ? { durationMs: step.durationMs } : {}),
      ...(seen.count > 1 ? { tries: seen.count } : {}),
      ...(step.choice ? { choice: step.choice } : {}),
      ...(step.agentId ? { agentId: step.agentId } : {}),
    };
  });
}

/** "Build: plan and implement" is "Build" on the glasses. */
export function stepLabel(name: string | undefined, id: string): string {
  const short = name?.split(":")[0]?.trim();
  if (short) return short;
  const words = id.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function walk(workflow: Workflow): Workflow["nodes"] {
  const byId = new Map(workflow.nodes.map((node) => [node.id, node]));
  const seen = new Set([workflow.start]);
  const queue = [workflow.start];
  const out: Workflow["nodes"] = [];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    const node = byId.get(id);
    if (node && SHOWN.has(node.type)) out.push(node);
    for (const edge of workflow.edges) {
      if (edge.from !== id || seen.has(edge.to)) continue;
      seen.add(edge.to);
      queue.push(edge.to);
    }
  }
  return out;
}
