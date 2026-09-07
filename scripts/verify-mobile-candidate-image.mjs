import { CANDIDATE_IMAGE_POLICY } from "./mobile-candidate-image-policy.ts";

const args = process.argv.slice(2);
if (!args.length) {
  console.log(JSON.stringify({ status: "preview", scope: "local-api-image-only", policy: CANDIDATE_IMAGE_POLICY,
    requiredInput: "--source .tmp/mobile-candidate-source/<id>/assembly.json --run", networkRequests: 0, deploymentReady: false }, null, 2));
} else if (args.length !== 3 || args[0] !== "--source" || args[2] !== "--run") {
  console.error("CANDIDATE_IMAGE_ARGUMENTS_INVALID"); process.exitCode = 1;
} else {
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort()); process.once("SIGTERM", () => controller.abort());
  try {
    const { verifyCandidateImage } = await import("./mobile-candidate-image-runner.ts");
    const report = await verifyCandidateImage(process.cwd(), args[1], controller.signal, phase => console.log(JSON.stringify({ phase })));
    console.log(JSON.stringify({ status: report.status, image: report.image, reportPath: report.reportPath, deploymentReady: false }, null, 2));
    if (report.status !== "passed") process.exitCode = 1;
  } catch { console.error("CANDIDATE_IMAGE_VERIFICATION_FAILED"); process.exitCode = 1; }
}
