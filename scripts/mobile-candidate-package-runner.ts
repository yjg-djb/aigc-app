import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { isolatedProcessEnvironment, localDockerEndpoint, verifiedLoopbackPort } from "./postgres-verification-policy.ts";
import { CANDIDATE_IMAGES, CANDIDATE_OWNER_LABEL, CANDIDATE_SERVICE_IMAGES, assertCandidateContainer, createMobileCandidatePackage } from "./mobile-candidate-package.ts";
import { candidateOidcClient } from "./mobile-candidate-oidc.ts";
import { startLocalCandidate } from "./local-candidate-runtime.ts";
import { startContainerCandidateApi } from "./mobile-candidate-container.ts";
import type { ApiContainerEvidence } from "./mobile-candidate-container.ts";
import { CANDIDATE_IMAGE_POLICY, requireCandidateImage } from "./mobile-candidate-image-policy.ts";
import type { CandidateImage } from "./mobile-candidate-image-policy.ts";
import type { CandidateTlsEdge } from "./mobile-candidate-tls-runtime.ts";
import { CANDIDATE_API_PREFIX, candidateTlsIssuer, createTlsCandidatePackage, candidateProxyGateway } from "./mobile-candidate-tls-policy.ts";
import { verifyCandidateTlsBoundary, verifyCandidateTlsRoutes } from "./mobile-candidate-tls-checks.ts";
import { runMobileCandidatePreflight } from "./mobile-candidate-preflight.ts";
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

export async function verifyMobileCandidatePackage(root: string, signal: AbortSignal, progress: (phase: string) => void, apiImage?: CandidateImage, tls?: CandidateTlsEdge) {
  const id = tls?.id ?? randomBytes(16).toString("hex"), pack = tls ? createTlsCandidatePackage(id, tls.origin) : createMobileCandidatePackage(id), env = isolatedProcessEnvironment(process.env);
  must(!tls || apiImage, "CANDIDATE_TLS_IMAGE_REQUIRED");
  const request = tls?.fetch ?? fetch;
  // Docker Desktop discovers CLI plugins through Windows installation paths, not caller service configuration.
  for (const [name, value] of Object.entries(process.env)) {
    if (/^(?:programfiles(?:\(x86\))?|programw6432|programdata)$/iu.test(name) && value) env[name] = value;
  }
  const source = await sourceEvidence(root, env);
  if (apiImage) {
    requireCandidateImage(apiImage);
    must(source.releaseSha === apiImage.sourceCommit && source.sourceSha256 === CANDIDATE_IMAGE_POLICY.sourceSha256
      && !source.workingTreeDirty, "CANDIDATE_IMAGE_SOURCE_MISMATCH");
  }
  const rawDocker = async (args: string[], extraEnv: NodeJS.ProcessEnv = {}) => {
    try {
      const result = await execute("docker", args,
        { cwd: root, env: { ...env, ...extraEnv }, windowsHide: true, timeout: 45000, maxBuffer: 1_048_576 });
      // Owned API startup diagnostics classify only finite error codes; never persist raw container logs.
      return args.includes("logs") ? result.stdout + result.stderr : result.stdout;
    }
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
  let runtime: { baseUrl: string; stop(): Promise<void> } | undefined;
  const apiContainer: ApiContainerEvidence | null = apiImage ? { id: null, imageId: apiImage.id, removed: false, exitCode: null, failureCode: null, probe: null } : null;
  let database: ReturnType<typeof createPostgresDatabase> | undefined;
  let started = false, cleanupVerified = false;
  let tlsPreflight: Awaited<ReturnType<typeof runMobileCandidatePreflight>> | undefined;
  const completed = (name: string) => { checks.push(name); progress(name); };
  const listContainers = async () => (await docker(["container", "ls", "--all", "--quiet", "--no-trunc", "--filter", `label=${CANDIDATE_OWNER_LABEL}=${id}`])).trim().split(/\s+/u).filter(Boolean);
  const inspect = async (ids: string[]) => ids.length ? JSON.parse(await docker(["container", "inspect", ...ids])) as Container[] : [];
  try {
    if (tls) await verifyCandidateTlsBoundary(tls, completed);
    must((await listContainers()).length === 0, "CANDIDATE_RESOURCE_ALREADY_EXISTS");
    signal.throwIfAborted(); started = true; progress("starting-owned-databases-and-keycloak");
    if (tls) {
      await docker([...compose, "up", "-d", "--no-build", "--pull", "never", "app-db", "identity-db"], { ...secrets, CANDIDATE_PROXY_ADDRESS: "127.0.0.1" });
      const [network] = JSON.parse(await docker(["network", "inspect", pack.names.project])) as unknown[];
      secrets.CANDIDATE_PROXY_ADDRESS = candidateProxyGateway(network, id);
    }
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
    const identityBackend = `http://127.0.0.1:${identityPort}`;
    if (tls) tls.setBackend("identity", identityBackend);
    const issuer = tls ? candidateTlsIssuer(tls.origin, id) : `${identityBackend}/realms/${pack.names.realm}`;
    const oidc = candidateOidcClient(issuer, request);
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
    if (tls) {
      const actual = byService.get("identity")!.Config as { Cmd?: string[]; Env?: string[] };
      must(actual.Cmd?.[0] === "start" && actual.Env?.includes("KC_HOSTNAME_STRICT=true")
        && actual.Env.includes(`KC_PROXY_TRUSTED_ADDRESSES=${secrets.CANDIDATE_PROXY_ADDRESS}`), "CANDIDATE_KEYCLOAK_PRODUCTION_CONFIG_INVALID");
      const ssl = await docker(["container", "exec", byService.get("identity-db")!.Id, "psql", "-U", "keycloak", "-d", "keycloak", "-At", "-c",
        `select ssl_required from realm where name='${pack.names.realm}'`]);
      must(ssl.trim().toLowerCase() === "all", "CANDIDATE_KEYCLOAK_SSL_NOT_REQUIRED"); completed("keycloak-production-start-and-realm-ssl-required");
      await verifyCandidateTlsRoutes(tls, id, identityBackend, completed);
    }
    const databaseUrl = `postgresql://postgres:${secrets.CANDIDATE_APP_DB_PASSWORD}@127.0.0.1:${appPort}/${pack.names.database}`;
    database = createPostgresDatabase({ connectionString: databaseUrl });
    must((await database.query("select tablename from pg_tables where schemaname='public'")).rows.length === 0, "CANDIDATE_DATABASE_NOT_EMPTY");
    runtime = apiImage && apiContainer
      ? await startContainerCandidateApi(docker, { id, databaseUrl, issuer, image: apiImage, signal, tlsOrigin: tls?.origin }, apiContainer)
      : await startLocalCandidate(root, { databaseUrl, releaseSha: source.releaseSha, identity: { provider: "keycloak", issuer, audience: "ido-app-api" } });
    if (tls) tls.setBackend("api", runtime.baseUrl);
    const apiBaseUrl = tls ? `${tls.origin}${CANDIDATE_API_PREFIX}` : runtime.baseUrl;
    const ledger = (await database.query<{ id: string; checksum: string }>("select id,checksum from app_schema_migrations order by id")).rows;
    must(ledger.length === 93 && JSON.stringify(ledger) === JSON.stringify(postgresSchemaMigrations.map(({ id, checksum }) => ({ id, checksum }))), "CANDIDATE_SCHEMA_LEDGER_MISMATCH");
    completed("empty-app-database-exact-93-migrations");
    const client = (token?: string) => createMobileApiClient({ configuration: { status: "configured", baseUrl: apiBaseUrl, timeoutMs: 8000 }, fetchImplementation: request,
      metadata: { platform: "unknown", version: "real-keycloak-local-candidate" }, sessionProvider: {
        async readAccessSession() { return token ? { accessToken: token, sessionBinding: "owned-keycloak-candidate" } : null; }, async recoverAccessSession() { return null; },
      } });
    const snapshots = await createRuntimeReadinessRepository(client()).getSnapshots();
    must(assessRuntimeReadiness(snapshots, "protected-core").status === "ready" && assessRuntimeReadiness(snapshots, "ai").status === "blocked", "CANDIDATE_API_NOT_READY");
    if (apiImage) must(snapshots.health.releaseSha === apiImage.sourceCommit && snapshots.readiness.releaseSha === apiImage.sourceCommit,
      "CANDIDATE_CONTAINER_RELEASE_MISMATCH");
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
    if (apiImage) {
      for (const [origin, status] of [[tls?.origin ?? "https://candidate.invalid", 200], ["https://unapproved.invalid", 403]] as const) {
        const response = await request(`${apiBaseUrl}/api/health`, { headers: { Origin: origin }, redirect: "error", signal: AbortSignal.timeout(8000) });
        await response.body?.cancel();
        must(response.status === status && (status !== 200 || response.headers.get("access-control-allow-origin") === origin), "CANDIDATE_CONTAINER_CORS_INVALID");
      }
      completed("container-explicit-origin-and-cors-rejection");
      let anonymousDenied = false;
      try { await client().request("/api/account", { auth: "none", replayPolicy: "never" }); }
      catch (error) { anonymousDenied = Boolean(error && typeof error === "object" && "status" in error && error.status === 401); }
      must(anonymousDenied, "CANDIDATE_ANONYMOUS_ACCOUNT_ALLOWED"); completed("container-anonymous-account-denied");
      const first = postgresSchemaMigrations[0];
      try {
        await database.query("update app_schema_migrations set checksum=$1 where id=$2", ["0".repeat(64), first.id]);
        let blocked = false;
        try { await createRuntimeReadinessRepository(client()).getSnapshots(); }
        catch (error) { blocked = Boolean(error && typeof error === "object" && "status" in error && error.status === 503
          && "requestId" in error && typeof error.requestId === "string" && error.requestId.length > 0); }
        must(blocked, "CANDIDATE_DAMAGED_LEDGER_ACCEPTED");
      } finally { await database.query("update app_schema_migrations set checksum=$1 where id=$2", [first.checksum, first.id]); }
      must(assessRuntimeReadiness(await createRuntimeReadinessRepository(client()).getSnapshots(), "protected-core").status === "ready",
        "CANDIDATE_RESTORED_LEDGER_NOT_READY"); completed("container-live-ledger-damage-and-recovery");
    }
    if (tls) {
      tlsPreflight = await runMobileCandidatePreflight({ role: "engineering-candidate", apiBaseUrl, issuer, expectedReleaseSha: source.releaseSha }, async url => {
        const response = await request(url, { redirect: "error" });
        return { status: response.status, requestId: response.headers.get("x-request-id"), body: await response.json() };
      });
      must(tlsPreflight.status === "passed", "CANDIDATE_TLS_PREFLIGHT_FAILED"); completed("tls-current-api-and-oidc-five-probe-preflight");
    }
    signal.throwIfAborted();
    const finalSource = await sourceEvidence(root, env);
    must(finalSource.releaseSha === source.releaseSha && finalSource.sourceSha256 === source.sourceSha256, "CANDIDATE_SOURCE_CHANGED_DURING_RUN");
    completed("source-unchanged-during-run");
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const nativeCode = error && typeof error === "object" && "code" in error ? error.code : null;
    errors.push(/^(?:CANDIDATE|LOCAL_CANDIDATE|POSTGRES_PORT)_[A-Z0-9_]{1,90}$/u.test(message) ? message
      : typeof nativeCode === "string" && ["ERR_TLS_CERT_ALTNAME_INVALID", "DEPTH_ZERO_SELF_SIGNED_CERT", "ECONNRESET", "ECONNREFUSED"].includes(nativeCode)
        ? `CANDIDATE_TRANSPORT_${nativeCode}` : "CANDIDATE_EXECUTION_FAILED");
  } finally {
    try { await tls?.stop(); } catch { errors.push("CANDIDATE_TLS_STOP_UNCONFIRMED"); }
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
    apiRuntime: apiImage ? { mode: "container", image: apiImage, container: apiContainer } : { mode: "host-process" },
    tlsVerified: Boolean(tls && tlsPreflight?.status === "passed" && errors.length === 0), tlsScope: tls ? "ephemeral-loopback-only" : null,
    tls: tls?.evidence, tlsPreflight, mobileSdkVerified: false, deviceVerified: false, deploymentReady: false,
    reportPath: join(directory, "report.json") };
  await writeFile(report.reportPath, JSON.stringify(report, null, 2), { flag: "wx" }); return report;
}
