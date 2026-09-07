import { describe, expect, it } from "vitest";
import { evaluateRemoteInventory, REMOTE_CANDIDATE_PLAN } from "../../scripts/mobile-candidate-remote-inventory.ts";
import type { RemoteInventory } from "../../scripts/mobile-candidate-remote-inventory.ts";
const now = Date.parse("2026-09-07T15:00:00.000Z");
const fixture = (): RemoteInventory => ({ format: "ido-remote-inventory-v1", observedAt: new Date(now).toISOString(),
  host: "ido-staging-app-01", user: "ecs-user", architecture: "x86_64", logicalCpus: 4,
  memory: { totalKiB: 8 * 1024 ** 2, availableKiB: 3200 * 1024 }, load: [0.1, 0.2, 0.3],
  candidateFilesystem: { totalBytes: 80 * 1024 ** 3, availableBytes: 20 * 1024 ** 3 },
  dockerFilesystem: { totalBytes: 80 * 1024 ** 3, availableBytes: 20 * 1024 ** 3 },
  dockerVersion: "28.5.0", composeVersion: "v2.39.1", candidateDirectory: "absent", ingressPortListening: false,
  candidateContainerCount: 0, candidateNetworkCount: 0, candidateVolumeCount: 0, requiredImagesPresent: [true, true, true, true], collectionErrors: [] });
describe("remote inventory interpretation (synthetic input, no remote evidence)", () => {
  it("accepts the observed Ubuntu Compose suffix while keeping missing images blocked", () => {
    const report = evaluateRemoteInventory({ ...fixture(), dockerVersion: "29.1.3", composeVersion: "2.40.3+ds1-0ubuntu1~24.04.1",
      requiredImagesPresent: [false, false, false, false] }, now);
    expect(report.blockers).toEqual(["FIXED_IMAGES_NOT_CONFIRMED"]); expect(report.deploymentReady).toBe(false);
  });
  it.each(["2.40.3+ds1 extra", "2.40.3+ds1\nextra"])("rejects whitespace in package version %j", composeVersion => {
    expect(() => evaluateRemoteInventory({ ...fixture(), composeVersion }, now)).toThrow("INVENTORY_INVALID");
  });
  it("keeps deployment closed even when every snapshot check passes", () => {
    const report = evaluateRemoteInventory(fixture(), now);
    expect(report.snapshotChecksPassed).toBe(true); expect(report.deploymentReady).toBe(false);
    expect(report.remoteExecutedByEvaluator).toBe(false); expect(report.pending).toHaveLength(8);
    expect(report.inputSource).toBe("provided-file-not-independently-authenticated");
    expect(Object.values(REMOTE_CANDIDATE_PLAN.memoryMiB).reduce((a, b) => a + b, 0)).toBe(2176);
    expect(REMOTE_CANDIDATE_PLAN.minimumAvailableMemoryMiB).toBe(2176 + 1024);
  });
  it.each([{ host: "other-host" }, { user: "root" }, { extra: "unreviewed field" }, { logicalCpus: Number.NaN },
    { memory: { totalKiB: 1, availableKiB: 2 } }, { requiredImagesPresent: [] }, { observedAt: "yesterday" }])("rejects malformed or wrong-target input %j", changed => {
    expect(() => evaluateRemoteInventory({ ...fixture(), ...changed }, now)).toThrow("INVENTORY_INVALID");
  });
  it.each([
    [{ architecture: "aarch64" }, "FIXED_IMAGE_ARCHITECTURE_NOT_MATCHED"],
    [{ logicalCpus: 1 }, "CPU_CAPACITY_UNKNOWN_OR_INSUFFICIENT"],
    [{ memory: { totalKiB: 8 * 1024 ** 2, availableKiB: 3200 * 1024 - 1 } }, "MEMORY_CAPACITY_UNKNOWN_OR_INSUFFICIENT"],
    [{ dockerFilesystem: { totalBytes: 100 * 1024 ** 3, availableBytes: 20 * 1024 ** 3 } }, "DOCKER_DISK_UNKNOWN_OR_INSUFFICIENT"],
    [{ candidateFilesystem: null }, "CANDIDATE_DISK_UNKNOWN_OR_INSUFFICIENT"],
    [{ ingressPortListening: null }, "INGRESS_PORT_UNKNOWN_OR_CONFLICT"],
    [{ candidateDirectory: "symlink" }, "DIRECTORY_UNKNOWN_OR_CONFLICT"],
    [{ candidateContainerCount: 1 }, "RESOURCE_NAMESPACE_UNKNOWN_OR_CONFLICT"],
    [{ requiredImagesPresent: [true, false, true, true] }, "FIXED_IMAGES_NOT_CONFIRMED"],
    [{ collectionErrors: ["dockerRoot"] }, "COLLECTION_INCOMPLETE"],
    [{ composeVersion: "1.29.2" }, "COMPOSE_V2_NOT_OBSERVED"],
    [{ load: [15, 0.2, 0.1] }, "LOAD_SNAPSHOT_REQUIRES_REVIEW"],
    [{ observedAt: new Date(now - 900001).toISOString() }, "OBSERVATION_NOT_CURRENT"],
    [{ observedAt: new Date(now + 60001).toISOString() }, "OBSERVATION_NOT_CURRENT"],
  ] as const)("keeps unknown/insufficient evidence blocked %j", (changed, code) => {
    const report = evaluateRemoteInventory({ ...fixture(), ...changed }, now);
    expect(report.snapshotChecksPassed).toBe(false); expect(report.blockers).toContain(code); expect(report.deploymentReady).toBe(false);
  });
});
