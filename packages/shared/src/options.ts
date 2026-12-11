import type { GateOptionView } from "./protocol.js";

/**
 * Standing grants are a separate Orrery field (`inputs.answer.always`), not an option id.
 * A client-preset token cannot set that field. Hide any choice whose id or label is an
 * "always" grant so the glasses cannot offer one.
 */
const ALWAYS = /(^|[^a-z0-9])always([^a-z0-9]|$)/i;

export function isAlwaysOption(option: { id: string; label: string }): boolean {
  return ALWAYS.test(option.id.replace(/[_-]+/g, " ")) || ALWAYS.test(option.label.replace(/[_-]+/g, " "));
}

export function visibleOptions(options: readonly GateOptionView[]): GateOptionView[] {
  return options.filter((option) => !isAlwaysOption(option));
}
