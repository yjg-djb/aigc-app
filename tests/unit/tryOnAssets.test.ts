import { existsSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  TRY_ON_MODEL_OPTIONS,
  TRY_ON_PRODUCT_CATALOG,
} from "../../src/app/data/tryOnAssets";
import { FASHION_COLLECTION_PRODUCTS } from "../../src/app/data/fashionCollection";

describe("try-on media catalog", () => {
  it("only references local media files that exist in public", () => {
    const mediaPaths = [
      ...TRY_ON_MODEL_OPTIONS.map((model) => model.img),
      ...TRY_ON_PRODUCT_CATALOG.map((product) => product.img),
      ...FASHION_COLLECTION_PRODUCTS.map((product) => product.img),
    ];

    const missingMedia = mediaPaths.filter((mediaPath) => {
      if (!mediaPath.startsWith("/")) return true;
      return !existsSync(path.join(process.cwd(), "public", mediaPath.slice(1)));
    });

    expect(missingMedia).toEqual([]);
  });

  it("keeps the optimized try-on and fashion catalogs on WebP assets", () => {
    const mediaPaths = [
      ...TRY_ON_MODEL_OPTIONS.map((model) => model.img),
      ...TRY_ON_PRODUCT_CATALOG.map((product) => product.img),
      ...FASHION_COLLECTION_PRODUCTS.map((product) => product.img),
    ];

    expect(mediaPaths.every((mediaPath) => mediaPath.endsWith(".webp"))).toBe(true);
  });
});
