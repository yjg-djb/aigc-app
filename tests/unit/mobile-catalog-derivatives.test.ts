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

const formalOrigin = "https://api.fcztcx.com";
it("keeps legacy relative public videos and covers reachable when the API moves", () => {
  for (const value of [path, "/mobile-candidate/static/product-videos-20261030-v1/ski-01.mp4",
    "/mobile-candidate/static/product-videos-20261030-v1/ski-01.jpg",
    "/mobile-candidate/static/wardrobe-v1/creator-zdy-avatar.webp",
    "/mobile-candidate/static/wardrobe-v1/ski-lava-ridge.webp"]) {
    expect(normalizePublicAssetUrl(value, formalOrigin)).toBe(`${origin}${value}`);
    expect(normalizePublicAssetUrl(value, origin)).toBe(`${origin}${value}`);
    expect(normalizePublicAssetUrl(value, "https://other.test")).toBe(`https://other.test${value}`);
  }
});
it("does not remap private routes, unrelated assets or lookalike namespaces", () => {
  for (const value of ["/api/ai/generations/private/content", "/api/ai/private-results/ref/content",
    "/mobile-candidate/app-api/api/ai/private-results/ref/content", "/original.png",
    "/mobile-candidate/static-other/file.jpg", "/mobile-candidate/static",
    "/mobile-candidate/static/../../../api/ai/private-results/ref/content",
    "/mobile-candidate/static/%2e%2e/%2e%2e/api/private/content"]) {
    expect(normalizePublicAssetUrl(value, formalOrigin)).toBe(new URL(value, formalOrigin).toString());
  }
  for (const otherOrigin of ["http://api.fcztcx.com", "https://api.fcztcx.com:444", "https://api.fcztcx.com.evil.test"]) {
    if (otherOrigin.startsWith("http:")) expect(() => normalizePublicAssetUrl(path, otherOrigin)).toThrow();
    else expect(normalizePublicAssetUrl(path, otherOrigin)).toBe(`${otherOrigin}${path}`);
  }
});
it("preserves absolute URLs and signatures regardless of the new API origin", () => {
  for (const host of [origin, formalOrigin, "https://other.test"]) {
    for (const suffix of ["", "?signature=a%2Bb%2Fc&expires=123", "#image"]) {
      const value = `${host}${path}${suffix}`;
      expect(normalizePublicAssetUrl(value, formalOrigin)).toBe(value);
      if (suffix) expect(publicImageForDisplay(value, formalOrigin, "thumbnail", 300, 300)).toBe(value);
    }
  }
  expect(() => normalizePublicAssetUrl(`//other.test${path}`, formalOrigin)).toThrow();
  expect(() => normalizePublicAssetUrl(path, null)).toThrow();
});
it("preserves only verified legacy experience-image derivatives on the new API", () => {
  const uri = normalizePublicAssetUrl(path, formalOrigin)!;
  expect(publicImageForDisplay(uri, formalOrigin, "thumbnail", 300, 300)).toBe(uri.replace(".png", ".mobile-v1.jpg"));
  expect(publicImageForDisplay(uri, formalOrigin, "display", 1200, 1200)).toBe(uri.replace(".png", ".display-v1.jpg"));
  expect(publicImageForDisplay(uri, formalOrigin, "original", 300, 300)).toBe(uri);
  for (const value of [`https://other.test${path}`, `${origin}/mobile-candidate/static/experience-catalog-v1/tshirt-06.png`,
    `${origin}/mobile-candidate/static/product-videos-20261030-v1/ski-01.jpg`, `${origin}/api/ai/private-results/ref/content`]) {
    expect(publicImageForDisplay(value, formalOrigin, "thumbnail", 300, 300)).toBe(value);
  }
  expect(publicImageForDisplay(uri, "https://other.test", "thumbnail", 300, 300)).toBe(uri);
});
