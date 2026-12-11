import { describe, expect, it } from "vitest";
import { checkStatus } from "../src/github.js";
import { mockInputs, mockPulls } from "../src/mock.js";
import { normalizeInputs, normalizeRuns, socketUrl } from "../src/orrery.js";
import { toInbox, toRuns } from "../src/project.js";

describe("Orrery projection", () => {
  it("reads string options and object options, and drops always from the inbox", () => {
    const normalized = normalizeInputs(
      {
        waiting: 1,
        asOf: "2026-12-11T00:00:00.000Z",
        inputs: [
          {
            id: "r1",
            kind: "permission",
            question: "Run it?",
            options: ["allow", { id: "allow_always", label: "Allow always" }],
            runId: "run",
            runName: "Demo",
            waitingMs: 5,
            live: {
              state: "pending",
              target: {
                instanceId: "i",
                sessionId: "s",
                turnId: "t",
                invocationId: "v",
                runId: "run",
                stepRunId: "step",
                requestId: "r1",
              },
            },
          },
        ],
      },
      "fallback",
    );
    const inbox = toInbox(normalized.inputs, normalized.waiting, [], undefined, undefined, normalized.asOf);
    expect(inbox.waiting).toBe(1);
    expect(inbox.items[0]).toMatchObject({ answerable: true, options: [{ id: "allow", label: "allow" }] });
    expect(JSON.stringify(inbox)).not.toContain("always");
  });

  it("keeps Orrery rows when GitHub fails and hides gates when Orrery fails", () => {
    const inbox = toInbox(mockInputs(), 3, mockPulls(), undefined, "GitHub token was rejected", "2026-12-11T00:00:00.000Z");
    expect(inbox.waiting).toBe(3);
    expect(inbox.items.every((item) => item.kind === "orrery")).toBe(true);
    expect(inbox.github).toEqual({ ok: false, error: "GitHub token was rejected" });
    const down = toInbox([], 0, mockPulls(), "daemon down", undefined, "2026-12-11T00:00:00.000Z");
    expect(down.waiting).toBe(0);
    expect(down.items).toHaveLength(2);
  });

  it("keeps active runs and their phase", () => {
    const listed = normalizeRuns(
      {
        asOf: "2026-12-11T00:00:00.000Z",
        runs: [
          { id: "a", name: "Live", status: "running", durationMs: 1000 },
          { id: "b", name: "Done", status: "succeeded", durationMs: 50 },
          { id: "c", name: "Parked", status: "waiting", waitingOn: "human-input", createdAt: "2026-12-11T00:00:00.000Z" },
        ],
      },
      Date.parse("2026-12-11T00:01:00.000Z"),
      "fallback",
    );
    const runs = toRuns(listed.runs, undefined, listed.asOf);
    expect(runs.runs.map((run) => run.phase)).toEqual(["running", "waiting"]);
    expect(runs.runs[1]?.elapsedMs).toBe(60_000);
  });
});

describe("GitHub checks", () => {
  it("maps rollup states onto the four glasses words", () => {
    expect(checkStatus({ state: "SUCCESS" })).toBe("passing");
    expect(checkStatus({ state: "FAILURE" })).toBe("failing");
    expect(checkStatus({ conclusion: "TIMED_OUT" })).toBe("failing");
    expect(checkStatus({ state: "PENDING" })).toBe("pending");
    expect(checkStatus({ status: "IN_PROGRESS" })).toBe("pending");
    expect(checkStatus(null)).toBe("unknown");
  });
});

describe("socket url", () => {
  it("points at /socket and does not carry the token", () => {
    expect(socketUrl("http://127.0.0.1:47321")).toBe("ws://127.0.0.1:47321/socket");
    expect(socketUrl("https://daemon.tailnet.ts.net/")).toBe("wss://daemon.tailnet.ts.net/socket");
  });
});
