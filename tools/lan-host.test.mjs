import { describe, expect, it } from "vitest";
import { chooseLanHost, listLanIPv4 } from "./lan-host.mjs";

describe("LAN address", () => {
  it("skips loopback, IPv6, and link-local", () => {
    const addresses = listLanIPv4({
      lo: [{ family: "IPv4", internal: true, address: "127.0.0.1" }],
      eth: [
        { family: "IPv6", internal: false, address: "fe80::1" },
        { family: "IPv4", internal: false, address: "169.254.1.1" },
        { family: 4, internal: false, address: "192.168.1.20" },
      ],
    });
    expect(addresses).toEqual(["192.168.1.20"]);
  });

  it("prefers a private address and accepts an explicit host", () => {
    expect(chooseLanHost(["8.8.8.8", "10.1.2.3", "192.168.0.4"])).toBe("10.1.2.3");
    expect(chooseLanHost(["192.168.0.4"], "172.16.0.9")).toBe("172.16.0.9");
    expect(() => chooseLanHost([], "not-an-ip")).toThrow(/IPv4/);
    expect(() => chooseLanHost([])).toThrow(/DEV_HOST/);
  });
});
