import { describe, expect, it } from "vitest";
import { assertDeploymentContainer, assertDeploymentNetwork, assertDeploymentVolume, createPrivateCandidatePackage,
  deploymentExitAccepted, deploymentImage, deploymentLabels, deploymentName, DEPLOYMENT_MEMBERS } from "../../scripts/mobile-candidate-deployment-policy.ts";
import type { DeploymentRole } from "../../scripts/mobile-candidate-deployment-policy.ts";

const id = "a".repeat(32), origin = "https://127.0.0.1:18443";
function container(role: DeploymentRole = "api") {
  return { Id: "b".repeat(64), Name: deploymentName(id, role), Image: deploymentImage(role), Config: { Labels: deploymentLabels(id, role), User: "1000:1000" },
    HostConfig: { Privileged: false, ReadonlyRootfs: true, SecurityOpt: ["no-new-privileges"], CapDrop: ["ALL"], PortBindings: {} },
    NetworkSettings: { Ports: { "8787/tcp": null }, Networks: Object.fromEntries(DEPLOYMENT_MEMBERS[role].map(net => [deploymentName(id, net), {}])) } };
}
function network() { return { Id: "c".repeat(64), Name: deploymentName(id, "backend"), Driver: "bridge", Internal: true,
  Labels: deploymentLabels(id, "backend"), Containers: { ["b".repeat(64)]: {} } }; }
function volume() { return { Name: deploymentName(id, "app-original"), Driver: "local", Options: null, Labels: deploymentLabels(id, "app-original") }; }
describe("private candidate deployment", () => {
  it("publishes no backend or database ports and uses four distinct memberships", () => {
    const pack = createPrivateCandidatePackage(id, origin);
    for (const service of Object.values(pack.compose.services)) expect(service).not.toHaveProperty("ports");
    expect(pack.compose.services.api.networks).toEqual(["backend", "app-data"]);
    expect(pack.compose.services.identity.networks).toEqual(["backend", "identity-data"]);
    expect(pack.compose.services["app-db"].networks).toEqual(["app-data"]);
    expect(pack.compose.services["identity-db"].networks).toEqual(["identity-data"]);
  });
  it("switches only the owned volume slot for restore", () => {
    const before = createPrivateCandidatePackage(id, origin), after = createPrivateCandidatePackage(id, origin, "restored");
    expect(before.compose.services).toEqual(after.compose.services);
    expect(before.compose.volumes["app-db"].name).not.toEqual(after.compose.volumes["app-db"].name);
    expect(after.compose.volumes["app-db"].name).toBe(deploymentName(id, "app-restored"));
    expect(after.compose.volumes["identity-db"].name).toBe(deploymentName(id, "identity-restored"));
  });
  it("keeps proxy and password settings unresolved until execution", () => {
    const pack = createPrivateCandidatePackage(id, origin);
    expect(pack.compose.services.identity.command[0]).toBe("start");
    expect(pack.realm.sslRequired).toBe("all");
    expect(pack.compose.services.identity.environment.KC_PROXY_TRUSTED_ADDRESSES).toBe("${CANDIDATE_PROXY_ADDRESS:?required}");
    expect(pack.compose.services.api.environment.DATABASE_URL).toContain("${CANDIDATE_APP_DB_PASSWORD:?required}");
    expect(pack.deploymentReady).toBe(false);
  });
  it.each(["invalid", "a".repeat(31), "../foreign"])("rejects invalid ownership id %s", value => {
    expect(() => deploymentName(value, "backend")).toThrow();
  });
  it("rejects arbitrary external resource names", () => { expect(() => deploymentName(id, "production")).toThrow(); });
  it.each(Object.keys(DEPLOYMENT_MEMBERS) as DeploymentRole[])("accepts only pinned %s containers on their owned networks", role => {
    expect(assertDeploymentContainer(container(role), id).Id).toBe("b".repeat(64));
  });
  it("rejects a changed image", () => { const item = container(); item.Image = "sha256:" + "0".repeat(64); expect(() => assertDeploymentContainer(item, id)).toThrow(); });
  it("rejects an extra network", () => { const item = container(); item.NetworkSettings.Networks.foreign = {}; expect(() => assertDeploymentContainer(item, id)).toThrow(); });
  it("rejects a missing network", () => { const item = container(); delete item.NetworkSettings.Networks[deploymentName(id, "app-data")]; expect(() => assertDeploymentContainer(item, id)).toThrow(); });
  it("rejects backend host publishing even when stopped", () => { const item = container(); item.HostConfig.PortBindings = { "8787/tcp": [{ HostIp: "127.0.0.1", HostPort: "18787" }] }; expect(() => assertDeploymentContainer(item, id)).toThrow(); });
  it("rejects privileged or writable API", () => { const item = container(); item.HostConfig.ReadonlyRootfs = false; expect(() => assertDeploymentContainer(item, id)).toThrow(); });
  it("rejects a different owner", () => { const item = container(); item.Config.Labels = deploymentLabels("d".repeat(32), "api"); expect(() => assertDeploymentContainer(item, id)).toThrow(); });
  it("accepts the owned internal network", () => { expect(assertDeploymentNetwork(network(), id, ["b".repeat(64)]).Internal).toBe(true); });
  it("rejects an externalized backend network", () => { const item = network(); item.Internal = false; expect(() => assertDeploymentNetwork(item, id, ["b".repeat(64)])).toThrow(); });
  it("refuses cleanup when an unknown container joined", () => { expect(() => assertDeploymentNetwork(network(), id, [])).toThrow(); });
  it("accepts only a plain owned named volume", () => { expect(assertDeploymentVolume(volume(), id).Name).toBe(deploymentName(id, "app-original")); });
  it("rejects foreign volume names despite copied labels", () => { const item = volume(); item.Name = "production-data"; expect(() => assertDeploymentVolume(item, id)).toThrow(); });
  it("rejects host-backed volume options", () => { expect(() => assertDeploymentVolume({ ...volume(), Options: { device: "/", type: "none", o: "bind" } }, id)).toThrow(); });
  const exit = { role: "identity" as const, code: 143, stopRequested: true, oomKilled: false, daemonError: false, keycloakGracefulStop: true };
  it("accepts Keycloak SIGTERM only with observed graceful shutdown", () => { expect(deploymentExitAccepted(exit)).toBe(true); });
  it.each([{ keycloakGracefulStop: false }, { stopRequested: false }, { code: 137 }, { oomKilled: true }, { daemonError: true }, { role: "api" as const }])(
    "rejects an unproven or abnormal service exit %j", changes => { expect(deploymentExitAccepted({ ...exit, ...changes })).toBe(false); });
});
