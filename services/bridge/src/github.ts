import type { CheckStatus, PullCheck, PullRequestItem } from "@orrery-vision/shared";
import { redact } from "./orrery.js";

export interface GithubClient {
  listOpenPullRequests(): Promise<PullRequestItem[]>;
}

const QUERY = `
  query OpenPulls {
    viewer {
      pullRequests(first: 15, states: OPEN, orderBy: { field: UPDATED_AT, direction: DESC }) {
        nodes {
          number
          title
          url
          updatedAt
          repository { nameWithOwner }
          commits(last: 1) {
            nodes {
              commit {
                statusCheckRollup {
                  state
                  contexts(first: 50) {
                    nodes {
                      __typename
                      ... on CheckRun { name status conclusion startedAt completedAt }
                      ... on StatusContext { context state }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`;

interface Rollup {
  state?: string;
  conclusion?: string | null;
  status?: string;
  contexts?: { nodes?: (RawCheck | null)[] };
}

interface RawCheck {
  /** A check run. */
  name?: string;
  status?: string;
  conclusion?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  /** A commit status. */
  context?: string;
  state?: string;
}

export function checkStatus(rollup: Rollup | null | undefined): CheckStatus {
  if (!rollup) return "unknown";
  const state = (rollup.state ?? rollup.conclusion ?? "").toUpperCase();
  if (state === "SUCCESS") return "passing";
  if (["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "STARTUP_FAILURE"].includes(state)) return "failing";
  if (["PENDING", "EXPECTED", "IN_PROGRESS", "QUEUED", "WAITING"].includes(state) || rollup.status === "IN_PROGRESS") {
    return "pending";
  }
  if (!state && !rollup.status) return "unknown";
  if ((rollup.status ?? "").toUpperCase() === "COMPLETED" && !state) return "unknown";
  return "pending";
}

export function createLiveGithubClient(api: string, token: string, secrets: string[]): GithubClient {
  return {
    async listOpenPullRequests() {
      let response: Response;
      try {
        response = await fetch(`${api}/graphql`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
            accept: "application/json",
            "user-agent": "orrery-vision",
          },
          body: JSON.stringify({ query: QUERY }),
        });
      } catch (error) {
        throw new Error(redact(`GitHub unreachable: ${error instanceof Error ? error.message : "request failed"}`, secrets));
      }
      const body = (await response.json()) as {
        errors?: { message?: string }[];
        data?: { viewer?: { pullRequests?: { nodes?: RawPull[] } } };
      };
      if (!response.ok || body.errors?.length) {
        throw new Error(redact(body.errors?.[0]?.message ?? `GitHub returned ${response.status}`, secrets));
      }
      const nodes = body.data?.viewer?.pullRequests?.nodes ?? [];
      return nodes.filter(Boolean).map(toPull);
    },
  };
}

interface RawPull {
  number: number;
  title: string;
  url: string;
  updatedAt: string;
  repository: { nameWithOwner: string };
  commits?: { nodes?: { commit?: { statusCheckRollup?: Rollup | null } }[] };
}

const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);
const RANK: Record<CheckStatus, number> = { failing: 0, pending: 1, unknown: 2, passing: 3 };

/** Named checks, failing ones first. A check that ran twice keeps its last run. */
export function namedChecks(rollup: Rollup | null | undefined): PullCheck[] {
  const byName = new Map<string, PullCheck>();
  for (const raw of rollup?.contexts?.nodes ?? []) {
    const name = raw?.name ?? raw?.context;
    if (!raw || !name) continue;
    const state = (raw.conclusion ?? raw.state ?? "").toUpperCase();
    const status: CheckStatus = PASSED.has(state) ? "passing" : state === "" ? "pending" : checkStatus({ state });
    const tookMs = raw.startedAt && raw.completedAt ? Date.parse(raw.completedAt) - Date.parse(raw.startedAt) : NaN;
    byName.set(name, { name, status, ...(Number.isFinite(tookMs) && tookMs >= 0 ? { tookMs } : {}) });
  }
  return [...byName.values()].sort((a, b) => RANK[a.status] - RANK[b.status]);
}

function toPull(pull: RawPull): PullRequestItem {
  const rollup = pull.commits?.nodes?.[0]?.commit?.statusCheckRollup;
  return {
    kind: "github",
    id: `${pull.repository.nameWithOwner}#${pull.number}`,
    repo: pull.repository.nameWithOwner,
    number: pull.number,
    title: pull.title,
    url: pull.url,
    ci: checkStatus(rollup),
    checks: namedChecks(rollup),
    updatedAt: pull.updatedAt,
  };
}
