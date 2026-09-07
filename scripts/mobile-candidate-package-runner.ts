import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { isolatedProcessEnvironment, localDockerEndpoint, verifiedLoopbackPort } from "./postgres-verification-policy.ts";
import { CANDIDATE_IMAGES, CANDIDATE_OWNER_LABEL, CANDIDATE_SERVICE_IMAGES, assertCandidateContainer, createMobileCandidatePackage } from "./mobile-candidate-package.ts";
import { candidateOidcClient } from "./mobile-candidate-oidc.ts";
import { startLocalCandidate } from "./local-candidate-runtime.ts";
import { createPostgresDatabase } from "../server/storage/postgres/database.ts";
import { postgresSchemaMigrations } from "../server/storage/postgres/schema-migrations.ts";
import { createMobileApiClient } from "../apps/mobile/src/platform/network/apiClient.ts";
import { assessRuntimeReadiness, createRuntimeReadinessRepository } from "../apps/mobile/src/shared/api/runtimeReadinessRepository.ts";
import type { AccountCenter } from "../server/context/account.ts";

const execute = promisify(execFile);
const must = (condition: unknown, code: string) => { if (!condition) throw Error(code); };
type Service = keyof typeof CANDIDATE_SERVICE_IMAGES;
type Container = { Id: string; Image: string; Config: { Labels: Record<string, string> }; NetworkSettings: { Ports: Record<string, unknown> } };

async function sourceEvidence(root: string, env: NodeJS.ProcessEnv) {
  const git = async (args: string[]) => (await execute("git", args, { cwd: root, env, windowsHide: true, timeout: 15000, maxBuffer: 4_194_304 })).stdout;
  const releaseSha = (await git(["rev-parse", "HEAD"])).trim(); must(/^[a-f0-9]{40}$/u.test(releaseSha), "CANDIDATE_SOURCE_INVALID");
  const files = [...new Set((await git(["ls-files", "--cached", "--others", "--exclude-standard", "-z"])).split("\0")
    .filter(file => /\.(?:ts|tsx|mjs|cjs|js|json|yaml|yml|ps1)$/u.test(file)))].sort();
  const hash = createHash("sha256");
  for (const file of files) hash.update(`${file}\0${createHash("sha256").update(await readFile(join(root, file))).digest("hex")}\n`);
  return { releaseSha, sourceSha256: hash.digest("hex"), workingTreeDirty: Boolean((await git(["status", "--porcelain=v1"])).trim()) };
}

export async function verifyMobileCandidatePackage(root: string, signal: AbortSignal, progress: (phase: string) => void) {
  const id = randomBytes(16).toString("hex"), pack = createMobileCandidatePackage(id), env = isolatedProcessEnvironment(process.env);
  // Docker Desktop discovers CLI plugins through Windows installation paths, not caller service configuration.
  for (const [name, value] of Object.entries(process.env)) {
    if (/^(?:programfiles(?:\(x86\))?|programw6432|programdata)$/iu.test(name) && value) env[name] = value;
  }
  const source = await sourceEvidence(root, env);
  const rawDocker = async (args: string[], extraEnv: NodeJS.ProcessEnv = {}) => {
    try { return (await execute("docker", args,
      { cwd: root, env: { ...env, ...extraEnv }, windowsHide: true, timeout: 45000, maxBuffer: 1_048_576 })).stdout; }
    catch (error) {
      // Local synthetic diagnostic only; Docker command failures must not print child environment secrets.
      const stderr = error && typeof error === "object" && "stderr" in error ? String(error.stderr) : "";
      let safe = stderr;
      for (const value of Object.values(extraEnv)) if (value) safe = safe.replaceAll(value, "[redacted]");
      await writeFile(join(root, ".tmp", "candidate-docker-failure.log"), safe.replace(/[a-f0-9]{64}/gu, "[digest-or-secret]").slice(0, 4000));
      throw new Error("CANDIDATE_DOCKER_COMMAND_FAILED", { cause: error });
    }
  };
  const endpoint = localDockerEndpoint(JSON.parse((await rawDocker(["context", "inspect", "--format", "{{json .Endpoints.docker.Host}}"])).trim()));
  const docker = (args: string[], extraEnv: NodeJS.ProcessEnv = {}) => rawDocker(["--host", endpoint, ...args], extraEnv);
  for (const image of Object.values(CANDIDATE_IMAGES)) {
    const metadata = JSON.parse(await docker(["image", "inspect", image])) as { Id: string }[];
    must(metadata.length === 1 && metadata[0].Id === image.split("@")[1], "CANDIDATE_IMAGE_NOT_PRESENT");
  }
  const directory = resolve(root, ".tmp", "mobile-candidate", id);
  must(relative(resolve(root, ".tmp", "mobile-candidate"), directory) === id, "CANDIDATE_OUTPUT_PATH_INVALID");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "compose.json"), JSON.stringify(pack.compose, null, 2), { flag: "wx" });
  await writeFile(join(directory, `${pack.names.realm}-realm.json`), JSON.stringify(pack.realm, null, 2), { flag: "wx" });
  await writeFile(join(directory, "empty.env"), "", { flag: "wx" });
  const secrets = Object.fromEntries(["CANDIDATE_APP_DB_PASSWORD", "CANDIDATE_IDENTITY_DB_PASSWORD", "CANDIDATE_A_PASSWORD", "CANDIDATE_B_PASSWORD"].map(name => [name, randomBytes(32).toString("hex")]));
  const compose = ["compose", "--env-file", join(directory, "empty.env"), "-f", join(directory, "compose.json"), "-p", pack.names.project];
  const checks: string[] = [], errors: string[] = [];
  const resources: { containers: { id: string; service: string; image: string }[]; networks: string[] } = { containers: [], networks: [] };
  let runtime: Awaited<ReturnType<typeof startLocalCandidate>> | undefined;
  let database: ReturnType<typeof createPostgresDatabase> | undefined;
  let started = false, cleanupVerified = false;
  const completed = (name: string) => { checks.push(name); progress(name); };
  const listContainers = async () => (await docker(["container", "ls", "--all", "--quiet", "--no-trunc", "--filter", `label=${CANDIDATE_OWNER_LABEL}=${id}`])).trim().split(/\s+/u).filter(Boolean);
  const inspect = async (ids: string[]) => ids.length ? JSON.parse(await docker(["container", "inspect", ...ids])) as Container[] : [];
  try {
    must((await listContainers()).length === 0, "CANDIDATE_RESOURCE_ALREADY_EXISTS");
    signal.throwIfAborted(); started = true; progress("starting-owned-databases-and-keycloak");
    await docker([...compose, "up", "-d", "--no-build", "--pull", "never"], secrets);
    const containers = await inspect(await listContainers());
    must(containers.length === 3, "CANDIDATE_CONTAINER_SET_INVALID");
    const byService = new Map<Service, Container>();
    for (const item of containers) {
      const service = item.Config.Labels["com.docker.compose.service"] as Service;
      must(service in CANDIDATE_SERVICE_IMAGES && !byService.has(service), "CANDIDATE_CONTAINER_SET_INVALID");
      assertCandidateContainer(item, id, service); byService.set(service, item);
      resources.containers.push({ id: item.Id, service, image: item.Image });
    }
    await writeFile(join(directory, "port-bindings.json"), JSON.stringify(Object.fromEntries([...byService].map(([name, item]) => [name, item.NetworkSettings.Ports])), null, 2));
    const appPort = verifiedLoopbackPort(byService.get("app-db")!.NetworkSettings.Ports["5432/tcp"]);
    const identityPort = verifiedLoopbackPort(byService.get("identity")!.NetworkSettings.Ports["8080/tcp"]);
    const issuer = `http://127.0.0.1:${identityPort}/realms/${pack.names.realm}`;
    const oidc = candidateOidcClient(issuer);
    let discoveryReady = false;
    const until = Date.now() + 120000;
    while (Date.now() < until) {
      signal.throwIfAborted();
      try {
        const response = await oidc.read(`${issuer}/.well-known/openid-configuration`);
        if (response.status === 200 && JSON.parse(response.text).issuer === issuer) { discoveryReady = true; break; }
      } catch { /* Bounded startup probe; final failure is explicit below. */ }
      await new Promise(resolve => setTimeout(resolve, 750));
    }
    must(discoveryReady, "CANDIDATE_IDENTITY_START_TIMEOUT"); completed("real-keycloak-discovery");
    const databaseUrl = `postgresql://postgres:${secrets.CANDIDATE_APP_DB_PASSWORD}@127.0.0.1:${appPort}/${pack.names.database}`;
    database = createPostgresDatabase({ connectionString: databaseUrl });
    must((await database.query("select tablename from pg_tables where schemaname='public'")).rows.length === 0, "CANDIDATE_DATABASE_NOT_EMPTY");
    runtime = await startLocalCandidate(root, { databaseUrl, releaseSha: source.releaseSha, identity: { provider: "keycloak", issuer, audience: "ido-app-api" } });
    const ledger = (await database.query<{ id: string; checksum: string }>("select id,checksum from app_schema_migrations order by id")).rows;
    must(ledger.length === 93 && JSON.stringify(ledger) === JSON.stringify(postgresSchemaMigrations.map(({ id, checksum }) => ({ id, checksum }))), "CANDIDATE_SCHEMA_LEDGER_MISMATCH");
    completed("empty-app-database-exact-93-migrations");
    const client = (token?: string) => createMobileApiClient({ configuration: { status: "configured", baseUrl: runtime!.baseUrl, timeoutMs: 8000 },
      metadata: { platform: "unknown", version: "real-keycloak-local-candidate" }, sessionProvider: {
        async readAccessSession() { return token ? { accessToken: token, sessionBinding: "owned-keycloak-candidate" } : null; }, async recoverAccessSession() { return null; },
      } });
    const snapshots = await createRuntimeReadinessRepository(client()).getSnapshots();
    must(assessRuntimeReadiness(snapshots, "protected-core").status === "ready" && assessRuntimeReadiness(snapshots, "ai").status === "blocked", "CANDIDATE_API_NOT_READY");
    const health = await client().request<{ paymentConfigured: boolean; refundConfigured: boolean; aiRealUserTrafficAllowed: boolean }>("/api/health", { auth: "none" });
    must(health.paymentConfigured === false && health.refundConfigured === false && health.aiRealUserTrafficAllowed === false, "CANDIDATE_CAPABILITIES_NOT_CLOSED");
    completed("current-api-readiness-and-closed-capabilities");
    signal.throwIfAborted();
    must((await oidc.passwordGrant("candidate-a", secrets.CANDIDATE_A_PASSWORD)).status === 400, "CANDIDATE_PASSWORD_GRANT_ENABLED");
    completed("password-grant-denied");
    const a = await oidc.login("candidate-a", secrets.CANDIDATE_A_PASSWORD), b = await oidc.login("candidate-b", secrets.CANDIDATE_B_PASSWORD);
    const accountA = await client(a.access_token).request<AccountCenter>("/api/account");
    const accountB = await client(b.access_token).request<AccountCenter>("/api/account");
    const profiles = (await database.query<{ id: string; display_name: string }>("select id,display_name from profiles")).rows;
    must(profiles.length === 2 && new Set(profiles.map(item => item.id)).size === 2
      && accountA.profile.display_name !== accountB.profile.display_name, "CANDIDATE_ACCOUNT_ISOLATION_FAILED");
    completed("real-code-pkce-login-and-api-jwks-authentication");
    const address = await client(a.access_token).request<{ id: string }>("/api/addresses", { method: "POST", idempotencyKey: randomUUID(),
      body: { recipient: "合成候选A", phone: "00000000000", detail: "仅本地临时候选", isDefault: true } });
    let denied = false;
    try { await client(b.access_token).request(`/api/addresses/${address.id}`, { replayPolicy: "never" }); }
    catch (error) { denied = Boolean(error && typeof error === "object" && "status" in error && error.status === 404); }
    must(denied, "CANDIDATE_CROSS_ACCOUNT_READ_ALLOWED"); completed("real-identity-cross-account-resource-denied");
    const renewed = await oidc.refresh(a.refresh_token); must(renewed.status === 200, "CANDIDATE_REFRESH_FAILED");
    const rotated = oidc.tokenSet(renewed.text); must(rotated.refresh_token !== a.refresh_token, "CANDIDATE_REFRESH_NOT_ROTATED");
    await client(rotated.access_token).request("/api/account");
    must((await oidc.refresh(a.refresh_token)).status === 400, "CANDIDATE_REPLAYED_REFRESH_ACCEPTED"); completed("refresh-rotation-and-old-token-rejection");
    const session = await oidc.login("candidate-a", secrets.CANDIDATE_A_PASSWORD);
    must((await oidc.revoke(session.refresh_token)).status === 200 && (await oidc.refresh(session.refresh_token)).status === 400, "CANDIDATE_REVOCATION_FAILED");
    completed("real-refresh-token-revocation");
    const wrong = await oidc.authorize("candidate-b", secrets.CANDIDATE_B_PASSWORD);
    must((await oidc.exchange(wrong.code, randomBytes(48).toString("base64url"))).status === 400, "CANDIDATE_BAD_PKCE_ACCEPTED"); completed("wrong-pkce-rejected");
    signal.throwIfAborted();
    const finalSource = await sourceEvidence(root, env);
    must(finalSource.releaseSha === source.releaseSha && finalSource.sourceSha256 === source.sourceSha256, "CANDIDATE_SOURCE_CHANGED_DURING_RUN");
    completed("source-unchanged-during-run");
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    errors.push(/^(?:CANDIDATE|LOCAL_CANDIDATE|POSTGRES_PORT)_[A-Z0-9_]{1,90}$/u.test(message) ? message : "CANDIDATE_EXECUTION_FAILED");
  } finally {
    try { try { await runtime?.stop(); } finally { await database?.close(); } }
    catch { errors.push("CANDIDATE_API_STOP_FAILED"); }
    if (started) {
      try {
        const containers = await inspect(await listContainers());
        const ids = containers.map(item => {
          const service = item.Config.Labels["com.docker.compose.service"] as Service;
          must(service in CANDIDATE_SERVICE_IMAGES, "CANDIDATE_CONTAINER_SET_INVALID"); return assertCandidateContainer(item, id, service);
        });
        for (const item of containers) if (!resources.containers.some(resource => resource.id === item.Id)) {
          resources.containers.push({ id: item.Id, service: item.Config.Labels["com.docker.compose.service"], image: item.Image });
        }
        const networks = (await docker(["network", "ls", "--quiet", "--no-trunc", "--filter", `label=${CANDIDATE_OWNER_LABEL}=${id}`])).trim().split(/\s+/u).filter(Boolean);
        must(networks.length <= 1, "CANDIDATE_NETWORK_OWNERSHIP_UNVERIFIED");
        for (const network of networks) {
          const [value] = JSON.parse(await docker(["network", "inspect", network])) as { Id: string; Name: string; Labels: Record<string, string>; Containers: Record<string, unknown> }[];
          must(value.Id === network && value.Name === pack.names.project && value.Labels[CANDIDATE_OWNER_LABEL] === id
            && Object.keys(value.Containers).every(container => ids.includes(container)), "CANDIDATE_NETWORK_OWNERSHIP_UNVERIFIED");
          resources.networks.push(network);
        }
        if (ids.length) await docker(["container", "rm", "--force", ...ids]);
        for (const network of networks) await docker(["network", "rm", network]);
        must((await listContainers()).length === 0 && !(await docker(["network", "ls", "--quiet", "--filter", `label=${CANDIDATE_OWNER_LABEL}=${id}`])).trim(), "CANDIDATE_CLEANUP_UNCONFIRMED");
        cleanupVerified = true;
      } catch { errors.push("CANDIDATE_CLEANUP_UNCONFIRMED"); }
    }
    for (const name of Object.keys(secrets)) delete secrets[name];
  }
  const report = { status: errors.length === 0 && cleanupVerified ? "passed" : "blocked", scope: "owned-local-real-keycloak-and-app-api",
    executionId: id, ...source, images: CANDIDATE_IMAGES, resources, checks, errors, cleanupVerified,
    tlsVerified: false, mobileSdkVerified: false, deviceVerified: false, deploymentReady: false,
    reportPath: join(directory, "report.json") };
  await writeFile(report.reportPath, JSON.stringify(report, null, 2), { flag: "wx" }); return report;
}
