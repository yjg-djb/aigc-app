import { expect, it } from "vitest";
import { normalizePublicAssetUrl, publicImageForDisplay } from "../../apps/mobile/src/shared/api/publicAssetUrl.ts";
const origin = "https://staging.fcztcx.com", path = "/mobile-candidate/static/experience-catalog-v1/tshirt-02.png";
it("preserves original URLs in catalog, feed, detail and AI inputs", () => {
  expect(normalizePublicAssetUrl(path, origin)).toBe(`${origin}${path}`);
  expect(normalizePublicAssetUrl(`https://other.test${path}`, origin)).toBe(`https://other.test${path}`);
  expect(normalizePublicAssetUrl("/mobile-candidate/static/experience-catalog-v1/tshirt-06.png", origin)).toBe(`${origin}/mobile-candidate/static/experience-catalog-v1/tshirt-06.png`);
  expect(normalizePublicAssetUrl("/original.png", origin)).toBe(`${origin}/original.png`);
});
it("selects a verified derivative only for an explicitly small display, accounting for screen density", () => {
  const uri = `${origin}${path}`;
  expect(publicImageForDisplay(uri, origin, "thumbnail", 264, 300)).toBe(uri.replace(".png", ".mobile-v1.jpg"));
  expect(publicImageForDisplay(uri, origin, "original", 264, 300)).toBe(uri);
  // Larger than the mobile derivative: the same-resolution display derivative (live and verified 2026-10-17).
  expect(publicImageForDisplay(uri, origin, "thumbnail", 1170, 1170)).toBe(uri.replace(".png", ".display-v1.jpg"));
  expect(publicImageForDisplay(uri, origin, "thumbnail", 0, 0)).toBe(uri);
});
it("never invents derivatives for unsigned-host, signed, fragment, or unknown images", () => {
  for (const uri of [`https://other.test${path}`, `${origin}${path}?signature=synthetic`, `${origin}${path}#image`, `${origin}/original.png`]) {
    expect(publicImageForDisplay(uri, origin, "thumbnail", 300, 300)).toBe(uri);
  }
});
