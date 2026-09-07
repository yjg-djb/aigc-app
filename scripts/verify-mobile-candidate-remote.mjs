import { lstat, open } from "node:fs/promises";
import { createHash } from "node:crypto";
import { REMOTE_CANDIDATE_PLAN, evaluateRemoteInventory } from "./mobile-candidate-remote-inventory.ts";
const args = process.argv.slice(2);
try {
  if (!args.length) console.log(JSON.stringify({ status: "preview", networkRequests: 0, plan: REMOTE_CANDIDATE_PLAN, deploymentReady: false }, null, 2));
  else {
    if (args.length !== 2 || args[0] !== "--inventory") throw Error("CANDIDATE_REMOTE_ARGUMENTS_INVALID");
    const stat = await lstat(args[1]);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size < 2 || stat.size > 65536) throw Error("CANDIDATE_REMOTE_INPUT_FILE_INVALID");
    const file = await open(args[1], "r");
    let bytes;
    try {
      const actual = await file.stat();
      if (actual.size !== stat.size || actual.ino !== stat.ino || actual.dev !== stat.dev) throw Error("CANDIDATE_REMOTE_INPUT_FILE_CHANGED");
      bytes = Buffer.alloc(stat.size); let offset = 0;
      while (offset < bytes.length) { const read = await file.read(bytes, offset, bytes.length - offset, offset); if (!read.bytesRead) throw Error("CANDIDATE_REMOTE_INPUT_FILE_CHANGED"); offset += read.bytesRead; }
    } finally { await file.close(); }
    const result = evaluateRemoteInventory(JSON.parse(bytes.toString("utf8")));
    console.log(JSON.stringify({ ...result, inputSha256: createHash("sha256").update(bytes).digest("hex") }, null, 2));
    if (!result.snapshotChecksPassed) process.exitCode = 2;
  }
} catch (error) {
  const message = error instanceof Error ? error.message : "";
  console.error(/^CANDIDATE_REMOTE_[A-Z_]+$/u.test(message) ? message : "CANDIDATE_REMOTE_INPUT_INVALID"); process.exitCode = 1;
}
