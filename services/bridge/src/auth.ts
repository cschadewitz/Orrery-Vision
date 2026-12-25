import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PAIR_MS = 10 * 60 * 1000;

export interface PairStart {
  pairId: string;
  code: string;
  expiresAt: string;
}

export type PairPoll =
  | { status: "pending"; expiresAt: string }
  | { status: "approved"; sessionToken: string }
  | { status: "expired" }
  | { status: "unknown" };

interface Pairing {
  code: string;
  nonce: string;
  expires: number;
  sessionToken?: string;
  consumed: boolean;
}

export function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function displayCode(code: string): string {
  const clean = normalizeCode(code);
  if (clean.length <= 4) return clean;
  return `${clean.slice(0, 4)}-${clean.slice(4)}`;
}

export function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  const host = address.replace(/^\[|\]$/g, "").replace(/^::ffff:/i, "");
  return host === "::1" || host === "localhost" || host === "127.0.0.1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

export class BridgeAuth {
  private readonly sessions = new Map<string, { permanent: boolean }>();
  private readonly pairs = new Map<string, Pairing>();
  private readonly starts: number[] = [];

  constructor(
    bridgeKey: string | undefined,
    private readonly now: () => number = Date.now,
  ) {
    if (bridgeKey) this.sessions.set(digest(bridgeKey), { permanent: true });
  }

  accept(token: string | undefined): boolean {
    if (!token) return false;
    const hash = digest(token);
    const known = this.sessions.get(hash);
    if (!known) return false;
    const expected = Buffer.from(hash);
    const actual = Buffer.from(digest(token));
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  startPair(nonce: string): PairStart | undefined {
    if (nonce.length < 16 || nonce.length > 128) return undefined;
    const now = this.now();
    while (this.starts.length && this.starts[0]! < now - 10 * 60 * 1000) this.starts.shift();
    if (this.starts.length >= 20) return undefined;
    this.starts.push(now);
    const code = randomCode(8);
    const pairId = randomBytes(16).toString("base64url");
    const expires = now + PAIR_MS;
    this.pairs.set(pairId, { code, nonce, expires, consumed: false });
    return { pairId, code: displayCode(code), expiresAt: new Date(expires).toISOString() };
  }

  confirm(code: string): boolean {
    const wanted = normalizeCode(code);
    const now = this.now();
    for (const pairing of this.pairs.values()) {
      if (pairing.expires <= now || pairing.consumed) continue;
      if (pairing.code !== wanted) continue;
      if (!pairing.sessionToken) {
        pairing.sessionToken = randomBytes(32).toString("base64url");
        this.sessions.set(digest(pairing.sessionToken), { permanent: false });
      }
      return true;
    }
    return false;
  }

  poll(pairId: string, nonce: string): PairPoll {
    const pairing = this.pairs.get(pairId);
    if (!pairing || pairing.nonce !== nonce) return { status: "unknown" };
    if (pairing.expires <= this.now()) return { status: "expired" };
    if (!pairing.sessionToken) return { status: "pending", expiresAt: new Date(pairing.expires).toISOString() };
    if (pairing.consumed || !pairing.sessionToken) return { status: "expired" };
    pairing.consumed = true;
    const sessionToken = pairing.sessionToken;
    this.pairs.delete(pairId);
    return { status: "approved", sessionToken };
  }
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function randomCode(length: number): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i += 1) out += ALPHABET[bytes[i]! % ALPHABET.length];
  return out;
}
