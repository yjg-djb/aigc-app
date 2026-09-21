/** Designer-only extension; original layout and startup entry remain unchanged. */
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

const ID = "34bcd68236c945dcaa6c181b1d505867";
const fail = () => Error("AI_STARTUP_FRAME_INVALID");
export function serverReviewBinding(accessKeyId) {
  if (!/^LTAI[A-Za-z0-9]{4,124}$/u.test(accessKeyId)) throw fail();
  const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const probeId = "00bcaab9-8079-455d-b817-ffe116cee3c7";
  const scopeHash = hash({ provider: "aliyun-green", version: "2022-03-02", accessKeyId, region: "cn-shenzhen",
    service: "baselineCheck", policyVersion: "ali-green-baseline-none-v1", approvalRef: "user-20260910-green-server-18", input: "green-temporary-upload-v1" });
  return { probeId, scopeHash, acceptanceId: hash({ scopeHash, probeId }) };
}
export function parseApiFrame(raw) {
  try {
    if (!Buffer.isBuffer(raw) || !raw.length || raw.length > 4096) throw fail();
    const value = JSON.parse(raw.toString("ascii"));
    const names = ["accessKeyId", "arkApiKey", "databasePassword", "executionId", "format", "role", "secretAccessKey", "serviceToken"];
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== names.join(",")
      || Object.values(value).some(item => typeof item !== "string")) throw fail();
    if (value.executionId !== ID || value.format !== "ido-ai-designer-startup-v1" || value.role !== "api"
      || !/^[a-f0-9]{64}$/u.test(value.databasePassword) || !/^[a-f0-9]{64}$/u.test(value.serviceToken)
      || value.databasePassword === value.serviceToken || !/^LTAI[A-Za-z0-9]{4,124}$/u.test(value.accessKeyId)
      || !/^[A-Za-z0-9]{16,256}$/u.test(value.secretAccessKey)
      || !/^[A-Za-z0-9_-]{16,256}$/u.test(value.arkApiKey)) throw fail();
    const canonical = Buffer.from(JSON.stringify(Object.fromEntries(names.map(name => [name, value[name]]))) + "\n", "ascii");
    if (!raw.equals(canonical)) throw fail();
    return value;
  } catch { throw fail(); }
}

export async function readApiFrame(stream) {
  const chunks = [];
  let length = 0;
  const timer = setTimeout(() => stream.destroy(fail()), 8000);
  try {
    for await (const chunk of stream) {
      const part = Buffer.from(chunk); chunks.push(part); length += part.length;
      if (length > 4096) throw fail();
    }
    const raw = Buffer.concat(chunks);
    try { return parseApiFrame(raw); } finally { raw.fill(0); }
  } finally { clearTimeout(timer); for (const chunk of chunks) chunk.fill(0); stream.destroy(); }
}

export function applyApiFrame(value, environment) {
  if (environment.CANDIDATE_DATABASE_NAME !== `ido_mobile_candidate_${ID}`
    || environment.APP_SCHEMA_VERSION !== "0123_management_account_domains"
    || environment.AGENT_APP_DESIGNER_ENABLED !== "true") throw fail();
  const fields = {
    DATABASE_URL: `postgresql://postgres:${value.databasePassword}@app-db:5432/ido_mobile_candidate_${ID}`,
    AGENT_APP_DESIGNER_API_KEY: value.arkApiKey,
    AGENT_APP_CREATIVE_SERVICE_TOKEN: value.serviceToken, AGENT_APP_DISPLAY_SERVICE_TOKEN: value.serviceToken,
    AGENT_APP_OSS_ACCESS_KEY_ID: value.accessKeyId, AGENT_APP_OSS_SECRET_ACCESS_KEY: value.secretAccessKey,
    AGENT_APP_REVIEW_SECRET_ID: value.accessKeyId, AGENT_APP_REVIEW_SECRET_KEY: value.secretAccessKey,
    AGENT_APP_REVIEW_ACCEPTANCE_ID: serverReviewBinding(value.accessKeyId).acceptanceId,
  };
  if ([...Object.keys(fields), "ARK_API_KEY", "DIRECT_ARK_API_KEY", "DOUBAO_API_KEY"].some(name => environment[name] !== undefined)) throw fail();
  Object.assign(environment, fields);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    applyApiFrame(await readApiFrame(process.stdin), process.env);
    const { startAgentAppExperience } = await import("/app/server/candidates/agent-app-experience-entry.mjs");
    const runtime = await startAgentAppExperience();
    const stop = signal => { void runtime.shutdown(signal).catch(() => { process.stderr.write("AGENT_EXPERIENCE_SHUTDOWN_FAILED\n"); process.exitCode = 1; }); };
    process.once("SIGTERM", () => stop("SIGTERM")); process.once("SIGINT", () => stop("SIGINT"));
    process.stdout.write("AGENT_EXPERIENCE_API_READY\n");
  } catch { process.stdin.destroy(); process.stderr.write("AGENT_EXPERIENCE_API_START_FAILED\n"); process.exitCode = 64; }
}

