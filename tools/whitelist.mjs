import { readFileSync, writeFileSync } from "node:fs";

const LOCAL = ["http://127.0.0.1:8787", "http://localhost:8787"];

export function parseOrigin(input) {
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error("That is not an origin URL.");
  }
  if (parsed.origin !== input.replace(/\/$/, "")) {
    throw new Error(`Use the origin only, for example ${parsed.origin}`);
  }
  return parsed.origin;
}

/** Keep localhost, keep origins already listed, and add this one. */
export function withBridgeOrigin(whitelist, origin) {
  const current = Array.isArray(whitelist) ? whitelist.filter((item) => typeof item === "string") : [];
  return [...new Set([...LOCAL, ...current, origin])];
}

export function applyBridgeOrigin(manifest, origin) {
  const network = manifest.permissions?.find((permission) => permission.name === "network");
  if (!network) throw new Error("app.json has no network permission.");
  const next = withBridgeOrigin(network.whitelist, origin);
  const changed = JSON.stringify(network.whitelist) !== JSON.stringify(next);
  network.whitelist = next;
  return changed;
}

export function writeBridgeOrigin(path, origin) {
  const parsed = parseOrigin(origin);
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  const changed = applyBridgeOrigin(manifest, parsed);
  if (changed) writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n");
  const network = manifest.permissions.find((permission) => permission.name === "network");
  return { origin: parsed, whitelist: network.whitelist, changed };
}
