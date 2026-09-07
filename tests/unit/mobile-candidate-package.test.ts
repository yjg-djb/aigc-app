import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { CANDIDATE_IMAGES, CANDIDATE_OWNER_LABEL, assertCandidateContainer, candidateNames, createMobileCandidatePackage } from "../../scripts/mobile-candidate-package.ts";
import { assertLocalKeycloakUrl } from "../../scripts/mobile-candidate-oidc.ts";

const id = "a".repeat(32), names = candidateNames(id), issuer = `http://127.0.0.1:43123/realms/${names.realm}`;
function container() {
  return { Id: "b".repeat(64), Image: CANDIDATE_IMAGES.keycloak.split("@")[1],
    Config: { Labels: { [CANDIDATE_OWNER_LABEL]: id, "com.docker.compose.project": names.project, "com.docker.compose.service": "identity" } },
    NetworkSettings: { Networks: { [names.project]: {} } } };
}
describe("owned local candidate package", () => {
  it("executes the actual CLI offline without starting Docker", () => {
    const result = spawnSync(process.execPath, ["scripts/verify-mobile-candidate-package.mjs"], { encoding: "utf8", timeout: 5000 });
    expect(result.status).toBe(0); expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "preview", deploymentReady: false, networkRequests: 0 });
  });
  it("rejects options that might target a remote host or caller environment", () => {
    const result = spawnSync(process.execPath, ["scripts/verify-mobile-candidate-package.mjs", "--host", "remote.invalid"], { encoding: "utf8", timeout: 5000 });
    expect(result.status).toBe(1); expect(result.stdout).toBe(""); expect(JSON.parse(result.stderr)).toMatchObject({ code: "CANDIDATE_ARGUMENTS_INVALID" });
  });
  it.each(["", "ido-staging", "../existing", "a".repeat(31), "A".repeat(32)])("refuses ambiguous resource IDs %s", input => {
    expect(() => createMobileCandidatePackage(input)).toThrow("CANDIDATE_ID_INVALID");
  });
  it("generates a package with independent databases, no existing volumes and only host-loopback ports", () => {
    const pack = createMobileCandidatePackage(id), services = pack.compose.services;
    expect(services["app-db"].ports).toEqual([{ host_ip: "127.0.0.1", target: 5432, published: "0" }]);
    expect(services.identity.ports).toEqual([{ host_ip: "127.0.0.1", target: 8080, published: "0" }]);
    expect(services["identity-db"]).not.toHaveProperty("ports");
    expect(services["app-db"].environment.POSTGRES_DB).not.toBe(services["identity-db"].environment.POSTGRES_DB);
    for (const service of Object.values(services)) { expect(service.pull_policy).toBe("never"); expect(service.image).toMatch(/@sha256:[a-f0-9]{64}$/u); expect(service.networks).toEqual(["candidate"]); }
    expect(pack.compose).not.toHaveProperty("volumes");
    expect(services["app-db"].tmpfs[0]).toContain("/var/lib/postgresql/data:");
    expect(services.identity.volumes[0]).toMatchObject({ read_only: true, source: `./${names.realm}-realm.json` });
  });
  it("never serializes caller credentials into its public package", () => {
    const pack = createMobileCandidatePackage(id), serialized = JSON.stringify(pack);
    expect(pack.realm.users.map(user => user.credentials[0].value)).toEqual(["${CANDIDATE_A_PASSWORD}", "${CANDIDATE_B_PASSWORD}"]);
    expect(serialized).not.toContain("KC_BOOTSTRAP_ADMIN"); expect(serialized).not.toContain("ido-staging"); expect(serialized).not.toContain("host.docker.internal");
    expect(pack.realm.users).toHaveLength(2); expect(pack.realm.users.every(user => user.realmRoles.join() === "consumer")).toBe(true);
  });
  it("registers the real mobile public-client contract without weak login alternatives", () => {
    const client = createMobileCandidatePackage(id).realm.clients[0];
    expect(client).toMatchObject({ clientId: "ido-mobile", publicClient: true, standardFlowEnabled: true,
      implicitFlowEnabled: false, directAccessGrantsEnabled: false, serviceAccountsEnabled: false,
      redirectUris: ["fcztcx://oauth/callback"], attributes: { "pkce.code.challenge.method": "S256" } });
    expect(client.protocolMappers[0].config["included.custom.audience"]).toBe("ido-app-api");
  });
  it("allows deletion only for a container with all owned identities", () => {
    expect(assertCandidateContainer(container(), id, "identity")).toBe("b".repeat(64));
  });
  it.each(["Id", "Image", "owner", "project", "service", "network"])("refuses cleanup when %s ownership differs", field => {
    const item = container();
    if (field === "Id") item.Id = "existing-container";
    if (field === "Image") item.Image = "sha256:" + "c".repeat(64);
    if (field === "owner") item.Config.Labels[CANDIDATE_OWNER_LABEL] = "c".repeat(32);
    if (field === "project") item.Config.Labels["com.docker.compose.project"] = "ido-app-gateway-staging";
    if (field === "service") item.Config.Labels["com.docker.compose.service"] = "existing-db";
    if (field === "network") item.NetworkSettings.Networks = { "ido-app_default": {} };
    expect(() => assertCandidateContainer(item, id, "identity")).toThrow("CANDIDATE_CONTAINER_OWNERSHIP_UNVERIFIED");
  });
  it.each(["https://remote.invalid/login", issuer.replace("127.0.0.1", "localhost") + "/login", issuer + "-other/login",
    issuer + "/../../ido-staging/login", issuer + "/login#fragment", issuer.replace("http://", "http://user:secret@") + "/login"])("never sends a password to another form target %s", url => {
    expect(() => assertLocalKeycloakUrl(url, issuer)).toThrow();
  });
  it("permits the IdP's own session-specific form action", () => {
    const url = `${issuer}/login-actions/authenticate?session_code=opaque&execution=opaque`;
    expect(assertLocalKeycloakUrl(url, issuer)).toBe(url);
  });
});
