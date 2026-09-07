import { CANDIDATE_IMAGE_POLICY, assertCandidateImageMetadata, requireCandidateImage } from "./mobile-candidate-image-policy.ts";
import type { CandidateImage } from "./mobile-candidate-image-policy.ts";
import { localCandidateEnvironment } from "./local-candidate-runtime.ts";
import { verifiedLoopbackPort } from "./postgres-verification-policy.ts";
import { candidateTlsIssuer, CANDIDATE_AUTH_PREFIX } from "./mobile-candidate-tls-policy.ts";

export const API_CONTAINER_OWNER = "io.ido.mobile-candidate-api";
export type CandidateDocker = (args: string[], environment?: NodeJS.ProcessEnv) => Promise<string>;
export type ApiContainerEvidence = { id: string | null; imageId: string; removed: boolean; exitCode: number | null; failureCode: string | null; probe: unknown };
type Input = { id: string; databaseUrl: string; issuer: string; image: CandidateImage; signal: AbortSignal; tlsOrigin?: string };
type Container = { Id: string; Name: string; Image: string; Config: { User: string; Labels: Record<string, string> };
  HostConfig: { ReadonlyRootfs: boolean; Privileged: boolean; CapDrop: string[]; SecurityOpt: string[]; Memory: number };
  Mounts: { Type: string; Destination: string }[]; NetworkSettings: { Networks: Record<string, unknown>; Ports: Record<string, unknown> };
  State: { Running: boolean; ExitCode: number } };

export function candidateContainerEnvironment(input: Omit<Input, "signal">): NodeJS.ProcessEnv {
  requireCandidateImage(input.image);
  if (!/^[a-f0-9]{32}$/u.test(input.id) || !input.issuer.endsWith(`/realms/ido-candidate-${input.id}`)) throw Error("CANDIDATE_CONTAINER_INPUT_INVALID");
  if (input.tlsOrigin && input.issuer !== candidateTlsIssuer(input.tlsOrigin, input.id)) throw Error("CANDIDATE_CONTAINER_INPUT_INVALID");
  // Reuse owned DB/closed-capability validation. HTTPS authority is validated separately above.
  const local = localCandidateEnvironment({ databaseUrl: input.databaseUrl, releaseSha: input.image.sourceCommit,
    ...(input.tlsOrigin ? {} : { identity: { provider: "keycloak" as const, issuer: input.issuer, audience: "ido-app-api" } }) }, {});
  const database = new URL(input.databaseUrl);
  if (database.pathname !== `/ido_mobile_candidate_${input.id}`) throw Error("CANDIDATE_CONTAINER_INPUT_INVALID");
  database.hostname = "app-db"; database.port = "5432";
  return { ...local, NODE_ENV: "production", API_HOST: "0.0.0.0", API_PORT: "8787", DATABASE_URL: database.href,
    // Reserved synthetic web origin for this loopback test; this is not a deployed HTTPS endpoint.
    APP_ORIGIN: input.tlsOrigin ?? "https://candidate.invalid", OIDC_ISSUER_URL: input.issuer, OIDC_AUDIENCE: "ido-app-api",
    OIDC_JWKS_URL: `http://identity:8080${input.tlsOrigin ? CANDIDATE_AUTH_PREFIX : ""}/realms/ido-candidate-${input.id}/protocol/openid-connect/certs`, API_SHUTDOWN_TIMEOUT_MS: "3000" };
}

export function assertApiContainer(value: unknown, id: string, image: CandidateImage): asserts value is Container {
  requireCandidateImage(image);
  const item = value as Container;
  if (!/^[a-f0-9]{32}$/u.test(id) || !item || !/^[a-f0-9]{64}$/u.test(item.Id) || item.Name !== `/ido-api-${id}`
    || item.Image !== image.id || item.Config?.Labels?.[API_CONTAINER_OWNER] !== id || item.Config.User !== "1000:1000"
    || item.HostConfig?.ReadonlyRootfs !== true || item.HostConfig.Privileged !== false || item.HostConfig.Memory !== 536870912
    || !item.HostConfig.CapDrop?.includes("ALL") || !item.HostConfig.SecurityOpt?.includes("no-new-privileges")
    || !Array.isArray(item.Mounts) || item.Mounts.some(mount => mount.Type !== "tmpfs" || mount.Destination !== "/tmp")
    || JSON.stringify(Object.keys(item.NetworkSettings?.Networks ?? {})) !== JSON.stringify([`ido-candidate-${id}`])) throw Error("CANDIDATE_API_OWNERSHIP_UNVERIFIED");
}

export async function startContainerCandidateApi(docker: CandidateDocker, input: Input, evidence: ApiContainerEvidence) {
  const environment = candidateContainerEnvironment(input), name = `ido-api-${input.id}`;
  const [metadata] = JSON.parse(await docker(["image", "inspect", input.image.id])) as unknown[];
  assertCandidateImageMetadata(metadata, input.image);
  let attempted = false;
  const list = async () => (await docker(["container", "ls", "--all", "--quiet", "--no-trunc", "--filter", `label=${API_CONTAINER_OWNER}=${input.id}`])).trim().split(/\s+/u).filter(Boolean);
  const inspect = async () => {
    const ids = await list();
    if (ids.length !== 1) throw Error("CANDIDATE_API_CONTAINER_SET_INVALID");
    const [item] = JSON.parse(await docker(["container", "inspect", ids[0]])) as unknown[];
    assertApiContainer(item, input.id, input.image);
    if (item.Id !== ids[0] || evidence.id && item.Id !== evidence.id) throw Error("CANDIDATE_API_OWNERSHIP_UNVERIFIED");
    evidence.id = item.Id; return item;
  };
  async function stop() {
    if (!attempted || evidence.removed) return;
    const ids = await list();
    if (!ids.length && !evidence.id) { evidence.removed = true; return; }
    const item = await inspect();
    if (item.State.Running) await docker(["container", "stop", "--time", "8", item.Id]);
    const stopped = await inspect(); evidence.exitCode = stopped.State.ExitCode;
    if (stopped.State.Running) throw Error("CANDIDATE_API_STOP_FAILED");
    await docker(["container", "rm", item.Id]);
    if ((await list()).length) throw Error("CANDIDATE_API_CLEANUP_UNCONFIRMED");
    evidence.removed = true;
    if (stopped.State.ExitCode !== 0) throw Error("CANDIDATE_API_NONZERO_EXIT");
  }
  try {
    if ((await list()).length) throw Error("CANDIDATE_API_RESOURCE_ALREADY_EXISTS");
    input.signal.throwIfAborted(); attempted = true;
    await docker(["container", "create", "--pull", "never", "--platform", "linux/amd64", "--name", name,
      "--label", `${API_CONTAINER_OWNER}=${input.id}`, "--network", `ido-candidate-${input.id}`,
      "--publish", "127.0.0.1::8787", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
      "--memory", "512m", "--pids-limit", "128", "--tmpfs", "/tmp:rw,noexec,nosuid,size=67108864", "--init",
      ...Object.keys(environment).flatMap(key => ["--env", key]), input.image.id], environment);
    const created = await inspect();
    await docker(["container", "start", created.Id]);
    const running = await inspect();
    const baseUrl = `http://127.0.0.1:${verifiedLoopbackPort(running.NetworkSettings.Ports["8787/tcp"])}`;
    const probe = JSON.parse(await docker(["container", "exec", created.Id, "node", "verify-image.mjs"])) as {
      nodeVersion?: string; platform?: string; uid?: number; sourceCommit?: string; archiveSha256?: string; sourceFilesVerified?: number; lockedDependenciesVerified?: number };
    if (probe.nodeVersion !== CANDIDATE_IMAGE_POLICY.nodeVersion || probe.platform !== "linux/amd64" || probe.uid !== 1000
      || probe.sourceCommit !== input.image.sourceCommit || probe.archiveSha256 !== input.image.archiveSha256
      || probe.sourceFilesVerified !== 244 || !Number.isSafeInteger(probe.lockedDependenciesVerified) || probe.lockedDependenciesVerified! < 1) throw Error("CANDIDATE_IMAGE_PROBE_FAILED");
    evidence.probe = probe;
    const until = Date.now() + 30000;
    while (Date.now() < until) {
      input.signal.throwIfAborted();
      const current = await inspect();
      if (!current.State.Running) {
        const logs = await docker(["container", "logs", "--tail", "60", current.Id]);
        evidence.failureCode = logs.match(/\b(?:MISSING_APP_ORIGIN|INSECURE_APP_ORIGIN|INVALID_APP_ORIGIN|SCHEMA_CONFIGURATION_INVALID|SCHEMA_LEDGER_PREFIX_INVALID|ECONNREFUSED|ENOTFOUND|ERR_MODULE_NOT_FOUND|EACCES|EROFS)\b/u)?.[0] ?? "CANDIDATE_CONTAINER_START_FAILED";
        throw Error("CANDIDATE_CONTAINER_START_FAILED");
      }
      try {
        const response = await fetch(`${baseUrl}/api/health`, { redirect: "error", signal: AbortSignal.timeout(2000) });
        await response.body?.cancel();
        if (response.status === 200) return { baseUrl, stop };
      } catch { /* Only the bounded startup probe is retried; expiry fails explicitly. */ }
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    throw Error("CANDIDATE_CONTAINER_START_TIMEOUT");
  } catch (cause) {
    try { await stop(); }
    catch (cleanup) { throw new AggregateError([cause, cleanup], "CANDIDATE_API_START_AND_CLEANUP_FAILED", { cause: cleanup }); }
    throw cause;
  }
}
