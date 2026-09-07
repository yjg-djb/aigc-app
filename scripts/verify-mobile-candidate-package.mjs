import { randomBytes } from "node:crypto";
import { createMobileCandidatePackage } from "./mobile-candidate-package.ts";

const args = process.argv.slice(2);
if (args.length > 1 || args.length === 1 && args[0] !== "--run") {
  console.error(JSON.stringify({ status: "blocked", code: "CANDIDATE_ARGUMENTS_INVALID" })); process.exitCode = 1;
} else if (!args.length) {
  const pack = createMobileCandidatePackage(randomBytes(16).toString("hex"));
  console.log(JSON.stringify({ status: "preview", ...pack, networkRequests: 0 }, null, 2));
} else {
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort()); process.once("SIGTERM", () => controller.abort());
  try {
    const { verifyMobileCandidatePackage } = await import("./mobile-candidate-package-runner.ts");
    const report = await verifyMobileCandidatePackage(process.cwd(), controller.signal, phase => console.log(JSON.stringify({ phase })));
    console.log(JSON.stringify(report, null, 2)); if (report.status !== "passed") process.exitCode = 1;
  } catch {
    console.error(JSON.stringify({ status: "blocked", code: "CANDIDATE_PACKAGE_FAILED", deploymentReady: false })); process.exitCode = 1;
  }
}
