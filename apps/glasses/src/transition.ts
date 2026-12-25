import {
  reverseFrames,
  riseFrames,
  runMotion,
  sweepFrames,
  textLineBudget,
  type MotionPhase,
  type MotionSettings,
  type PageModel,
} from "@orrery-vision/shared";
import { CANVAS_HEIGHT, layoutFor, PANEL_BORDER, PANEL_PAD, panelInnerWidth, rightPanelLayout, type LayoutBox } from "./layout.js";

export async function playTransition(options: {
  phase: MotionPhase;
  slide: "up" | "right";
  from: PageModel;
  to: PageModel;
  covered: PageModel | null;
  settings: MotionSettings;
  skipped: () => boolean;
  paint: (boxes: LayoutBox[], key: string) => Promise<void>;
}): Promise<void> {
  const forward = options.phase === "open";
  if (options.slide === "right") {
    const list = options.covered;
    if (!list?.listItems) return;
    const detail = forward ? options.to : options.from;
    const budget = textLineBudget(CANVAS_HEIGHT, PANEL_PAD, PANEL_BORDER);
    const frames = directed(sweepFrames(detail.text, panelInnerWidth(), options.settings.frames, budget), forward);
    const key = `right:${detail.rebuildKey}:${list.rebuildKey}`;
    await runMotion({
      frames,
      frameMs: options.settings.frameMs,
      skipped: options.skipped,
      paint: (frame) => options.paint(rightPanelLayout(list, frame), key),
    });
    return;
  }
  const detail = forward ? options.to : options.from;
  const base = layoutFor(detail);
  const rising = base.find((box) => box.capture && box.kind === "text");
  if (!rising) return;
  const budget = textLineBudget(rising.height, rising.padding ?? 0, rising.borderWidth ?? 0);
  const innerWidth = rising.width - 2 * ((rising.padding ?? 0) + (rising.borderWidth ?? 0));
  const frames = directed(riseFrames(detail.text, budget, options.settings.frames, innerWidth), forward);
  await runMotion({
    frames,
    frameMs: options.settings.frameMs,
    skipped: options.skipped,
    paint: (frame) => options.paint(withText(base, rising.name, frame), detail.rebuildKey),
  });
}

function directed(frames: string[], forward: boolean): string[] {
  return forward ? frames : reverseFrames(frames);
}

function withText(boxes: LayoutBox[], name: string, text: string): LayoutBox[] {
  return boxes.map((box) => (box.name === name ? { ...box, content: text } : box));
}
