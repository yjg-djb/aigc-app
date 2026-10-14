// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_IMAGE_FALLBACK_EDGE, PRODUCT_IMAGE_MAX_EDGE, PRODUCT_IMAGE_TARGET_BYTES, prepareProductImage } from "../../src/app/features/catalog/productImagePreparation";

const file = (bytes: number, type = "image/jpeg", name = "photo.jpeg") => new File([new Uint8Array(bytes)], name, { type });

function stubImage(width: number, height: number, encodedSizes: number[]) {
  const drawn: number[][] = [], qualities: number[] = [];
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width, height, close: vi.fn() })));
  const context = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn((_: unknown, x: number, y: number, w: number, h: number) => drawn.push([w, h])) };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (callback, type, quality) {
    qualities.push(Number(quality)); const size = encodedSizes[Math.min(qualities.length - 1, encodedSizes.length - 1)]!;
    callback(new Blob([new Uint8Array(size)], { type: String(type) }));
  });
  return { drawn, qualities, context };
}

describe("product image preparation before upload", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("downscales a large phone photo to the max edge and steps quality down until it fits", async () => {
    const s = stubImage(4032, 3024, [2_400_000, 1_700_000, 690_000]);
    const result = await prepareProductImage(file(5_000_000));
    expect(s.drawn).toEqual([[PRODUCT_IMAGE_MAX_EDGE, 1536]]);
    expect(s.qualities).toEqual([0.86, 0.78, 0.7]);
    expect(result.size).toBeLessThanOrEqual(PRODUCT_IMAGE_TARGET_BYTES); expect(result.type).toBe("image/jpeg"); expect(result.name).toBe("photo.jpg");
    expect(s.context.fillRect).toHaveBeenCalled(); // JPEG gets an opaque background.
  });

  it("stays under the 1 MiB base64 JSON body limit", () => {
    expect(Math.ceil(PRODUCT_IMAGE_TARGET_BYTES / 3) * 4 + 4096).toBeLessThan(1024 * 1024);
  });

  it("takes a smaller second pass when the lowest quality at the max edge is still too large", async () => {
    const s = stubImage(4032, 3024, [1_500_000, 1_300_000, 1_100_000, 900_000, 650_000]);
    const result = await prepareProductImage(file(5_000_000));
    expect(s.drawn).toEqual([[PRODUCT_IMAGE_MAX_EDGE, 1536], [PRODUCT_IMAGE_FALLBACK_EDGE, 1200]]);
    expect(s.qualities).toEqual([0.86, 0.78, 0.7, 0.62, 0.86]);
    expect(result.size).toBe(650_000);
  });

  it("keeps an already small image untouched", async () => {
    stubImage(1200, 1200, [10]);
    const original = file(400_000);
    expect(await prepareProductImage(original)).toBe(original);
  });

  it("keeps transparency-capable images as WebP and never returns a larger file", async () => {
    stubImage(3000, 3000, [900_000]);
    const png = await prepareProductImage(file(3_000_000, "image/png", "logo.png"));
    expect([png.type, png.name]).toEqual(["image/webp", "logo.webp"]);
    stubImage(3000, 3000, [4_000_000]);
    const original = file(2_000_000);
    expect(await prepareProductImage(original)).toBe(original);
  });

  it("falls back to the original when the browser cannot decode images", async () => {
    vi.stubGlobal("createImageBitmap", undefined);
    const original = file(5_000_000);
    expect(await prepareProductImage(original)).toBe(original);
  });
});
