import type { CheckStatus, PullRequestItem } from "@orrery-vision/shared";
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
                  ... on CheckRun { conclusion status }
                  ... on StatusCheckRollup { state }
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
    updatedAt: pull.updatedAt,
  };
}
