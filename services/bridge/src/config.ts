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
  mootUrl?: string;
  mootToken?: string;
  /** "off" leaves Moot out of the glasses. */
  mootMode: "live" | "mock" | "off";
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
  const mootToken = blankToUndefined(process.env.MOOT_TOKEN);
  const mootUrl = blankToUndefined(process.env.MOOT_URL)?.replace(/\/$/, "");
  const mootMode = mootModeFrom(mootToken, orreryMock);
  if (mootMode === "live") {
    if (!mootToken) throw new Error("MOOT_TOKEN is required when MOOT_MOCK=0");
    if (!mootUrl) throw new Error("MOOT_URL is required with MOOT_TOKEN");
    checkMootUrl(mootUrl);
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
    mootUrl,
    mootToken,
    mootMode,
    pollMs: Number(process.env.POLL_MS ?? 5000),
  };
}

/**
 * Sample Moot messages only appear next to a mock Orrery. With a live daemon and no
 * Moot token, Moot stays off, so made-up asks never sit beside real gates.
 */
function mootModeFrom(token: string | undefined, orreryMock: boolean): "live" | "mock" | "off" {
  const value = process.env.MOOT_MOCK?.trim();
  if (value === "1" || value === "true") return "mock";
  if (value === "0" || value === "false" || token) return "live";
  return orreryMock ? "mock" : "off";
}

/** The token is a bearer, so it only travels over HTTPS or inside this computer. */
export function checkMootUrl(value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("MOOT_URL is not a valid address");
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new Error("MOOT_URL must start with https://");
  }
}

function blankToUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
