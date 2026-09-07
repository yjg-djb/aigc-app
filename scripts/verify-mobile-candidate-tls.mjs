import { randomBytes } from "node:crypto";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { createTlsCandidatePackage } from "./mobile-candidate-tls-policy.ts";

const args = process.argv.slice(2);
if (!args.length) {
  console.log(JSON.stringify({ status: "preview", ...createTlsCandidatePackage("0".repeat(32), "https://127.0.0.1:18443"),
    networkRequests: 0, certificateGenerated: false, requiredInput: "--python <absolute-existing-python-with-cryptography> --run", remoteDeploymentReady: false }, null, 2));
} else if (args.length !== 3 || args[0] !== "--python" || args[2] !== "--run") {
  console.error("CANDIDATE_TLS_ARGUMENTS_INVALID"); process.exitCode = 1;
} else {
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort()); process.once("SIGTERM", () => controller.abort());
  let edge;
  try {
    const root = await realpath(process.cwd());
    const candidate = join(root, ".tmp", "mobile-candidate-source", "5680408d992c787306e1a03a734a5693", "source");
    if (await realpath(candidate) !== candidate) throw Error("CANDIDATE_TLS_SOURCE_PATH_INVALID");
    const { startCandidateTlsEdge } = await import("./mobile-candidate-tls-runtime.ts");
    const { verifyMobileCandidatePackage } = await import("./mobile-candidate-package-runner.ts");
    edge = await startCandidateTlsEdge(randomBytes(16).toString("hex"), args[1]);
    const report = await verifyMobileCandidatePackage(candidate, controller.signal, phase => console.log(JSON.stringify({ phase })), {
      id: "sha256:1b9ab89182f2bd7f0ae0a5c102d2bb1139cbfb5dd9fe661a859f09c3e722cc37",
      sourceCommit: "a3486fced8d32c09f522cfcd7ef83c380cd4cdc3",
      archiveSha256: "0a431efbd7b1a602e048c6d4e9311ffb21aa812853fe82762cba24c46f14f069",
      manifestSha256: "2c6656e732f5aa647bd3d2cca61ba3e9f77c097b8fd446de1299f200c3b9e37a",
      buildInputSha256: "848d0643b814e192239bb1af1ec91135d3af463ba4a49394115d204c272b7e11",
    }, edge);
    console.log(JSON.stringify(report, null, 2));
    if (report.status !== "passed" || !report.tlsVerified) process.exitCode = 1;
  } catch { console.error("CANDIDATE_TLS_VERIFICATION_FAILED"); process.exitCode = 1; }
  finally {
    try { await edge?.stop(); }
    catch { console.error("CANDIDATE_TLS_STOP_UNCONFIRMED"); process.exitCode = 1; }
  }
}
