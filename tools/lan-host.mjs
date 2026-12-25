const OCTET = /^(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;

export function isIPv4(value) {
  const parts = value.split(".");
  return parts.length === 4 && parts.every((part) => OCTET.test(part));
}

function isPrivate(address) {
  if (address.startsWith("10.") || address.startsWith("192.168.")) return true;
  const second = Number(address.split(".")[1]);
  return address.startsWith("172.") && second >= 16 && second <= 31;
}

/** Non-internal IPv4 addresses from `os.networkInterfaces()`. Link-local is skipped. */
export function listLanIPv4(interfaces) {
  const found = [];
  for (const entries of Object.values(interfaces ?? {})) {
    for (const entry of entries ?? []) {
      const family = entry.family;
      if (family !== "IPv4" && family !== 4) continue;
      if (entry.internal) continue;
      const address = entry.address ?? "";
      if (!isIPv4(address) || address.startsWith("169.254.")) continue;
      found.push(address);
    }
  }
  return [...new Set(found)];
}

/**
 * Prefer an explicit address. Otherwise the first private LAN address, then
 * any other non-internal IPv4.
 */
export function chooseLanHost(addresses, preferred) {
  const wanted = preferred?.trim();
  if (wanted) {
    if (!isIPv4(wanted)) throw new Error(`Expected an IPv4 address, got ${wanted}`);
    return wanted;
  }
  const privateAddress = addresses.find(isPrivate);
  const host = privateAddress ?? addresses[0];
  if (!host) throw new Error("No LAN IPv4 address. Set DEV_HOST or pass --host.");
  return host;
}
