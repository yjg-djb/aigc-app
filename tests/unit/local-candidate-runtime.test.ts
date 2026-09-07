import { describe, expect, it } from "vitest";
import { localCandidateEnvironment } from "../../scripts/local-candidate-runtime.ts";

const input = { databaseUrl: `postgresql://postgres:${"a".repeat(64)}@127.0.0.1:54321/ido_mobile_candidate_${"b".repeat(32)}`, releaseSha: "c".repeat(40) };
describe("local candidate process boundary", () => {
  it("forwards OS lookup only and explicitly closes runtime workers without inheriting credentials", () => {
    const env = localCandidateEnvironment(input, { PATH: "synthetic-path", DATABASE_URL: "private", OIDC_ISSUER_URL: "private", OPENAI_API_KEY: "private", NODE_OPTIONS: "--require private", AI_ENGINE_ENABLED: "true", API_HOST: "0.0.0.0" });
    expect(env.PATH).toBe("synthetic-path"); expect(Object.values(env)).not.toContain("private"); expect(env.NODE_OPTIONS).toBeUndefined(); expect(env.OIDC_ISSUER_URL).toBeUndefined();
    expect(env).toMatchObject({ APP_RUNTIME_MODE: "staging", API_HOST: "127.0.0.1", API_PORT: "0", SKIP_LOCAL_ENV_FILE: "true", AI_ENGINE_ENABLED: "false", AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED: "false", AI_INLINE_WORKER: "false", OBSERVABILITY_INLINE_WORKER: "false", PAYMENT_QUERY_INLINE_WORKER: "false", REFUND_COMMAND_INLINE_WORKER: "false" });
  });
  it.each(["https://remote.invalid", input.databaseUrl.replace("127.0.0.1", "remote.invalid"), input.databaseUrl.replace("ido_mobile_candidate_", "production_"), input.databaseUrl + "?sslmode=disable", input.databaseUrl.replace("a".repeat(64), "password"), input.databaseUrl.replace("postgres:", "other:")])("rejects unowned database configuration without disclosing it", databaseUrl => {
    expect(() => localCandidateEnvironment({ ...input, databaseUrl })).toThrow("LOCAL_CANDIDATE_DATABASE_INVALID");
  });
  it.each([{ releaseSha: "main" }, { expectedSchemaVersion: "latest" }])("requires exact release/schema identifiers: %j", change => {
    expect(() => localCandidateEnvironment({ ...input, ...change })).toThrow("LOCAL_CANDIDATE_VERSION_INVALID");
  });
  const identity = { issuer: `http://127.0.0.1:54322/ido-candidate-${"d".repeat(32)}`, audience: `ido-candidate-${"e".repeat(32)}` };
  it("forwards only the explicitly supplied isolated identity configuration", () => {
    expect(localCandidateEnvironment({ ...input, identity }, { OIDC_JWKS_URL: "https://private.invalid" })).toMatchObject({
      OIDC_ISSUER_URL: identity.issuer, OIDC_AUDIENCE: identity.audience, OIDC_JWKS_URL: `${identity.issuer}/.well-known/jwks.json`,
    });
  });
  it.each([{ issuer: "https://remote.invalid" }, { issuer: identity.issuer + "?redirect=private" }, { issuer: identity.issuer.replace("54322", "65536") }, { audience: "ido-web" }])("rejects noncandidate identity endpoints or audience: %j", change => {
    expect(() => localCandidateEnvironment({ ...input, identity: { ...identity, ...change } })).toThrow("LOCAL_CANDIDATE_IDENTITY_INVALID");
  });
});
