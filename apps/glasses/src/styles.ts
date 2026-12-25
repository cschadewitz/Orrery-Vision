import { MOOT_DIRECTIONS, ORRERY_LABELS, readStyles, type Styles } from "@orrery-vision/shared";
import type { KeyValue } from "./storage.js";

const ORRERY_KEY = "ov.orreryStyle";
const MOOT_KEY = "ov.mootStyle";

/** An address like `?orrery=board&moot=mailbox` wins, then the last choice on this phone. */
export async function loadStyles(storage: KeyValue, search: string): Promise<Styles> {
  const params = new URLSearchParams(search);
  const stored = readStyles(await storage.get(ORRERY_KEY), await storage.get(MOOT_KEY));
  return readStyles(params.get("orrery"), params.get("moot"), stored);
}

export async function saveStyles(storage: KeyValue, styles: Styles): Promise<void> {
  await storage.set(ORRERY_KEY, styles.orrery);
  await storage.set(MOOT_KEY, styles.moot);
}

/** The same choice on the phone page. Returns a function that shows the current one. */
export function mountStylePicker(root: HTMLElement, onPick: (styles: Partial<Styles>) => void): (styles: Styles) => void {
  const orrery = picker("Orrery", ORRERY_LABELS, (id) => onPick({ orrery: id }));
  const moot = picker("Moot", MOOT_DIRECTIONS, (id) => onPick({ moot: id }));
  root.append(orrery.label);
  if (MOOT_DIRECTIONS.length > 0) root.append(moot.label);
  return (styles) => {
    orrery.select.value = styles.orrery;
    moot.select.value = styles.moot;
  };
}

function picker<T extends string>(name: string, entries: readonly { id: T; label: string }[], onPick: (id: T) => void) {
  const label = document.createElement("label");
  const select = document.createElement("select");
  for (const entry of entries) select.add(new Option(entry.label, entry.id));
  select.addEventListener("change", () => {
    const entry = entries.find((item) => item.id === select.value);
    if (entry) onPick(entry.id);
    // Leave the field, or the next key from a keypad would go to it.
    select.blur();
  });
  label.append(`${name} `, select);
  return { label, select };
}
