import { expect, it } from "vitest";
import { normalizePublicAssetUrl } from "../../apps/mobile/src/shared/api/publicAssetUrl.ts";
it("uses verified same-origin mobile derivatives without rewriting arbitrary products or external images", () => {
  const origin = "https://staging.fcztcx.com", path = "/mobile-candidate/static/experience-catalog-v1/tshirt-02.png";
  expect(normalizePublicAssetUrl(path, origin)).toBe(`${origin}${path.replace(".png", ".mobile-v1.jpg")}`);
  expect(normalizePublicAssetUrl(`https://other.test${path}`, origin)).toBe(`https://other.test${path}`);
  expect(normalizePublicAssetUrl("/mobile-candidate/static/experience-catalog-v1/tshirt-06.png", origin)).toBe(`${origin}/mobile-candidate/static/experience-catalog-v1/tshirt-06.png`);
  expect(normalizePublicAssetUrl("/original.png", origin)).toBe(`${origin}/original.png`);
});
