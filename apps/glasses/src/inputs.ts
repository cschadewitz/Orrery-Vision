import { createKeypad, toInput, type Input, type InputEventLike, type Keypad } from "@orrery-vision/shared";

export interface InputSources {
  hub: { onEvenHubEvent(callback: (event: InputEventLike) => void): () => void };
  /** The phone page. A Bluetooth keypad types into it. */
  page: Pick<Window, "addEventListener" | "removeEventListener">;
  now?: () => number;
  keypad?: Keypad;
}

/** Listen to every input device and report plain actions. Returns a function that stops listening. */
export function attachInputs(sources: InputSources, onInput: (input: Input) => void): () => void {
  const { hub, page, now = () => Date.now(), keypad = createKeypad() } = sources;
  const send = (input: Input | null) => {
    if (input) onInput(input);
  };

  const keydown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
    send(keypad.down(event.key, event.repeat, now()));
  };
  const keyup = (event: KeyboardEvent) => send(keypad.up(event.key, now()));
  const blur = () => send(keypad.reset(now()));

  const detachHub = hub.onEvenHubEvent((event) => send(toInput(event, now())));
  page.addEventListener("keydown", keydown);
  page.addEventListener("keyup", keyup);
  page.addEventListener("blur", blur);
  return () => {
    detachHub();
    page.removeEventListener("keydown", keydown);
    page.removeEventListener("keyup", keyup);
    page.removeEventListener("blur", blur);
  };
}

/** Letters typed into a field on the phone page are text, not commands. */
function isTyping(target: EventTarget | null): boolean {
  const element = target as { tagName?: string; isContentEditable?: boolean } | null;
  return element?.isContentEditable === true || ["INPUT", "TEXTAREA", "SELECT"].includes(element?.tagName ?? "");
}
