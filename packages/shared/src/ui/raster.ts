import type { GrayImage } from "./screen.js";

/** A small gray canvas with soft edges. The glasses show 16 levels. */
export class Raster {
  readonly data: Float32Array;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Float32Array(width * height);
  }

  /** `width` 0 fills the disc, anything else draws a ring that thick. */
  circle(cx: number, cy: number, r: number, gray: number, width = 0): void {
    const reach = r + width / 2 + 1;
    this.each(cx - reach, cy - reach, cx + reach, cy + reach, gray, (x, y) => {
      const away = Math.hypot(x - cx, y - cy);
      return width === 0 ? r - away + 0.5 : width / 2 - Math.abs(away - r) + 0.5;
    });
  }

  line(x: number, from: number, to: number, gray: number): void {
    this.each(x - 1, from, x + 1, to, gray, (px) => 1 - Math.abs(px - x));
  }

  diamond(cx: number, cy: number, r: number, gray: number): void {
    this.each(cx - r - 1, cy - r - 1, cx + r + 1, cy + r + 1, gray, (x, y) => r - Math.abs(x - cx) - Math.abs(y - cy) + 0.5);
  }

  /** Cut into tiles, because one image container holds 288 by 144 at most. */
  tile(top: number, height: number): GrayImage {
    const data = new Uint8Array(this.width * height);
    let hash = 2166136261;
    for (let index = 0; index < data.length; index += 1) {
      const value = Math.round((this.data[top * this.width + index] ?? 0) / 17) * 17;
      data[index] = value;
      hash = Math.imul(hash ^ value, 16777619);
    }
    return { width: this.width, height, data, key: `${this.width}x${height}:${(hash >>> 0).toString(36)}` };
  }

  private each(x0: number, y0: number, x1: number, y1: number, gray: number, cover: (x: number, y: number) => number): void {
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(this.height - 1, Math.ceil(y1)); y += 1) {
      for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(this.width - 1, Math.ceil(x1)); x += 1) {
        const amount = Math.max(0, Math.min(1, cover(x, y)));
        if (amount === 0) continue;
        const at = y * this.width + x;
        this.data[at] = (this.data[at] ?? 0) * (1 - amount) + gray * amount;
      }
    }
  }
}
