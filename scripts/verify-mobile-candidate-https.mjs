import { readFile } from "node:fs/promises";
import { parsePreflightTarget, publicPreflightError, runMobileCandidatePreflight } from "./mobile-candidate-preflight.ts";

// Preview is the default. Network access needs an explicit --run and never inherits an EAS target.
try {
  const args = process.argv.slice(2);
  if (args.length < 1 || args.length > 2 || args[0].startsWith("--") || args.length === 2 && args[1] !== "--run") {
    throw Error("Use: node scripts/verify-mobile-candidate-https.mjs <public-target.json> [--run]");
  }
  const raw = await readFile(args[0], "utf8");
  if (Buffer.byteLength(raw) > 8192) throw Error("Target input too large");
  const target = parsePreflightTarget(JSON.parse(raw));
  const result = args[1] === "--run" ? await runMobileCandidatePreflight(target)
    : { status: "preview", target, networkRequests: 0, deploymentReady: false };
  console.log(JSON.stringify(result, null, 2));
  if (result.status === "blocked") process.exitCode = 1;
} catch (error) {
  console.error(JSON.stringify(publicPreflightError(error)));
  process.exitCode = 1;
}
