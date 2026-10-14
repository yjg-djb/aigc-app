/** Product images are sent as base64 JSON (+33%), so phone photos are downscaled before upload to stay well inside gateway limits. */
export const PRODUCT_IMAGE_TARGET_BYTES = 1.5 * 1024 * 1024;
export const PRODUCT_IMAGE_MAX_EDGE = 2560;
const QUALITIES = [0.86, 0.78, 0.7, 0.62] as const;

interface Decoded { readonly width: number; readonly height: number; draw(context: CanvasRenderingContext2D, width: number, height: number): void; close(): void; }

async function decode(file: File): Promise<Decoded | null> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
  try {
    const bitmap = await createImageBitmap(file);
    return { width: bitmap.width, height: bitmap.height, draw: (context, width, height) => context.drawImage(bitmap, 0, 0, width, height), close: () => bitmap.close() };
  } catch { return null; }
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise(resolve => canvas.toBlob(blob => resolve(blob), type, quality));
}

/** Returns the original file when it is already small enough, otherwise a downscaled JPEG/WebP; never upsizes. */
export async function prepareProductImage(file: File): Promise<File> {
  const image = await decode(file);
  if (!image) return file; // No decoder (older browser/test DOM): the server still validates size and type.
  try {
    const scale = Math.min(1, PRODUCT_IMAGE_MAX_EDGE / Math.max(image.width, image.height));
    if (scale === 1 && file.size <= PRODUCT_IMAGE_TARGET_BYTES) return file;
    const width = Math.max(1, Math.round(image.width * scale)), height = Math.max(1, Math.round(image.height * scale));
    const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
    const context = canvas.getContext("2d"); if (!context) return file;
    // PNG/WebP may carry transparency, which JPEG would turn black; keep those as WebP.
    const type = file.type === "image/jpeg" ? "image/jpeg" : "image/webp";
    if (type === "image/jpeg") { context.fillStyle = "#ffffff"; context.fillRect(0, 0, width, height); }
    image.draw(context, width, height);
    let best: Blob | null = null;
    for (const quality of QUALITIES) {
      const blob = await encode(canvas, type, quality);
      if (!blob || blob.type !== type) break; // Encoder unavailable for this type: fall back to the original.
      best = blob; if (blob.size <= PRODUCT_IMAGE_TARGET_BYTES) break;
    }
    if (!best || best.size >= file.size) return file;
    const name = file.name.replace(/\.[^.]+$/u, "") + (type === "image/jpeg" ? ".jpg" : ".webp");
    return new File([best], name, { type, lastModified: file.lastModified });
  } finally { image.close(); }
}
