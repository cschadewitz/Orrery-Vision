import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deviceUrls, parseDeviceArgs, qrCommand } from "./device-plan.mjs";
import { envFromFile, portFrom } from "./dotenv.mjs";

describe("device plan", () => {
  it("points the glasses app at the LAN bridge", () => {
    const urls = deviceUrls("192.168.1.20", 8787, 5173);
    expect(urls.bridgeOrigin).toBe("http://192.168.1.20:8787");
    expect(urls.appUrl).toBe("http://192.168.1.20:5173/?bridge=http://192.168.1.20:8787");
    expect(new URL(urls.appUrl).searchParams.get("bridge")).toBe(urls.bridgeOrigin);
  });

  it("quotes the QR command for the platform", () => {
    const url = deviceUrls("10.0.0.8").appUrl;
    expect(qrCommand(url, "win32")).toBe(`npx --yes @evenrealities/evenhub-cli@latest qr --url "${url}"`);
    expect(qrCommand(url, "linux")).toBe(`npx --yes @evenrealities/evenhub-cli@latest qr --url '${url}'`);
  });

  it("accepts a host and --no-qr", () => {
    expect(parseDeviceArgs(["--host", "10.0.0.8", "--no-qr"])).toEqual({ host: "10.0.0.8", noQr: true });
    expect(parseDeviceArgs(["192.168.1.9"])).toEqual({ host: "192.168.1.9", noQr: false });
    expect(() => parseDeviceArgs(["--weird"])).toThrow(/Unknown argument/);
  });

  it("lets the process environment override the env file", () => {
    const dir = mkdtempSync(join(tmpdir(), "orrery-env-"));
    const path = join(dir, ".env");
    writeFileSync(path, "BRIDGE_PORT=9000\nBRIDGE_HOST=127.0.0.1\n");
    const merged = envFromFile(path, { BRIDGE_PORT: "8787" });
    expect(merged.BRIDGE_PORT).toBe("8787");
    expect(merged.BRIDGE_HOST).toBe("127.0.0.1");
    expect(portFrom(merged.BRIDGE_PORT, 8787, "BRIDGE_PORT")).toBe(8787);
    expect(() => portFrom("nope", 8787, "BRIDGE_PORT")).toThrow(/port/);
  });
});
