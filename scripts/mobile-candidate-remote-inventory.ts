import { DEPLOYMENT_IMAGE } from "./mobile-candidate-deployment-policy.ts";
import { CANDIDATE_IMAGE_POLICY } from "./mobile-candidate-image-policy.ts";
import { CANDIDATE_IMAGES } from "./mobile-candidate-package.ts";

export const REMOTE_CANDIDATE_PLAN = {
  host: "ido-staging-app-01", user: "ecs-user", project: "ido-mobile-candidate-v1", directory: "/srv/ido/mobile-candidate-v1",
  publicOrigin: "https://staging.fcztcx.com", candidateIngress: "127.0.0.1:18443", backendHostPorts: 0,
  memoryMiB: { edge: 128, api: 512, identity: 1024, appDatabase: 256, identityDatabase: 256 },
  minimumAvailableMemoryMiB: 3200, minimumAvailableDiskGiB: 20, minimumAvailableDiskRatio: 0.25, minimumLogicalCpus: 2,
  images: [DEPLOYMENT_IMAGE.id, CANDIDATE_IMAGE_POLICY.baseImageId, ...[CANDIDATE_IMAGES.postgres, CANDIDATE_IMAGES.keycloak].map(value => value.split("@")[1])],
  pending: ["24-hour-load-memory-io-and-disk-growth", "cloud-billing-network-and-incremental-cost", "existing-ingress-owner-and-candidate-path-conflicts",
    "public-certificate-chain-renewal-and-upstream-verification", "remote-secret-provider-and-supervised-restart", "off-host-backup-key-and-restore-evidence",
    "reviewed-remote-config-and-explicit-creation-scope", "actual-remote-login-isolation-and-current-api-acceptance"],
} as const;
type Disk = { totalBytes: number; availableBytes: number };
type Memory = { totalKiB: number; availableKiB: number };
export type RemoteInventory = {
  format: "ido-remote-inventory-v1"; observedAt: string; host: string; user: string; architecture: string;
  logicalCpus: number | null; memory: Memory | null; load: number[] | null;
  candidateFilesystem: Disk | null; dockerFilesystem: Disk | null; dockerVersion: string | null; composeVersion: string | null;
  candidateDirectory: "absent" | "exists" | "symlink" | null; ingressPortListening: boolean | null;
  candidateContainerCount: number | null; candidateNetworkCount: number | null; candidateVolumeCount: number | null;
  requiredImagesPresent: boolean[] | null; collectionErrors: string[];
};
const validNumber = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const nullable = (value: unknown, check: (input: unknown) => boolean) => value === null || check(value);
export function evaluateRemoteInventory(input: unknown, now = Date.now()) {
  const value = input as RemoteInventory;
  const fields = "architecture,candidateContainerCount,candidateDirectory,candidateFilesystem,candidateNetworkCount,candidateVolumeCount,collectionErrors,composeVersion,dockerFilesystem,dockerVersion,format,host,ingressPortListening,load,logicalCpus,memory,observedAt,requiredImagesPresent,user";
  const disk = (item: unknown) => {
    const row = item as Disk; return !!row && Object.keys(row).sort().join() === "availableBytes,totalBytes"
      && validNumber(row.totalBytes) && row.totalBytes > 0 && validNumber(row.availableBytes) && row.availableBytes <= row.totalBytes;
  };
  if (!value || Object.keys(value).sort().join() !== fields || value.format !== "ido-remote-inventory-v1"
    || value.host !== REMOTE_CANDIDATE_PLAN.host || value.user !== REMOTE_CANDIDATE_PLAN.user
    || typeof value.architecture !== "string" || !/^[a-zA-Z0-9_-]{1,32}$/u.test(value.architecture)
    || typeof value.observedAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u.test(value.observedAt) || !Number.isFinite(Date.parse(value.observedAt))
    || !Number.isFinite(now) || !nullable(value.logicalCpus, validNumber)
    || !nullable(value.memory, item => { const row = item as Memory; return !!row && Object.keys(row).sort().join() === "availableKiB,totalKiB"
      && validNumber(row.totalKiB) && row.totalKiB > 0 && validNumber(row.availableKiB) && row.availableKiB <= row.totalKiB; })
    || !nullable(value.load, item => Array.isArray(item) && item.length === 3 && item.every(n => typeof n === "number" && Number.isFinite(n) && n >= 0))
    || !nullable(value.candidateFilesystem, disk) || !nullable(value.dockerFilesystem, disk)
    || [value.dockerVersion, value.composeVersion].some(item => !nullable(item, entry => typeof entry === "string" && /^v?\d+\.\d+\.\d+(?:[-+.][a-zA-Z0-9.+~-]{1,40})?$/u.test(entry)))
    || ![null, "absent", "exists", "symlink"].includes(value.candidateDirectory)
    || !nullable(value.ingressPortListening, item => typeof item === "boolean")
    || [value.candidateContainerCount, value.candidateNetworkCount, value.candidateVolumeCount].some(item => !nullable(item, validNumber))
    || !nullable(value.requiredImagesPresent, item => Array.isArray(item) && item.length === 4 && item.every(entry => typeof entry === "boolean"))
    || !Array.isArray(value.collectionErrors) || value.collectionErrors.length > 30 || value.collectionErrors.some(item => typeof item !== "string" || !/^[a-zA-Z]{1,40}$/u.test(item)))
    throw Error("CANDIDATE_REMOTE_INVENTORY_INVALID");
  const blockers: string[] = [];
  const require = (condition: boolean, code: string) => { if (!condition) blockers.push(code); };
  require(value.architecture === "x86_64", "FIXED_IMAGE_ARCHITECTURE_NOT_MATCHED");
  require(now - Date.parse(value.observedAt) >= -60_000 && now - Date.parse(value.observedAt) <= 900_000, "OBSERVATION_NOT_CURRENT");
  require(value.collectionErrors.length === 0, "COLLECTION_INCOMPLETE");
  require(value.logicalCpus !== null && value.logicalCpus >= REMOTE_CANDIDATE_PLAN.minimumLogicalCpus, "CPU_CAPACITY_UNKNOWN_OR_INSUFFICIENT");
  require(value.memory !== null && value.memory.availableKiB >= 3200 * 1024, "MEMORY_CAPACITY_UNKNOWN_OR_INSUFFICIENT");
  require(value.load !== null, "LOAD_SNAPSHOT_UNKNOWN");
  require(value.load !== null && value.logicalCpus !== null && value.load.every(load => load <= value.logicalCpus!), "LOAD_SNAPSHOT_REQUIRES_REVIEW");
  for (const [role, fs] of [["CANDIDATE", value.candidateFilesystem], ["DOCKER", value.dockerFilesystem]] as const)
    require(fs !== null && fs.availableBytes >= 20 * 1024 ** 3 && fs.availableBytes / fs.totalBytes >= 0.25, role + "_DISK_UNKNOWN_OR_INSUFFICIENT");
  require(value.dockerVersion !== null && value.composeVersion !== null, "ENGINE_VERSION_UNKNOWN");
  require(value.composeVersion !== null && Number(value.composeVersion.replace(/^v/u, "").split(".")[0]) >= 2, "COMPOSE_V2_NOT_OBSERVED");
  require(value.candidateDirectory === "absent", "DIRECTORY_UNKNOWN_OR_CONFLICT");
  require(value.ingressPortListening === false, "INGRESS_PORT_UNKNOWN_OR_CONFLICT");
  require([value.candidateContainerCount, value.candidateNetworkCount, value.candidateVolumeCount].every(item => item === 0), "RESOURCE_NAMESPACE_UNKNOWN_OR_CONFLICT");
  require(value.requiredImagesPresent?.every(Boolean) === true, "FIXED_IMAGES_NOT_CONFIRMED");
  return { status: blockers.length ? "snapshot-blocked" : "snapshot-only-passed", inputSource: "provided-file-not-independently-authenticated",
    observedAt: value.observedAt, evaluatedAt: new Date(now).toISOString(), host: value.host, snapshotChecksPassed: blockers.length === 0,
    blockers, pending: REMOTE_CANDIDATE_PLAN.pending, deploymentReady: false, remoteExecutedByEvaluator: false, plan: REMOTE_CANDIDATE_PLAN };
}
