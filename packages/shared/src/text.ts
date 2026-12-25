/** Glasses text helpers. The firmware font has no emoji and drops unknown glyphs. */

const EMOJI =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{E0020}-\u{E007F}]/gu;

export function glassesText(value: string): string {
  return value
    .replace(EMOJI, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n/g, "\n");
}

export function oneLine(value: string): string {
  return glassesText(value).replace(/\s+/g, " ").trim();
}

/** Clamp by Unicode code points. The suffix is ASCII so the firmware font can draw it. */
export function clampChars(value: string, max: number): string {
  const clean = glassesText(value);
  const chars = Array.from(clean);
  if (chars.length <= max) return clean;
  if (max <= 3) return chars.slice(0, max).join("");
  return chars.slice(0, max - 3).join("") + "...";
}

export function formatElapsed(ms: number, mode: "coarse" | "fine"): string {
  const safe = Number.isFinite(ms) ? Math.max(0, Math.floor(ms)) : 0;
  const seconds = Math.floor(safe / 1000);
  if (mode === "coarse") {
    if (seconds < 60) return "<1m";
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 48) return `${hours}h`;
    return `${Math.floor(hours / 24)}d`;
  }
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}
