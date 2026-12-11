export const VITE_PORT = 5173;
export const BRIDGE_PORT = 8787;

export function parseDeviceArgs(argv) {
  let host;
  let noQr = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--no-qr") {
      noQr = true;
      continue;
    }
    if (arg === "--host") {
      host = argv[index + 1];
      if (!host) throw new Error("--host needs an IPv4 address");
      index += 1;
      continue;
    }
    if (arg.startsWith("--host=")) {
      host = arg.slice("--host=".length);
      continue;
    }
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(arg)) {
      host = arg;
      continue;
    }
    throw new Error(`Unknown argument ${arg}. Use --host <ipv4> or --no-qr.`);
  }
  return { host, noQr };
}

export function deviceUrls(host, bridgePort = BRIDGE_PORT, vitePort = VITE_PORT) {
  const bridgeOrigin = `http://${host}:${bridgePort}`;
  // Leave the bridge URL unencoded. cmd.exe on Windows treats %3A as a variable.
  const appUrl = `http://${host}:${vitePort}/?bridge=${bridgeOrigin}`;
  return { bridgeOrigin, appUrl };
}

export function qrCommand(appUrl, platform = process.platform) {
  const quoted = platform === "win32" ? `"${appUrl.replace(/"/g, '\\"')}"` : `'${appUrl.replace(/'/g, `'\\''`)}'`;
  return `npx --yes @evenrealities/evenhub-cli@latest qr --url ${quoted}`;
}
