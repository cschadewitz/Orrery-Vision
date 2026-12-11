import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyBridgeOrigin, parseOrigin, withBridgeOrigin, writeBridgeOrigin } from "./whitelist.mjs";

const manifest = {
  permissions: [
    {
      name: "network",
      whitelist: ["http://127.0.0.1:8787", "http://localhost:8787", "https://bridge.example.ts.net"],
    },
  ],
};

describe("bridge whitelist", () => {
  it("adds an origin and keeps localhost and origins already listed", () => {
    const copy = structuredClone(manifest);
    expect(applyBridgeOrigin(copy, "http://192.168.1.20:8787")).toBe(true);
    expect(copy.permissions[0].whitelist).toEqual([
      "http://127.0.0.1:8787",
      "http://localhost:8787",
      "https://bridge.example.ts.net",
      "http://192.168.1.20:8787",
    ]);
    expect(applyBridgeOrigin(copy, "http://192.168.1.20:8787")).toBe(false);
    expect(withBridgeOrigin(undefined, "http://10.0.0.2:8787")).toContain("http://10.0.0.2:8787");
  });

  it("rejects a URL that is not an origin", () => {
    expect(() => parseOrigin("http://192.168.1.20:8787/v1")).toThrow(/origin only/);
  });

  it("writes the manifest only when the origin is new", () => {
    const dir = mkdtempSync(join(tmpdir(), "orrery-whitelist-"));
    const path = join(dir, "app.json");
    writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n");
    const first = writeBridgeOrigin(path, "http://192.168.1.20:8787");
    expect(first.changed).toBe(true);
    const text = readFileSync(path, "utf8");
    expect(JSON.parse(text).permissions[0].whitelist).toContain("http://192.168.1.20:8787");
    expect(writeBridgeOrigin(path, "http://192.168.1.20:8787/").changed).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(text);
  });
});
