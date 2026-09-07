// @vitest-environment node
import { describe, expect, it } from "vitest";
import { candidateContainerEnvironment, assertApiContainer, API_CONTAINER_OWNER } from "../../scripts/mobile-candidate-container.ts";
import { CANDIDATE_IMAGE_POLICY as POLICY, assertCandidateImageMetadata, imageFilePath, imageSourceFiles, requireCandidateImage } from "../../scripts/mobile-candidate-image-policy.ts";
import type { CandidateImage } from "../../scripts/mobile-candidate-image-policy.ts";
import { resolveAllowedOrigins } from "../../server/api/request-security.ts";

const id = "a".repeat(32), image: CandidateImage = { id: `sha256:${"b".repeat(64)}`, sourceCommit: POLICY.sourceCommit,
  archiveSha256: POLICY.archiveSha256, manifestSha256: "c".repeat(64), buildInputSha256: "d".repeat(64) };
const input = () => ({ id, image, databaseUrl: `postgresql://postgres:${"e".repeat(64)}@127.0.0.1:15432/ido_mobile_candidate_${id}`,
  issuer: `http://127.0.0.1:18080/realms/ido-candidate-${id}` });
const metadata = () => ({ Id: image.id, Os: "linux", Architecture: "amd64", Config: { User: "1000:1000", Cmd: ["node", "server/api/app-api.mjs"], Labels: {
  "org.opencontainers.image.revision": image.sourceCommit, "io.ido.candidate.archive": image.archiveSha256,
  "io.ido.candidate.manifest": image.manifestSha256, "io.ido.candidate.build-input": image.buildInputSha256 } } });
const container = () => ({ Id: "f".repeat(64), Name: `/ido-api-${id}`, Image: image.id, Config: { User: "1000:1000", Labels: { [API_CONTAINER_OWNER]: id } },
  HostConfig: { ReadonlyRootfs: true, Privileged: false, CapDrop: ["ALL"], SecurityOpt: ["no-new-privileges"], Memory: 536870912 }, Mounts: [],
  NetworkSettings: { Networks: { [`ido-candidate-${id}`]: {} }, Ports: { "8787/tcp": [{ HostIp: "127.0.0.1", HostPort: "19876" }] } } });

describe("candidate image and container boundaries", () => {
  it("pins the official base digest, platform and previously verified source", () => {
    expect(POLICY.baseImage).toMatch(/^docker\.io\/library\/node:24\.19\.0-bookworm-slim@sha256:[a-f0-9]{64}$/u);
    expect(POLICY.platform).toBe("linux/amd64"); expect(() => requireCandidateImage(image)).not.toThrow();
    for (const invalid of [{ ...image, id: "node:latest" }, { ...image, sourceCommit: "0".repeat(40) },
      { ...image, archiveSha256: "0".repeat(64) }, { ...image, buildInputSha256: "unknown" }]) {
      expect(() => requireCandidateImage(invalid)).toThrow("CANDIDATE_IMAGE_INPUT_INVALID");
    }
  });
  it("requires the exact image ID, entrypoint, architecture and all provenance labels", () => {
    expect(() => assertCandidateImageMetadata(metadata(), image)).not.toThrow();
    for (const invalid of [{ ...metadata(), Id: `sha256:${"0".repeat(64)}` }, { ...metadata(), Architecture: "arm64" },
      { ...metadata(), Config: { ...metadata().Config, User: "root" } }, { ...metadata(), Config: { ...metadata().Config, Cmd: ["sh"] } },
      { ...metadata(), Config: { ...metadata().Config, Labels: {} } }]) {
      expect(() => assertCandidateImageMetadata(invalid, image)).toThrow("CANDIDATE_IMAGE_METADATA_INVALID");
    }
  });
  it("maps the three lock inputs without including old deployment or arbitrary files", () => {
    expect(imageFilePath("ops/staging/app-gateway/package.runtime.json")).toBe("package.json");
    expect(imageFilePath("ops/staging/app-gateway/package-lock.runtime.json")).toBe("package-lock.json");
    expect(imageFilePath("ops/staging/app-gateway/runtime-dependency-policy.json")).toBe("runtime-dependency-policy.json");
    expect(imageFilePath("server/bootstrap.mjs")).toBe("server/bootstrap.mjs");
    for (const path of ["ops/staging/app-gateway/compose.staging.yml", "server/../../.env", "server/.env.local", "node_modules/pg/index.js"])
      expect(() => imageFilePath(path)).toThrow();
  });
  it("requires a bounded complete unique file manifest", () => {
    const files = Array.from({ length: 244 }, (_, index) => ({ path: `server/fixture-${index}.ts`, bytes: 3, sha256: "1".repeat(64) }));
    expect(imageSourceFiles(files)).toHaveLength(244);
    for (const invalid of [[], files.slice(1), [...files, files[0]], [...files.slice(1), files[1]],
      [{ ...files[0], bytes: 0 }, ...files.slice(1)], [{ ...files[0], sha256: "invalid" }, ...files.slice(1)]])
      expect(() => imageSourceFiles(invalid)).toThrow();
  });
  it("uses only the owned internal DB/JWKS while preserving the public issuer and closed capabilities", () => {
    const env = candidateContainerEnvironment(input());
    expect(new URL(env.DATABASE_URL!).host).toBe("app-db:5432");
    expect(env.OIDC_ISSUER_URL).toBe(input().issuer);
    expect(env.OIDC_JWKS_URL).toBe(`http://identity:8080/realms/ido-candidate-${id}/protocol/openid-connect/certs`);
    expect(env).toMatchObject({ NODE_ENV: "production", API_HOST: "0.0.0.0", API_PORT: "8787", SKIP_LOCAL_ENV_FILE: "true",
      AI_ENGINE_ENABLED: "false", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", PAYMENT_QUERY_INLINE_WORKER: "false", REFUND_COMMAND_INLINE_WORKER: "false" });
    expect(Object.keys(env)).not.toContain("PATH"); expect(Object.keys(env)).not.toContain("OPENAI_API_KEY");
  });
  it("satisfies the actual production origin contract without weakening the missing-origin gate", () => {
    const env = candidateContainerEnvironment(input());
    expect(resolveAllowedOrigins(env.APP_ORIGIN, env.NODE_ENV, env.APP_ENV)).toEqual(["https://candidate.invalid"]);
    expect(() => resolveAllowedOrigins(undefined, env.NODE_ENV, env.APP_ENV)).toThrow("生产环境必须配置 APP_ORIGIN");
  });
  it.each(["id", "database-owner", "remote-db", "issuer-owner", "remote-issuer"])("rejects mismatched container authority: %s", change => {
    const value = input();
    if (change === "id") value.id = "../invalid";
    if (change === "database-owner") value.databaseUrl = value.databaseUrl.replace(`candidate_${id}`, `candidate_${"b".repeat(32)}`);
    if (change === "remote-db") value.databaseUrl = value.databaseUrl.replace("127.0.0.1", "example.com");
    if (change === "issuer-owner") value.issuer = value.issuer.replace(id, "b".repeat(32));
    if (change === "remote-issuer") value.issuer = value.issuer.replace("127.0.0.1", "example.com");
    expect(() => candidateContainerEnvironment(value)).toThrow();
  });
  it("accepts only the exact owned hardened container", () => { expect(() => assertApiContainer(container(), id, image)).not.toThrow(); });
  it.each(["name", "image", "owner", "root", "writable", "privileged", "capabilities", "security", "memory", "mount", "network"])("refuses unsafe cleanup target: %s", change => {
    const value = container();
    if (change === "name") value.Name = "/historical-app";
    if (change === "image") value.Image = `sha256:${"0".repeat(64)}`;
    if (change === "owner") value.Config.Labels[API_CONTAINER_OWNER] = "b".repeat(32);
    if (change === "root") value.Config.User = "0";
    if (change === "writable") value.HostConfig.ReadonlyRootfs = false;
    if (change === "privileged") value.HostConfig.Privileged = true;
    if (change === "capabilities") value.HostConfig.CapDrop = [];
    if (change === "security") value.HostConfig.SecurityOpt = [];
    if (change === "memory") value.HostConfig.Memory = 0;
    if (change === "network") value.NetworkSettings.Networks = { "old-staging": {} };
    const altered = change === "mount" ? { ...value, Mounts: [{ Type: "bind", Destination: "/app" }] } : value;
    expect(() => assertApiContainer(altered, id, image)).toThrow("CANDIDATE_API_OWNERSHIP_UNVERIFIED");
  });
});
