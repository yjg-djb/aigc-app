import { realpath } from "node:fs/promises";
import { createPrivateCandidatePackage } from "./mobile-candidate-deployment-policy.ts";

const args = process.argv.slice(2);
if (!args.length) {
  console.log(JSON.stringify({ status: "preview", ...createPrivateCandidatePackage("0".repeat(32), "https://127.0.0.1:18443"),
    networkRequests: 0, requiredInput: "--python <absolute-existing-python-with-cryptography> --run", remoteDeploymentReady: false }, null, 2));
} else if (args.length !== 3 || args[0] !== "--python" || args[2] !== "--run") {
  console.error("CANDIDATE_DEPLOYMENT_ARGUMENTS_INVALID"); process.exitCode = 1;
} else {
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort()); process.once("SIGTERM", () => controller.abort());
  try {
    const { verifyMobileCandidateDeployment } = await import("./mobile-candidate-deployment-runner.ts");
    const report = await verifyMobileCandidateDeployment(await realpath(process.cwd()), args[1], controller.signal, phase => console.log(JSON.stringify({ phase })));
    console.log(JSON.stringify(report, null, 2)); if (report.status !== "passed") process.exitCode = 1;
  } catch { console.error("CANDIDATE_DEPLOYMENT_VERIFICATION_FAILED"); process.exitCode = 1; }
}
