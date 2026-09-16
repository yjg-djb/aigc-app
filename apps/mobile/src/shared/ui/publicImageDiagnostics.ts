export type PublicImageSample = Readonly<{
  result: "loaded" | "failed" | "timeout";
  failure: "network" | "decode" | "unknown" | null;
  width: number; height: number; elapsedMs: number;
  usage: "original" | "thumbnail";
}>;

// In-memory, bounded diagnostics only. No URLs, image titles, account IDs,
// provider error text, persistence or automatic upload.
const samples: PublicImageSample[] = [];
export function recordPublicImageSample(sample: PublicImageSample): void {
  samples.push(Object.freeze({ ...sample }));
  if (samples.length > 24) samples.shift();
}
export function readPublicImageSamples(): readonly PublicImageSample[] { return [...samples]; }
export function classifyPublicImageFailure(error: string): PublicImageSample["failure"] {
  if (/decode|corrupt|unsupported.*(?:image|format)/iu.test(error)) return "decode";
  if (/network|connect|timed?\s*out|http|host|offline|internet/iu.test(error)) return "network";
  return "unknown";
}
