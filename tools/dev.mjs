import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnPnpm, stopChild } from "./pnpm-spawn.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const children = [
  spawnPnpm(["--filter", "@orrery-vision/bridge", "dev"], { cwd: root }),
  spawnPnpm(["--filter", "@orrery-vision/glasses", "dev"], { cwd: root }),
];

let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  for (const child of children) stopChild(child);
};

process.on("SIGINT", stop);
process.on("SIGTERM", stop);

for (const child of children) {
  child.on("error", (error) => {
    console.error(error instanceof Error ? error.message : error);
    stop();
    process.exit(1);
  });
  child.on("exit", (code) => {
    if (stopping) return;
    if (code && code !== 0) {
      stop();
      process.exit(code);
    }
  });
}
