import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface BridgeConfig {
  host: string;
  port: number;
  bridgeKey?: string;
  orreryUrl: string;
  orreryToken?: string;
  orreryMock: boolean;
  githubToken?: string;
  githubApi: string;
  githubMock: boolean;
  pollMs: number;
}

/** Load a .env file if it exists. Existing process env wins. */
export function loadEnvFile(path: string): void {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return;
  }
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export function loadDefaultEnv(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  loadEnvFile(resolve(here, "../../../.env"));
  loadEnvFile(resolve(here, "../../.env"));
  loadEnvFile(resolve(process.cwd(), ".env"));
}

function flag(name: string, fallbackWhenEmpty: boolean): boolean {
  const value = process.env[name]?.trim();
  if (value === "1" || value === "true") return true;
  if (value === "0" || value === "false") return false;
  return fallbackWhenEmpty;
}

export function configFromEnv(): BridgeConfig {
  const orreryToken = blankToUndefined(process.env.ORRERY_TOKEN);
  const githubToken = blankToUndefined(process.env.GITHUB_TOKEN);
  const orreryMock = flag("ORRERY_MOCK", !orreryToken);
  const githubMock = flag("GITHUB_MOCK", !githubToken);
  if (!orreryMock && !orreryToken) {
    throw new Error("ORRERY_TOKEN is required when ORRERY_MOCK=0");
  }
  if (!githubMock && !githubToken) {
    throw new Error("GITHUB_TOKEN is required when GITHUB_MOCK=0");
  }
  return {
    host: process.env.BRIDGE_HOST?.trim() || "127.0.0.1",
    port: Number(process.env.BRIDGE_PORT ?? 8787),
    bridgeKey: blankToUndefined(process.env.BRIDGE_KEY),
    orreryUrl: (process.env.ORRERY_URL?.trim() || "http://127.0.0.1:47321").replace(/\/$/, ""),
    orreryToken,
    orreryMock,
    githubToken,
    githubApi: (process.env.GITHUB_API?.trim() || "https://api.github.com").replace(/\/$/, ""),
    githubMock,
    pollMs: Number(process.env.POLL_MS ?? 5000),
  };
}

function blankToUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
