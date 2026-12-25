import { readFileSync } from "node:fs";

/** Values already in the environment win, matching the bridge loader. */
export function envFromFile(path, env = process.env) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return { ...env };
  }
  const merged = { ...env };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (env[key] !== undefined) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    merged[key] = value;
  }
  return merged;
}

export function portFrom(value, fallback, name) {
  const raw = value?.trim() || String(fallback);
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name} must be a port, got ${raw}`);
  }
  return port;
}
