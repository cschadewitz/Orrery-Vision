import { spawn } from "node:child_process";

/**
 * `spawn("pnpm")` is ENOENT on Windows: the shim on PATH is `pnpm.cmd`, and
 * Node will not run a `.cmd` unless it goes through `cmd.exe`. macOS and Linux
 * keep a direct spawn so signals still reach pnpm.
 */
export function commandInvocation(command, platform = process.platform) {
  return { command, shell: platform === "win32" };
}

export function pnpmInvocation(platform = process.platform) {
  return commandInvocation("pnpm", platform);
}

export function spawnCommand(command, args, options = {}) {
  const invocation = commandInvocation(command, options.platform);
  return spawn(invocation.command, args, {
    cwd: options.cwd,
    stdio: options.stdio ?? "inherit",
    env: options.env ?? process.env,
    shell: invocation.shell,
    windowsHide: true,
  });
}

export function spawnPnpm(args, options = {}) {
  return spawnCommand("pnpm", args, options);
}

/** Stop a spawned pnpm, including the Vite and bridge processes it started. */
export function stopChild(child, platform = process.platform) {
  if (child.pid == null || child.exitCode != null) return;
  if (platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true });
    return;
  }
  child.kill("SIGINT");
}
