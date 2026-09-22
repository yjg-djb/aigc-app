import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isolatedProcessEnvironment } from "../../scripts/postgres-verification-policy.ts";

export function agentApiFixtureEnvironment(databaseUrl: string, issuer: string): NodeJS.ProcessEnv {
  return { ...isolatedProcessEnvironment(process.env), NODE_ENV: "test", APP_ENV: "staging", APP_RUNTIME_MODE: "staging",
    SKIP_LOCAL_ENV_FILE: "true", CANDIDATE_AGENT_APP_API_ENABLED: "local-acceptance-only",
    CANDIDATE_PRIVATE_OPERATIONS_SCOPE: "a".repeat(64), APP_SCHEMA_VERSION: "0116_oss_private_storage_candidate",
    APP_RELEASE_SHA: "a".repeat(40), AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", AI_ENGINE_ENABLED: "false",
    AI_INLINE_WORKER: "false", OBSERVABILITY_INLINE_WORKER: "false", PAYMENT_QUERY_INLINE_WORKER: "false",
    REFUND_COMMAND_INLINE_WORKER: "false", REQUIRE_ALERT_DELIVERY: "false", API_HOST: "127.0.0.1", API_PORT: "0",
    API_SHUTDOWN_TIMEOUT_MS: "1000", DATABASE_URL: databaseUrl, OIDC_ISSUER_URL: issuer,
    OIDC_JWKS_URL: `${issuer}/jwks`, OIDC_AUDIENCE: "synthetic-agent-companion" };
}

/** Owns one isolated runtime process. Neither ambient service credentials nor raw logs are propagated. */
export async function startAgentApiFixture(databaseUrl: string, issuer: string, designer = false, tryOn = false, held = false, tryOnV2 = false) {
  const isolatedDatabase = /^postgresql:\/\/agent_upgrade_test:synthetic_only@127\.0\.0\.1:56439\/agent_api_[a-f0-9]{32}$/u.test(databaseUrl)
    || held && /^postgresql:\/\/agent_app_test:synthetic_only@127\.0\.0\.1:56437\/held_[a-f0-9]{32}$/u.test(databaseUrl)
    || tryOnV2 && /^postgresql:\/\/agent_app_test:synthetic_only@127\.0\.0\.1:56437\/try_on_[a-f0-9]{32}$/u.test(databaseUrl);
  if (!isolatedDatabase
    || !/^http:\/\/127\.0\.0\.1:\d+\/synthetic-issuer$/u.test(issuer)) throw Error("ISOLATED_AGENT_API_RESOURCES_REQUIRED");
  const program = `import { startAgentAppApiCompanion } from './server/candidates/agent-app-api-entry.mjs';
try {
  const server = await startAgentAppApiCompanion();
  process.on('message', value => { if (value === 'stop') { process.disconnect(); process.emit('SIGTERM', 'SIGTERM'); } });
  const address = server.address();
  if (!address || typeof address === 'string' || address.address !== '127.0.0.1') throw Error('FIXTURE_LISTENER_INVALID');
  process.send({ ready: address.port });
} catch (error) {
  process.send({ failed: error.message === 'AGENT_APP_API_MIGRATION_REQUIRED' ? error.message : 'FIXTURE_START_FAILED',
    diagnostic: /^[A-Z][A-Z0-9_]{1,100}$/.test(error.message) ? error.message : error.code });
  process.disconnect(); process.exitCode = 1;
}`;
  const child = spawn(process.execPath, ["--input-type=module", "--eval", program], {
    cwd: fileURLToPath(new URL("../../", import.meta.url)), env: {...agentApiFixtureEnvironment(databaseUrl, issuer),...(designer?{AGENT_APP_DESIGNER_ENABLED:"true",APP_SCHEMA_VERSION:"0117_designer_session_candidate"}:{}),...(tryOn?{AGENT_APP_TRY_ON_ENABLED:"true",APP_SCHEMA_VERSION:"0119_display_try_on_candidate"}:{}),...(held?{AGENT_APP_HELD_ADJUDICATION_ENABLED:"true",APP_SCHEMA_VERSION:"0120_agent_held_adjudication_candidate"}:{}),...(tryOnV2?{AGENT_APP_TRY_ON_V2_ENABLED:"true",APP_SCHEMA_VERSION:"0121_display_try_on_v2_candidate"}:{})},
    windowsHide: true, stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  let ended = false;
  const exited = new Promise<void>(resolve => { const end = () => { ended = true; resolve(); }; child.once("exit", end); child.once("error", end); });
  async function waitExit() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { await Promise.race([exited, new Promise<void>(resolve => { timer = setTimeout(resolve, 3000); })]); }
    finally { clearTimeout(timer); }
  }
  async function stop() {
    if (ended) return;
    if (child.connected) child.send("stop", error => { if (error) child.kill(); });
    else child.kill();
    await waitExit();
    if (!ended) { child.kill("SIGKILL"); await waitExit(); }
    if (!ended) throw Error("FIXTURE_STOP_UNCONFIRMED");
  }
  try {
    const port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("FIXTURE_START_TIMEOUT")), 20000);
      child.once("exit", () => { clearTimeout(timer); reject(Error("FIXTURE_START_EXITED")); });
      child.once("error", () => { clearTimeout(timer); reject(Error("FIXTURE_START_FAILED")); });
      child.once("message", message => {
        clearTimeout(timer);
        if (message && typeof message === "object" && "ready" in message && typeof message.ready === "number"
          && Number.isInteger(message.ready) && message.ready > 0 && message.ready <= 65535) resolve(message.ready);
        else reject(Error(message && typeof message === "object" && "diagnostic" in message && typeof message.diagnostic === "string" && /^[A-Z][A-Z0-9_]{1,100}$/.test(message.diagnostic) ? message.diagnostic : message && typeof message === "object" && "failed" in message
          && message.failed === "AGENT_APP_API_MIGRATION_REQUIRED" ? message.failed : "FIXTURE_START_FAILED"));
      });
    });
    return { baseUrl: `http://127.0.0.1:${port}`, stop };
  } catch (cause) { await stop(); throw cause; }
}
