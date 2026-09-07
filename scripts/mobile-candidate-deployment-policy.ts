import { candidateNames, CANDIDATE_IMAGES } from "./mobile-candidate-package.ts";
import { createTlsCandidatePackage } from "./mobile-candidate-tls-policy.ts";
import { candidateContainerEnvironment } from "./mobile-candidate-container.ts";
import { CANDIDATE_IMAGE_POLICY } from "./mobile-candidate-image-policy.ts";
import type { CandidateImage } from "./mobile-candidate-image-policy.ts";

export const DEPLOYMENT_OWNER = "io.ido.mobile-candidate-deployment";
export const DEPLOYMENT_ROLE = "io.ido.mobile-candidate-role";
export const DEPLOYMENT_IMAGE: CandidateImage = {
  id: "sha256:1b9ab89182f2bd7f0ae0a5c102d2bb1139cbfb5dd9fe661a859f09c3e722cc37",
  sourceCommit: "a3486fced8d32c09f522cfcd7ef83c380cd4cdc3",
  archiveSha256: "0a431efbd7b1a602e048c6d4e9311ffb21aa812853fe82762cba24c46f14f069",
  manifestSha256: "2c6656e732f5aa647bd3d2cca61ba3e9f77c097b8fd446de1299f200c3b9e37a",
  buildInputSha256: "848d0643b814e192239bb1af1ec91135d3af463ba4a49394115d204c272b7e11",
};
export const DEPLOYMENT_NETWORKS = ["edge", "backend", "app-data", "identity-data"] as const;
export const DEPLOYMENT_VOLUMES = ["app-original", "identity-original", "app-restored", "identity-restored"] as const;
export type DeploymentRole = "edge" | "probe" | "api" | "identity" | "app-db" | "identity-db";
export const DEPLOYMENT_MEMBERS: Record<DeploymentRole, readonly string[]> = {
  edge: ["edge", "backend"], probe: ["edge"], api: ["backend", "app-data"],
  identity: ["backend", "identity-data"], "app-db": ["app-data"], "identity-db": ["identity-data"],
};
export function deploymentName(id: string, suffix: string) {
  candidateNames(id);
  if (![...DEPLOYMENT_NETWORKS, ...DEPLOYMENT_VOLUMES, ...Object.keys(DEPLOYMENT_MEMBERS)].includes(suffix))
    throw Error("CANDIDATE_DEPLOYMENT_NAME_INVALID");
  return `ido-deploy-${id}-${suffix}`;
}
export function deploymentLabels(id: string, role: string) {
  deploymentName(id, role);
  return { [DEPLOYMENT_OWNER]: id, [DEPLOYMENT_ROLE]: role };
}
export function deploymentImage(role: DeploymentRole) {
  if (role === "api") return DEPLOYMENT_IMAGE.id;
  if (role === "identity") return CANDIDATE_IMAGES.keycloak.split("@")[1];
  if (role.endsWith("-db")) return CANDIDATE_IMAGES.postgres.split("@")[1];
  return CANDIDATE_IMAGE_POLICY.baseImageId;
}
export function createPrivateCandidatePackage(id: string, origin: string, slot: "original" | "restored" = "original") {
  if (!["original", "restored"].includes(slot)) throw Error("CANDIDATE_DEPLOYMENT_SLOT_INVALID");
  const pack = createTlsCandidatePackage(id, origin);
  const api = candidateContainerEnvironment({ id, issuer: `${origin}/mobile-candidate/auth/realms/${pack.names.realm}`,
    tlsOrigin: origin, image: DEPLOYMENT_IMAGE, databaseUrl: `postgresql://postgres:${"0".repeat(64)}@127.0.0.1:15432/${pack.names.database}` });
  api.DATABASE_URL = `postgresql://postgres:\${CANDIDATE_APP_DB_PASSWORD:?required}@app-db:5432/${pack.names.database}`;
  const common = (role: DeploymentRole) => ({ labels: deploymentLabels(id, role), pull_policy: "never", restart: "no",
    networks: [...DEPLOYMENT_MEMBERS[role]], security_opt: ["no-new-privileges:true"] });
  const database = (role: "app-db" | "identity-db") => {
    const original = pack.compose.services[role];
    return { ...common(role), image: original.image, mem_limit: "256m", environment: original.environment,
      healthcheck: original.healthcheck, volumes: [{ type: "volume", source: role, target: "/var/lib/postgresql/data" }] };
  };
  const originalIdentity = pack.compose.services.identity;
  return { names: pack.names, realm: pack.realm, deploymentReady: false,
    compose: { name: `ido-deploy-${id}`, services: {
      "app-db": database("app-db"), "identity-db": database("identity-db"),
      identity: { ...common("identity"), image: originalIdentity.image, command: originalIdentity.command,
        environment: originalIdentity.environment, mem_limit: "1g", volumes: originalIdentity.volumes,
        depends_on: originalIdentity.depends_on },
      api: { ...common("api"), image: DEPLOYMENT_IMAGE.id, environment: api, user: "1000:1000", read_only: true,
        cap_drop: ["ALL"], mem_limit: "512m", pids_limit: 128, init: true,
        tmpfs: ["/tmp:rw,noexec,nosuid,size=67108864"], depends_on: { "app-db": { condition: "service_healthy" } } },
    }, networks: Object.fromEntries(DEPLOYMENT_NETWORKS.filter(role => role !== "edge").map(role =>
      [role, { external: true, name: deploymentName(id, role) }])),
    volumes: { "app-db": { external: true, name: deploymentName(id, `app-${slot}`) },
      "identity-db": { external: true, name: deploymentName(id, `identity-${slot}`) } } },
  };
}
export type DeploymentContainer = { Id: string; Name: string; Image: string;
  Config: { Labels: Record<string, string>; User: string; Env: string[]; Cmd: string[]; Entrypoint?: string[] };
  HostConfig: { PortBindings: Record<string, unknown> | null; ReadonlyRootfs: boolean; Privileged: boolean; SecurityOpt: string[]; CapDrop: string[] };
  Mounts: { Type: string; Name?: string; Source: string; Destination: string; RW: boolean }[];
  State: { Running: boolean; ExitCode: number; OOMKilled: boolean; Error: string; StartedAt: string; Health?: { Status: string } };
  NetworkSettings: { Ports: Record<string, unknown>; Networks: Record<string, { IPAddress: string }> } };
export function assertDeploymentContainer(value: unknown, id: string): DeploymentContainer {
  const item = value as DeploymentContainer;
  const role = item?.Config?.Labels?.[DEPLOYMENT_ROLE] as DeploymentRole;
  if (!Object.hasOwn(DEPLOYMENT_MEMBERS, role) || !/^[a-f0-9]{64}$/u.test(item?.Id ?? "")
    || item.Config.Labels[DEPLOYMENT_OWNER] !== id || item.Image !== deploymentImage(role)
    || item.HostConfig?.Privileged !== false
    || JSON.stringify(Object.keys(item.NetworkSettings?.Networks ?? {}).sort()) !== JSON.stringify(DEPLOYMENT_MEMBERS[role].map(net => deploymentName(id, net)).sort()))
    throw Error("CANDIDATE_DEPLOYMENT_CONTAINER_UNOWNED");
  if (role !== "edge" && (Object.keys(item.HostConfig.PortBindings ?? {}).length
    || Object.values(item.NetworkSettings.Ports ?? {}).some(value => value !== null))) throw Error("CANDIDATE_DEPLOYMENT_BACKEND_PUBLISHED");
  if (["edge", "api", "probe"].includes(role) && (item.Config.User !== "1000:1000" || !item.HostConfig.ReadonlyRootfs
    || !item.HostConfig.CapDrop?.includes("ALL") || !item.HostConfig.SecurityOpt?.some(option => option.startsWith("no-new-privileges"))))
    throw Error("CANDIDATE_DEPLOYMENT_CONTAINER_UNHARDENED");
  return item;
}
export function assertDeploymentNetwork(value: unknown, id: string, allowedContainers: string[]) {
  const item = value as { Id: string; Name: string; Labels: Record<string, string>; Internal: boolean; Driver: string; Containers: Record<string, unknown> };
  const role = item?.Labels?.[DEPLOYMENT_ROLE];
  if (!DEPLOYMENT_NETWORKS.some(name => name === role) || item.Labels[DEPLOYMENT_OWNER] !== id
    || item.Name !== deploymentName(id, role) || item.Driver !== "bridge" || item.Internal !== (role !== "edge")
    || !/^[a-f0-9]{64}$/u.test(item.Id) || Object.keys(item.Containers ?? {}).some(container => !allowedContainers.includes(container)))
    throw Error("CANDIDATE_DEPLOYMENT_NETWORK_UNOWNED");
  return item;
}
export function assertDeploymentVolume(value: unknown, id: string) {
  const item = value as { Name: string; Driver: string; Labels: Record<string, string>; Options: Record<string, unknown> | null };
  const role = item?.Labels?.[DEPLOYMENT_ROLE];
  if (!DEPLOYMENT_VOLUMES.some(name => name === role) || item.Labels[DEPLOYMENT_OWNER] !== id
    || item.Name !== deploymentName(id, role) || item.Driver !== "local" || Object.keys(item.Options ?? {}).length)
    throw Error("CANDIDATE_DEPLOYMENT_VOLUME_UNOWNED");
  return item;
}
export type DeploymentExit = { role: DeploymentRole; code: number; stopRequested: boolean; oomKilled: boolean; daemonError: boolean; keycloakGracefulStop: boolean };
export function deploymentExitAccepted(exit: DeploymentExit) {
  return !exit.oomKilled && !exit.daemonError && (exit.code === 0
    || exit.role === "identity" && exit.code === 143 && exit.stopRequested && exit.keycloakGracefulStop);
}
