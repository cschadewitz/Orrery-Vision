import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const children = [
  spawn("pnpm", ["--filter", "@orrery-vision/bridge", "dev"], { cwd: root, stdio: "inherit" }),
  spawn("pnpm", ["--filter", "@orrery-vision/glasses", "dev"], { cwd: root, stdio: "inherit" }),
];

const stop = () => {
  for (const child of children) child.kill("SIGINT");
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

for (const child of children) {
  child.on("exit", (code) => {
    if (code && code !== 0) {
      stop();
      process.exit(code);
    }
  });
}
