import type { GrayImage } from "@orrery-vision/shared";

/** Even's app takes an image file, so the pixels go through a canvas on the phone. */
export async function toPng(image: GrayImage): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas on this phone.");
  const pixels = context.createImageData(image.width, image.height);
  image.data.forEach((gray, index) => pixels.data.set([gray, gray, gray, 255], index * 4));
  context.putImageData(pixels, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The picture could not be made.");
  return new Uint8Array(await blob.arrayBuffer());
}
