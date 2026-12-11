import { loadDefaultEnv } from "./config.js";

loadDefaultEnv();
const code = process.argv.slice(2).join(" ").trim();
if (!code) {
  console.error("Usage: pnpm pair CODE");
  process.exit(1);
}

const port = process.env.BRIDGE_PORT?.trim() || "8787";
const host = "127.0.0.1";
const response = await fetch(`http://${host}:${port}/v1/pair/confirm`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ code }),
});
const body = (await response.json()) as { ok?: boolean; error?: string };
if (!response.ok || !body.ok) {
  console.error(body.error ?? `pairing failed (${response.status})`);
  process.exit(1);
}
console.log("Paired. The glasses will pick up the session on their next poll.");
