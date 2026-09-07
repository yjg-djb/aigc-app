import { spawn } from "node:child_process";
import { isolatedProcessEnvironment } from "./postgres-verification-policy.ts";

export interface LocalCandidateInput {
  readonly databaseUrl: string;
  readonly releaseSha: string;
  readonly expectedSchemaVersion?: string;
  readonly identity?: { readonly issuer: string; readonly audience: string; readonly provider?: "keycloak" };
}
const failure = (code: string) => new Error(code);
/** Only a tool-created candidate database and OS lookup variables enter the child. Never load .env. */
export function localCandidateEnvironment(input: LocalCandidateInput, host: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  let db: URL;
  try { db = new URL(input.databaseUrl); } catch { throw failure("LOCAL_CANDIDATE_DATABASE_INVALID"); }
  if (db.protocol !== "postgresql:" || db.hostname !== "127.0.0.1" || !db.port || db.username !== "postgres"
    || !/^[a-f0-9]{64}$/u.test(db.password) || !/^\/ido_mobile_candidate_[a-f0-9]{32}$/u.test(db.pathname)
    || db.search || db.hash) throw failure("LOCAL_CANDIDATE_DATABASE_INVALID");
  const schema = input.expectedSchemaVersion ?? "0093_ai_generation_job_state_authority";
  if (!/^[a-f0-9]{40}$/u.test(input.releaseSha) || !/^\d{4}_[a-z0-9_]{1,96}$/u.test(schema)) throw failure("LOCAL_CANDIDATE_VERSION_INVALID");
  const identity = input.identity;
  const keycloak = identity?.provider === "keycloak";
  const identityPort = identity?.issuer.match(keycloak
    ? /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/realms\/ido-candidate-[a-f0-9]{32}$/u
    : /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/ido-candidate-[a-f0-9]{32}$/u)?.[1];
  if (identity && ((identity.provider !== undefined && identity.provider !== "keycloak") || !identityPort || Number(identityPort) > 65535
    || (keycloak ? identity.audience !== "ido-app-api" : !/^ido-candidate-[a-f0-9]{32}$/u.test(identity.audience)))) throw failure("LOCAL_CANDIDATE_IDENTITY_INVALID");
  return { ...isolatedProcessEnvironment(host), NODE_ENV: "test", SKIP_LOCAL_ENV_FILE: "true", APP_RUNTIME_MODE: "staging", APP_ENV: "staging",
    ...(identity ? { OIDC_ISSUER_URL: identity.issuer, OIDC_AUDIENCE: identity.audience, OIDC_JWKS_URL: `${identity.issuer}${keycloak ? "/protocol/openid-connect/certs" : "/.well-known/jwks.json"}` } : {}),
    API_HOST: "127.0.0.1", API_PORT: "0", DATABASE_URL: db.href, APP_RELEASE_SHA: input.releaseSha, APP_SCHEMA_VERSION: schema,
    AI_ENGINE_ENABLED: "false", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", AI_INLINE_WORKER: "false", OBSERVABILITY_INLINE_WORKER: "false",
    PAYMENT_QUERY_INLINE_WORKER: "false", REFUND_COMMAND_INLINE_WORKER: "false", REQUIRE_ALERT_DELIVERY: "false", API_SHUTDOWN_TIMEOUT_MS: "1000" };
}

/** Caller owns/provisions the empty database. This owns only its child process and loopback listener. */
export async function startLocalCandidate(root: string, input: LocalCandidateInput) {
  const environment = localCandidateEnvironment(input);
  const program = `import { startAppApi } from './server/api/app-api.mjs';
const server = await startAppApi();
process.on('message', value => { if (value === 'stop') { process.disconnect(); process.emit('SIGTERM', 'SIGTERM'); } });
const address = server.address();
if (!address || typeof address === 'string' || address.address !== '127.0.0.1') throw Error('LOCAL_CANDIDATE_LISTENER_INVALID');
console.log(JSON.stringify({ event: 'local_candidate_ready', port: address.port }));`;
  const child = spawn(process.execPath, ["--input-type=module", "--eval", program], { cwd: root, env: environment, windowsHide: true, stdio: ["ignore", "pipe", "pipe", "ipc"] });
  let ended = false, startupCode = "LOCAL_CANDIDATE_START_FAILED", buffer = "", total = 0;
  let completeExit!: () => void;
  const exited = new Promise<void>(resolve => { completeExit = () => { ended = true; resolve(); }; });
  child.once("exit", completeExit); child.once("error", completeExit);
  async function waitExit(ms: number) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { await Promise.race([exited, new Promise<void>(resolve => { timer = setTimeout(resolve, ms); })]); }
    finally { clearTimeout(timer); }
  }
  async function stop() {
    if (ended) return;
    if (child.connected) child.send("stop", error => { if (error && !ended) child.kill(); });
    else child.kill();
    await waitExit(3000);
    if (!ended) { child.kill("SIGKILL"); await waitExit(2000); }
    if (!ended) throw failure("LOCAL_CANDIDATE_STOP_UNCONFIRMED");
  }
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    // Whitelisted classification only; raw logs may contain runtime configuration and never become evidence.
    if (chunk.includes("SCHEMA_CONFIGURATION_INVALID")) startupCode = "SCHEMA_CONFIGURATION_INVALID";
    else if (chunk.includes("SCHEMA_LEDGER_PREFIX_INVALID")) startupCode = "SCHEMA_LEDGER_PREFIX_INVALID";
  });
  try {
    const port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(failure("LOCAL_CANDIDATE_START_TIMEOUT")), 20000);
      const end = () => reject(failure(startupCode));
      child.once("exit", end); child.once("error", end);
      const finish = (value?: number, error?: Error) => { clearTimeout(timer); child.removeListener("exit", end); child.removeListener("error", end); if (error) reject(error); else resolve(value!); };
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        total += chunk.length;
        if (total > 131072) { finish(undefined, failure("LOCAL_CANDIDATE_LOG_LIMIT")); return; }
        buffer += chunk; const lines = buffer.split(/\r?\n/u); buffer = lines.pop() ?? "";
        for (const line of lines) {
          let value: unknown; try { value = JSON.parse(line); } catch { continue; }
          if (value && typeof value === "object" && "event" in value && value.event === "local_candidate_ready" && "port" in value
            && typeof value.port === "number" && Number.isInteger(value.port) && value.port > 0 && value.port <= 65535) finish(value.port);
        }
      });
      void exited.then(() => clearTimeout(timer));
    });
    return { baseUrl: `http://127.0.0.1:${port}`, processId: child.pid!, stop, isStopped: () => ended };
  } catch (cause) { await stop(); throw cause; }
}
