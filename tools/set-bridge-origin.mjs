import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeBridgeOrigin } from "./whitelist.mjs";

const origin = process.argv[2];
if (!origin) {
  console.error("Usage: node tools/set-bridge-origin.mjs http://your-machine:8787");
  process.exit(1);
}

try {
  const path = resolve(dirname(fileURLToPath(import.meta.url)), "../apps/glasses/app.json");
  const written = writeBridgeOrigin(path, origin);
  console.log(`Whitelist is now ${written.whitelist.join(", ")}`);
  console.log("Repack the glasses app after this change. The Even app reads the whitelist from the package.");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
