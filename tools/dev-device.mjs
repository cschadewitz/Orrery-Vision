import { networkInterfaces } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deviceUrls, parseDeviceArgs, qrCommand, VITE_PORT } from "./device-plan.mjs";
import { envFromFile, portFrom } from "./dotenv.mjs";
import { chooseLanHost, listLanIPv4 } from "./lan-host.mjs";
import { spawnCommand, spawnPnpm, stopChild } from "./pnpm-spawn.mjs";
import { writeBridgeOrigin } from "./whitelist.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let args;
let env;
let addresses;
let host;
let bridgePort;
let bridgeOrigin;
let appUrl;
let command;
try {
  args = parseDeviceArgs(process.argv.slice(2));
  env = envFromFile(resolve(root, ".env"));
  addresses = listLanIPv4(networkInterfaces());
  host = chooseLanHost(addresses, args.host ?? env.DEV_HOST);
  bridgePort = portFrom(env.BRIDGE_PORT, 8787, "BRIDGE_PORT");
  ({ bridgeOrigin, appUrl } = deviceUrls(host, bridgePort, VITE_PORT));
  command = qrCommand(appUrl);
  const written = writeBridgeOrigin(resolve(root, "apps/glasses/app.json"), bridgeOrigin);
  console.log(`Whitelist ${written.changed ? "updated" : "already had"} ${bridgeOrigin}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

if (addresses.length > 1 && !args.host && !env.DEV_HOST) {
  console.log(`LAN addresses: ${addresses.join(", ")}`);
  console.log(`Using ${host}. Set DEV_HOST or pass --host to pick another.`);
}
console.log(`Bridge  ${bridgeOrigin}  (listening on 0.0.0.0:${bridgePort})`);
console.log(`Plugin  ${appUrl}`);
console.log(`QR command: ${command}`);
if (process.platform === "win32") {
  console.log("Windows Firewall must allow inbound TCP 5173 and 8787. See the README.");
}

const childEnv = {
  ...env,
  BRIDGE_HOST: "0.0.0.0",
  BRIDGE_PORT: String(bridgePort),
};
const children = [
  spawnPnpm(["--filter", "@orrery-vision/bridge", "dev"], { cwd: root, env: childEnv }),
  spawnPnpm(["--filter", "@orrery-vision/glasses", "dev"], {
    cwd: root,
    env: { ...childEnv, VITE_BRIDGE_URL: bridgeOrigin },
  }),
];

const extras = [];
if (!args.noQr) {
  const qr = spawnCommand("npx", ["--yes", "@evenrealities/evenhub-cli@latest", "qr", "--url", appUrl], {
    cwd: root,
    env: childEnv,
  });
  extras.push(qr);
  qr.on("error", (error) => {
    console.error(error instanceof Error ? error.message : error);
    console.error(`QR tool did not start. Run: ${command}`);
  });
  qr.on("exit", (code) => {
    if (code && code !== 0) console.error(`QR tool exited ${code}. The servers are still running. Run: ${command}`);
  });
}

let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  for (const child of [...children, ...extras]) stopChild(child);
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
