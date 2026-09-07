import { realpath } from "node:fs/promises";
const args = process.argv.slice(2);
if (!args.length) {
  console.log(JSON.stringify({ status: "preview", networkRequests: 0, scope: "local-handoff-secret-stdin-and-encrypted-backup",
    keyProvider: "Windows-DPAPI-CurrentUser", requiredInput: "--python <existing-absolute-runtime> --run", remoteDeploymentReady: false }, null, 2));
} else if (args.length !== 3 || args[0] !== "--python" || args[2] !== "--run") {
  console.error("CANDIDATE_HANDOFF_ARGUMENTS_INVALID"); process.exitCode = 1;
} else {
  const controller = new AbortController(); process.once("SIGINT", () => controller.abort()); process.once("SIGTERM", () => controller.abort());
  try {
    const { verifyMobileCandidateDeployment } = await import("./mobile-candidate-deployment-runner.ts");
    const report = await verifyMobileCandidateDeployment(await realpath(process.cwd()), args[1], controller.signal, phase => console.log(JSON.stringify({ phase })), true);
    console.log(JSON.stringify(report, null, 2)); if (report.status !== "passed" || !report.durableBackupVerified) process.exitCode = 1;
  } catch { console.error("CANDIDATE_HANDOFF_VERIFICATION_FAILED"); process.exitCode = 1; }
}
