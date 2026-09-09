import { lstat, open } from "node:fs/promises";
import { planAgentFirstExperience } from "../server/candidates/agent-first-experience-plan.ts";

// Explicit public manifest only. No .env, network, database, providers, or execution mode.
try {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--plan") throw Error("AGENT_EXPERIENCE_ARGUMENTS_INVALID");
  const stat = await lstat(args[1]);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size < 2 || stat.size > 65536) throw Error("AGENT_EXPERIENCE_FILE_INVALID");
  const file = await open(args[1], "r"); let bytes;
  try {
    const before = await file.stat();
    if (before.size !== stat.size || before.ino !== stat.ino || before.dev !== stat.dev) throw Error("AGENT_EXPERIENCE_FILE_CHANGED");
    bytes = Buffer.alloc(stat.size); let offset = 0;
    while (offset < bytes.length) {
      const read = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!read.bytesRead) throw Error("AGENT_EXPERIENCE_FILE_CHANGED"); offset += read.bytesRead;
    }
    const after = await file.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) throw Error("AGENT_EXPERIENCE_FILE_CHANGED");
  } finally { await file.close(); }
  const report = planAgentFirstExperience(JSON.parse(bytes.toString("utf8")), new Date().toISOString().slice(0, 10));
  console.log(JSON.stringify(report, null, 2));
} catch {
  console.error("AGENT_EXPERIENCE_INPUT_INVALID"); process.exitCode = 1;
}
