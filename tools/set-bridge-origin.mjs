import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const origin = process.argv[2];
if (!origin) {
  console.error("Usage: node tools/set-bridge-origin.mjs http://your-machine:8787");
  process.exit(1);
}
let parsed;
try {
  parsed = new URL(origin);
} catch {
  console.error("That is not an origin URL.");
  process.exit(1);
}
if (parsed.origin !== origin.replace(/\/$/, "")) {
  console.error(`Use the origin only, for example ${parsed.origin}`);
  process.exit(1);
}

const path = resolve(dirname(fileURLToPath(import.meta.url)), "../apps/glasses/app.json");
const manifest = JSON.parse(readFileSync(path, "utf8"));
const network = manifest.permissions?.find((permission) => permission.name === "network");
if (!network) {
  console.error("app.json has no network permission.");
  process.exit(1);
}
const keep = ["http://127.0.0.1:8787", "http://localhost:8787"];
network.whitelist = [...new Set([...keep, parsed.origin])];
writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n");
console.log(`Whitelist is now ${network.whitelist.join(", ")}`);
console.log("Repack the glasses app after this change. The Even app reads the whitelist from the package.");
