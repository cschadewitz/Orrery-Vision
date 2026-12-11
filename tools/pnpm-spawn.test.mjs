import { describe, expect, it } from "vitest";
import { commandInvocation, pnpmInvocation } from "./pnpm-spawn.mjs";

describe("pnpm spawn", () => {
  it("runs pnpm through cmd.exe on Windows and directly elsewhere", () => {
    expect(pnpmInvocation("win32")).toEqual({ command: "pnpm", shell: true });
    expect(pnpmInvocation("linux")).toEqual({ command: "pnpm", shell: false });
    expect(pnpmInvocation("darwin")).toEqual({ command: "pnpm", shell: false });
    expect(commandInvocation("npx", "win32").shell).toBe(true);
    expect(commandInvocation("npx", "linux").shell).toBe(false);
  });
});
