import { expect, it } from "vitest";
import { classifyPublicImageFailure, readPublicImageSamples, recordPublicImageSample } from "../../apps/mobile/src/shared/ui/publicImageDiagnostics.ts";

it("bounds diagnostics and exposes snapshots without URLs or upstream errors", () => {
  for (let index = 0; index < 40; index++) recordPublicImageSample({ result: "loaded", failure: null, width: 390, height: 640, elapsedMs: index, usage: "original" });
  const snapshot = readPublicImageSamples();
  expect(snapshot).toHaveLength(24);
  expect(snapshot[0]?.elapsedMs).toBe(16);
  expect(Object.keys(snapshot[0]!).sort()).toEqual(["elapsedMs", "failure", "height", "result", "usage", "width"]);
  recordPublicImageSample({ result: "failed", failure: "unknown", width: 390, height: 640, elapsedMs: 100, usage: "original" });
  expect(snapshot.at(-1)?.result).toBe("loaded");
});
it("distinguishes reported network and decoding failures without pretending unknown errors have a proven cause", () => {
  expect(classifyPublicImageFailure("Network connection lost https://private.invalid?token=secret")).toBe("network");
  expect(classifyPublicImageFailure("Could not decode image bytes")).toBe("decode");
  expect(classifyPublicImageFailure("unspecified native failure")).toBe("unknown");
});
